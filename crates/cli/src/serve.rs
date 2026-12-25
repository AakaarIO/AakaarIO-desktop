//! `aakaar serve`: the core over a WebSocket, so the UI can run in a normal browser.
//! Development builds only. Listens on loopback and needs the token it prints.

use std::collections::HashMap;

use aakaar_core::{Core, Error, Event, Subscription};
use aakaar_protocol::{Request, Stream};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::handshake::server::{
    ErrorResponse, Request as Handshake, Response,
};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::{self, Message};

/// `id` is chosen by the client; every reply and event carries it back.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientMessage {
    Call { id: u32, request: Request },
    Subscribe { id: u32, stream: Stream },
    Unsubscribe { id: u32 },
}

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
    let expected = format!("token={token}");
    // The library fixes the size of the error type.
    #[allow(clippy::result_large_err)]
    let check = |request: &Handshake, response: Response| -> Result<Response, ErrorResponse> {
        if request.uri().query() == Some(&expected) {
            return Ok(response);
        }
        let mut refusal = ErrorResponse::new(Some("wrong or missing token".into()));
        *refusal.status_mut() = StatusCode::UNAUTHORIZED;
        Err(refusal)
    };
    let mut socket = tokio_tungstenite::accept_hdr_async(tcp, check).await?;

    // Dropping this map when the connection ends stops every stream it started.
    let mut subscriptions: HashMap<u32, Subscription> = HashMap::new();
    let (events, mut outbox) = mpsc::unbounded_channel::<Message>();
    loop {
        let reply = tokio::select! {
            Some(event) = outbox.recv() => Some(event),
            message = socket.next() => match message.transpose()? {
                None | Some(Message::Close(_)) => return Ok(()),
                Some(Message::Text(body)) => match serde_json::from_str(&body) {
                    Ok(message) => handle(core, message, &mut subscriptions, &events).await,
                    Err(error) => Some(text(json!({ "error": error.to_string() }))),
                },
                Some(_) => None,
            },
        };
        if let Some(reply) = reply {
            socket.send(reply).await?;
        }
    }
}

async fn handle(
    core: &Core,
    message: ClientMessage,
    subscriptions: &mut HashMap<u32, Subscription>,
    events: &mpsc::UnboundedSender<Message>,
) -> Option<Message> {
    match message {
        ClientMessage::Call { id, request } => Some(text(match core.handle(request).await {
            Ok(result) => json!({ "id": id, "result": result }),
            Err(error) => json!({ "id": id, "error": error.to_string() }),
        })),
        ClientMessage::Subscribe { id, stream } => {
            let events = events.clone();
            let send = move |event| {
                let _ = events.send(match event {
                    Event::Json(event) => text(json!({ "id": id, "event": event })),
                    // Bytes travel as a binary message that starts with the id.
                    Event::Bytes(bytes) => {
                        Message::binary([&id.to_le_bytes(), &bytes[..]].concat())
                    }
                });
            };
            match core.subscribe(stream, send) {
                Ok(subscription) => {
                    subscriptions.insert(id, subscription);
                    None
                }
                Err(error) => Some(text(json!({ "id": id, "error": error.to_string() }))),
            }
        }
        ClientMessage::Unsubscribe { id } => {
            subscriptions.remove(&id);
            None
        }
    }
}

fn text(value: serde_json::Value) -> Message {
    Message::text(value.to_string())
}
