//! Spike P0-4: a minimal reverse proxy in front of a project's dev server.
//! HTTP and WebSocket upgrades pass through; HTML responses get the bridge script.

use std::convert::Infallible;

use http_body_util::combinators::BoxBody;
use http_body_util::{BodyExt, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderValue};
use hyper::service::service_fn;
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;

type Body = BoxBody<Bytes, hyper::Error>;
type AnyError = Box<dyn std::error::Error + Send + Sync>;

/// Runs before the page's own scripts and reports uncaught errors to the app window.
const BRIDGE: &str = r#"<script>(() => {
  const send = (message, source, line) =>
    parent.postMessage({ aakaar: "error", message: String(message), source, line }, "*");
  addEventListener("error", (e) => send(e.message, e.filename, e.lineno));
  addEventListener("unhandledrejection", (e) => send(e.reason?.message ?? e.reason));
})();</script>"#;

pub struct PreviewProxy {
    pub port: u16,
    accept: JoinHandle<()>,
}

impl Drop for PreviewProxy {
    fn drop(&mut self) {
        self.accept.abort();
    }
}

impl PreviewProxy {
    pub async fn start(upstream: u16) -> std::io::Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let accept = tokio::spawn(async move {
            while let Ok((tcp, _)) = listener.accept().await {
                let service = service_fn(move |request| async move {
                    Ok::<_, Infallible>(
                        forward(request, port, upstream)
                            .await
                            .unwrap_or_else(bad_gateway),
                    )
                });
                tokio::spawn(
                    hyper::server::conn::http1::Builder::new()
                        .serve_connection(TokioIo::new(tcp), service)
                        .with_upgrades(),
                );
            }
        });
        Ok(Self { port, accept })
    }
}

async fn forward(
    mut request: Request<Incoming>,
    port: u16,
    upstream: u16,
) -> Result<Response<Body>, AnyError> {
    // The dev server sees a rewritten Host, so its own check against DNS rebinding no longer
    // works. Do that check here: only this exact address is the preview.
    let host = request.headers().get(header::HOST);
    if host.is_none_or(|host| host.as_bytes() != format!("127.0.0.1:{port}").as_bytes()) {
        return Ok(plain(StatusCode::FORBIDDEN, "Unknown host".into()));
    }

    // "localhost" tries both loopback addresses; dev servers differ in which they use.
    let tcp = TcpStream::connect(("localhost", upstream)).await?;
    let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(tcp)).await?;
    tokio::spawn(connection.with_upgrades());

    let host = HeaderValue::from_str(&format!("localhost:{upstream}"))?;
    request.headers_mut().insert(header::HOST, host);
    // The HTML must arrive uncompressed to be edited; on loopback compression gains nothing.
    request.headers_mut().remove(header::ACCEPT_ENCODING);

    let from_browser = request
        .headers()
        .contains_key(header::UPGRADE)
        .then(|| hyper::upgrade::on(&mut request));
    let mut response = sender.send_request(request).await?;

    if let (StatusCode::SWITCHING_PROTOCOLS, Some(from_browser)) = (response.status(), from_browser)
    {
        let from_server = hyper::upgrade::on(&mut response);
        tokio::spawn(async move {
            if let (Ok(browser), Ok(server)) = tokio::join!(from_browser, from_server) {
                let (mut browser, mut server) = (TokioIo::new(browser), TokioIo::new(server));
                let _ = tokio::io::copy_bidirectional(&mut browser, &mut server).await;
            }
        });
    }

    let is_html = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("text/html"));
    if !is_html {
        return Ok(response.map(BodyExt::boxed));
    }
    let (mut head, body) = response.into_parts();
    let html = inject(&String::from_utf8_lossy(&body.collect().await?.to_bytes()));
    head.headers.remove(header::CONTENT_LENGTH);
    head.headers.remove(header::TRANSFER_ENCODING);
    Ok(Response::from_parts(head, full(html)))
}

fn inject(html: &str) -> String {
    let at = html
        .find("<head>")
        .map_or(0, |start| start + "<head>".len());
    format!("{}{BRIDGE}{}", &html[..at], &html[at..])
}

