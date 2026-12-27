//! `aakaar serve`: the core over a WebSocket, so the UI can run in a normal browser.
//! Development builds only. Listens on loopback and needs the token it prints.

use std::collections::HashMap;
use std::pin::Pin;
use std::task::Poll;

use aakaar_core::{Core, Error, Event, Subscription};
use aakaar_protocol::{ErrorInfo, PROTOCOL_VERSION};
use futures_util::stream::FuturesUnordered;
use futures_util::{SinkExt, StreamExt, poll};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::handshake::server::{
    ErrorResponse, Request as Handshake, Response,
};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::{self, Message};

/// Close code for a client built for another version of the protocol.
const WRONG_VERSION: u16 = 4001;

/// `id` is chosen by the client; the reply carries it back, and so do a stream's events.
#[derive(Deserialize)]
struct Envelope {
    id: u32,
    #[serde(flatten)]
    message: ClientMessage,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Call { request: Value },
    Subscribe { stream: Value },
    Unsubscribe { stream: u32 },
}

/// The reply to a message, and the stream it opened.
type Answer = (Message, Option<(u32, Subscription)>);

#[tokio::main(flavor = "current_thread")]
pub async fn run(port: u16) -> Result<(), Error> {
    // Lives as long as the process, like the window's core does.
    let core: &'static Core = Box::leak(Box::new(Core::open_default()?));
    let listener = TcpListener::bind(("127.0.0.1", port)).await?;
    let port = listener.local_addr()?.port();
    let token: &'static str = Box::leak(new_token()?.into_boxed_str());

    println!("listening on ws://127.0.0.1:{port}");
    println!("open http://127.0.0.1:1420/#core={port}.{token}");
    loop {
        let (tcp, _) = listener.accept().await?;
        tokio::spawn(async move {
            if let Err(error) = connection(core, tcp, token).await {
                eprintln!("connection: {error}");
            }
        });
    }
}

fn new_token() -> Result<String, Error> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(std::io::Error::other)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

async fn connection(core: &Core, tcp: TcpStream, token: &str) -> Result<(), tungstenite::Error> {
    let mut client_version = None;
    // The library fixes the size of the error type.
    #[allow(clippy::result_large_err)]
    let check = |request: &Handshake, response: Response| -> Result<Response, ErrorResponse> {
        let query: HashMap<&str, &str> = request
            .uri()
            .query()
            .unwrap_or_default()
            .split('&')
            .filter_map(|pair| pair.split_once('='))
            .collect();
        if query.get("token") == Some(&token) {
            client_version = query.get("protocol").and_then(|text| text.parse().ok());
            return Ok(response);
        }
        let mut refusal = ErrorResponse::new(Some("wrong or missing token".into()));
        *refusal.status_mut() = StatusCode::UNAUTHORIZED;
        Err(refusal)
    };
    let mut socket = tokio_tungstenite::accept_hdr_async(tcp, check).await?;
    if client_version != Some(PROTOCOL_VERSION) {
        // Refused after the handshake: a browser does not show the page why one failed.
        let theirs = client_version.map_or("none".into(), |version: u32| version.to_string());
        let reason = format!(
            "This page speaks protocol {theirs} and `aakaar serve` speaks {PROTOCOL_VERSION}. \
             Rebuild the older one."
        );
        let code = WRONG_VERSION.into();
        return socket
            .close(Some(CloseFrame {
                code,
                reason: reason.into(),
            }))
            .await;
    }

    // Dropping this map when the connection ends stops every stream it started.
    let mut subscriptions: HashMap<u32, Subscription> = HashMap::new();
    let (events, mut outbox) = mpsc::unbounded_channel::<Message>();
    let mut calls = FuturesUnordered::new();
    loop {
        let message = tokio::select! {
            Some(event) = outbox.recv() => {
                socket.send(event).await?;
                continue;
            }
            Some((reply, opened)) = calls.next() => {
                subscriptions.extend(opened);
                socket.send(reply).await?;
                continue;
            }
            message = socket.next() => match message.transpose()? {
                None | Some(Message::Close(_)) => return Ok(()),
                Some(message) => message,
            },
        };
        let Ok(Envelope { id, message }) = serde_json::from_slice(&message.into_data()) else {
            eprintln!("ignored a message that is not in the protocol");
            continue;
        };
        let mut call: Pin<Box<dyn Future<Output = Answer> + Send>> = match message {
            ClientMessage::Call { request } => {
                Box::pin(async move { (reply(id, core.call(request).await), None) })
            }
            ClientMessage::Subscribe { stream } => {
                let events = events.clone();
                let opened = core.open(stream, move |event| {
                    let _ = events.send(match event {
                        Event::Json(event) => text(json!({ "id": id, "event": event })),
                        // Bytes travel as a binary message that starts with the id.
                        Event::Bytes(bytes) => {
                            Message::binary([&id.to_le_bytes(), &bytes[..]].concat())
                        }
                    });
                });
                Box::pin(async move {
                    match opened.await {
                        Ok(stream) => (reply(id, Ok(json!(stream.id))), Some((stream.id, stream))),
                        Err(error) => (reply(id, Err(error)), None),
                    }
                })
            }
            ClientMessage::Unsubscribe { stream } => {
                subscriptions.remove(&stream);
                Box::pin(async move { (reply(id, Ok(Value::Null)), None) })
            }
        };
        // Polled once here, so that calls take their places in the order they came. One that
        // has to wait must not hold up the connection.
        match poll!(&mut call) {
            Poll::Ready((reply, opened)) => {
                subscriptions.extend(opened);
                socket.send(reply).await?;
            }
            Poll::Pending => calls.push(call),
        }
    }
}

fn reply(id: u32, result: Result<Value, ErrorInfo>) -> Message {
    text(match result {
        Ok(result) => json!({ "id": id, "result": result }),
        Err(error) => json!({ "id": id, "error": error }),
    })
}

fn text(value: serde_json::Value) -> Message {
    Message::text(value.to_string())
}
