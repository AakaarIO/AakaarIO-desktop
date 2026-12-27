//! A logging reverse proxy: `proxy <listen> <upstream host:port> <log folder>`.
//! It compares tokens with `SPIKE_TOKEN` and never writes them down.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::client::conn::http1::handshake;
use hyper::header::HOST;
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde_json::json;
use tokio::net::TcpStream;

use crate::Result;
use crate::http::{Body, serve};

static NEXT: AtomicU32 = AtomicU32::new(1);

pub async fn run(args: &[String]) -> Result<()> {
    let [listen, upstream, folder] = args else {
        return Err("proxy <listen> <upstream> <log folder>".into());
    };
    let (upstream, folder) = (upstream.clone(), PathBuf::from(folder));
    serve(listen, move |request| {
        let (upstream, folder) = (upstream.clone(), folder.clone());
        async move {
            forward(request, &upstream, folder)
                .await
                .unwrap_or_else(|error| {
                    let body = Full::from(error.to_string()).map_err(|never| match never {});
                    let mut response = Response::new(body.boxed());
                    *response.status_mut() = StatusCode::BAD_GATEWAY;
                    response
                })
        }
    })
    .await
}

async fn forward(
    request: Request<Incoming>,
    upstream: &str,
    folder: PathBuf,
) -> Result<Response<Body>> {
    let (mut head, body) = request.into_parts();
    let body = body.collect().await?.to_bytes();
    let token = std::env::var("SPIKE_TOKEN")?;
    let mut headers: Vec<String> = Vec::new();
    for (name, value) in &head.headers {
        let value = String::from_utf8_lossy(value.as_bytes());
        headers.push(match name.as_str() {
            _ if value.contains(&token) => format!("{name}: <the token we set>"),
            "authorization" | "x-api-key" => format!("{name}: <ANOTHER TOKEN>"),
            _ => format!("{name}: {value}"),
        });
    }
    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    std::fs::write(folder.join(format!("{number:03}.body.json")), &body)?;
    let log = json!({ "n": number, "method": head.method.as_str(), "path": head.uri.to_string(),
        "body_bytes": body.len(), "headers": headers });
    std::fs::write(
        folder.join(format!("{number:03}.head.json")),
        log.to_string(),
    )?;

    let stream = TcpStream::connect(upstream).await?;
    let (mut sender, connection) = handshake(TokioIo::new(stream)).await?;
    tokio::spawn(connection);
    head.headers.insert(HOST, upstream.parse()?);
    let request = Request::from_parts(head, Full::new(body));
    Ok(sender.send_request(request).await?.map(|body| body.boxed()))
}