fn full(text: String) -> Body {
    Full::from(text).map_err(|never| match never {}).boxed()
}

fn bad_gateway(error: AnyError) -> Response<Body> {
    let text = format!("The dev server did not answer: {error}");
    plain(StatusCode::BAD_GATEWAY, text)
}

fn plain(status: StatusCode, text: String) -> Response<Body> {
    let mut response = Response::new(full(text));
    *response.status_mut() = status;
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Answers one connection with fixed bytes, then echoes whatever follows.
    async fn upstream(reply: &'static str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut tcp, _) = listener.accept().await.unwrap();
            let mut request = [0; 2048];
            let _ = tcp.read(&mut request).await.unwrap();
            tcp.write_all(reply.as_bytes()).await.unwrap();
            let (mut read, mut write) = tcp.split();
            let _ = tokio::io::copy(&mut read, &mut write).await;
        });
        port
    }

    async fn send(proxy: &PreviewProxy, request: &str) -> (TcpStream, String) {
        let mut tcp = TcpStream::connect(("127.0.0.1", proxy.port)).await.unwrap();
        let request = request.replace("HOST", &format!("127.0.0.1:{}", proxy.port));
        tcp.write_all(request.as_bytes()).await.unwrap();
        let mut buffer = [0; 4096];
        let length = tcp.read(&mut buffer).await.unwrap();
        (tcp, String::from_utf8_lossy(&buffer[..length]).into_owned())
    }

    #[tokio::test]
    async fn injects_the_bridge_into_html_only() {
        let html = "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: 35\r\n\r\n<html><head><title>t</title></head>";
        let proxy = PreviewProxy::start(upstream(html).await).await.unwrap();
        let (_, reply) = send(&proxy, "GET / HTTP/1.1\r\nhost: HOST\r\n\r\n").await;
        assert!(reply.contains("<head><script>"), "{reply}");
        assert!(reply.contains("<title>t</title>"), "{reply}");

        let js = "HTTP/1.1 200 OK\r\ncontent-type: text/javascript\r\ncontent-length: 8\r\n\r\n\"<head>\"";
        let proxy = PreviewProxy::start(upstream(js).await).await.unwrap();
        let (_, reply) = send(&proxy, "GET /a.js HTTP/1.1\r\nhost: HOST\r\n\r\n").await;
        assert!(reply.ends_with("\"<head>\""), "{reply}");
    }

    #[tokio::test]
    async fn passes_upgraded_connections_through() {
        let switch =
            "HTTP/1.1 101 Switching Protocols\r\nconnection: upgrade\r\nupgrade: websocket\r\n\r\n";
        let proxy = PreviewProxy::start(upstream(switch).await).await.unwrap();
        let (mut tcp, reply) = send(
            &proxy,
            "GET / HTTP/1.1\r\nhost: HOST\r\nconnection: upgrade\r\nupgrade: websocket\r\n\r\n",
        )
        .await;
        assert!(reply.starts_with("HTTP/1.1 101"), "{reply}");
        tcp.write_all(b"ping").await.unwrap();
        let mut echo = [0; 4];
        tcp.read_exact(&mut echo).await.unwrap();
        assert_eq!(&echo, b"ping");
    }

    #[tokio::test]
    async fn says_when_the_dev_server_is_down() {
        let unused = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = unused.local_addr().unwrap().port();
        drop(unused);
        let proxy = PreviewProxy::start(port).await.unwrap();
        let (_, reply) = send(&proxy, "GET / HTTP/1.1\r\nhost: HOST\r\n\r\n").await;
        assert!(reply.starts_with("HTTP/1.1 502"), "{reply}");
    }

    #[tokio::test]
    async fn refuses_other_host_names() {
        let ok = "HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n";
        let proxy = PreviewProxy::start(upstream(ok).await).await.unwrap();
        for host in ["evil.example", "localhost"] {
            let request = format!("GET / HTTP/1.1\r\nhost: {host}\r\n\r\n");
            let (_, reply) = send(&proxy, &request).await;
            assert!(reply.starts_with("HTTP/1.1 403"), "{reply}");
        }
    }
}
