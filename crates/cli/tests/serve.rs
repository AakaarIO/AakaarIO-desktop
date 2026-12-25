#![cfg(debug_assertions)]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};

use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::{Error, Message};

struct Server {
    process: Child,
    port: String,
    token: String,
    _dir: tempfile::TempDir,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

fn serve() -> Server {
    let dir = tempfile::tempdir().unwrap();
    let mut process = Command::new(env!("CARGO_BIN_EXE_aakaar"))
        .args(["serve", "--port", "0"])
        .env("AAKAAR_DATA_DIR", dir.path())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let address = BufReader::new(process.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok)
        .find_map(|line| line.split_once("#core=").map(|(_, rest)| rest.to_owned()))
        .expect("serve prints its address");
    let (port, token) = address.split_once('.').unwrap();
    Server {
        process,
        port: port.into(),
        token: token.into(),
        _dir: dir,
    }
}

#[tokio::test]
async fn refuses_a_wrong_or_missing_token() {
    let server = serve();
    for query in ["", "?token=", "?token=wrong"] {
        let url = format!("ws://127.0.0.1:{}/{query}", server.port);
        match connect_async(url).await {
            Err(Error::Http(response)) => assert_eq!(response.status(), 401),
            other => panic!("{query:?} was not refused: {other:?}"),
        }
    }
}

#[tokio::test]
async fn answers_calls_and_streams_until_unsubscribed() {
    let server = serve();
    let url = format!("ws://127.0.0.1:{}/?token={}", server.port, server.token);
    let (mut socket, _) = connect_async(url).await.unwrap();
    let send = |value: Value| Message::text(value.to_string());

    let call = json!({ "type": "call", "id": 1, "request": { "cmd": "app_info" } });
    socket.send(send(call)).await.unwrap();
    let reply: Value =
        serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(reply["id"], 1);
    assert_eq!(reply["result"]["version"], env!("CARGO_PKG_VERSION"));

    let subscribe = json!({ "type": "subscribe", "id": 2, "stream": { "stream": "tick" } });
    socket.send(send(subscribe)).await.unwrap();
    let event: Value =
        serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(event, json!({ "id": 2, "event": { "count": 1 } }));

    let unsubscribe = json!({ "type": "unsubscribe", "id": 2 });
    socket.send(send(unsubscribe)).await.unwrap();
    let quiet = std::time::Duration::from_millis(1500);
    assert!(tokio::time::timeout(quiet, socket.next()).await.is_err());
}
