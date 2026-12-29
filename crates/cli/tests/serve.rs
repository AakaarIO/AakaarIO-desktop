#![cfg(debug_assertions)]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};

use aakaar_protocol::PROTOCOL_VERSION;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::{Error, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

struct Server {
    process: Child,
    port: String,
    token: String,
    dir: tempfile::TempDir,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

fn serve() -> Server {
    let dir = tempfile::tempdir().unwrap();
    let mut process = Command::new(env!("CARGO_BIN_EXE_aakaar"));
    #[cfg(windows)]
    {
        // The first `pwsh.exe` is the shell. This one is `cmd`: no profile and no history.
        let cmd = std::env::var_os("ComSpec").unwrap();
        std::fs::copy(cmd, dir.path().join("pwsh.exe")).unwrap();
        process.env("PATH", dir.path());
    }
    let mut process = process
        .args(["serve", "--port", "0"])
        .env("AAKAAR_DATA_DIR", dir.path())
        // Never the person's own shell or home folder.
        .env("HOME", dir.path())
        .env("SHELL", "/bin/sh")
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
        dir,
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

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

async fn connect(server: &Server, version: u32) -> Socket {
    let (port, token) = (&server.port, &server.token);
    let url = format!("ws://127.0.0.1:{port}/?token={token}&protocol={version}");
    connect_async(url).await.unwrap().0
}

async fn send(socket: &mut Socket, value: Value) {
    socket.send(Message::text(value.to_string())).await.unwrap();
}

async fn next(socket: &mut Socket) -> Message {
    let patience = std::time::Duration::from_secs(10);
    let message = tokio::time::timeout(patience, socket.next()).await;
    message.expect("an answer in time").unwrap().unwrap()
}

async fn next_json(socket: &mut Socket) -> Value {
    serde_json::from_str(next(socket).await.to_text().unwrap()).unwrap()
}

#[tokio::test]
async fn answers_calls_and_streams_until_unsubscribed() {
    let server = serve();
    let mut socket = connect(&server, PROTOCOL_VERSION).await;

    let call = json!({ "type": "call", "id": 1, "request": { "cmd": "app_info" } });
    send(&mut socket, call).await;
    let reply = next_json(&mut socket).await;
    assert_eq!(reply["id"], 1);
    assert_eq!(reply["result"]["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(reply["result"]["protocol"], PROTOCOL_VERSION);

    let subscribe = json!({ "type": "subscribe", "id": 2, "stream": { "stream": "tick" } });
    send(&mut socket, subscribe).await;
    let reply = next_json(&mut socket).await;
    assert_eq!(reply["id"], 2);
    let stream = reply["result"].as_u64().expect("the stream's id");
    let event = next_json(&mut socket).await;
    assert_eq!(event, json!({ "id": 2, "event": { "count": 1 } }));

    let unsubscribe = json!({ "type": "unsubscribe", "id": 3, "stream": stream });
    send(&mut socket, unsubscribe).await;
    assert_eq!(
        next_json(&mut socket).await,
        json!({ "id": 3, "result": null })
    );
    let quiet = std::time::Duration::from_millis(1500);
    assert!(tokio::time::timeout(quiet, socket.next()).await.is_err());
}

#[tokio::test]
async fn refuses_a_client_built_for_another_version() {
    let server = serve();
    let mut socket = connect(&server, PROTOCOL_VERSION + 1).await;
    let Message::Close(Some(frame)) = next(&mut socket).await else {
        panic!("the connection was not closed");
    };
    assert_eq!(u16::from(frame.code), 4001);
    assert!(
        frame.reason.contains("Rebuild the older one"),
        "{}",
        frame.reason
    );
}

#[tokio::test]
async fn failures_carry_a_code() {
    let server = serve();
    let mut socket = connect(&server, PROTOCOL_VERSION).await;
    let messages = [
        (
            json!({ "type": "call", "request": { "cmd": "no_such_command" } }),
            "bad_request",
        ),
        (
            json!({ "type": "subscribe", "stream": { "stream": "no_such_stream" } }),
            "bad_request",
        ),
        (
            json!({ "type": "call", "request": { "cmd": "write", "id": 99, "data": ["x"] } }),
            "stream_gone",
        ),
    ];
    for (mut message, code) in messages {
        message["id"] = json!(5);
        send(&mut socket, message).await;
        let reply = next_json(&mut socket).await;
        assert_eq!(reply["id"], 5);
        assert_eq!(reply["error"]["code"], code, "{reply}");
        assert!(!reply["error"]["message"].as_str().unwrap().is_empty());
    }
}

#[cfg(all(feature = "lab", unix))]
#[tokio::test]
async fn a_stream_that_cannot_start_is_refused_with_the_reason() {
    let server = serve(); // Without AAKAAR_LAB_LSP there is no language server to start.
    let mut socket = connect(&server, PROTOCOL_VERSION).await;
    let stream = json!({ "stream": "lsp", "root": "/" });
    send(
        &mut socket,
        json!({ "type": "subscribe", "id": 1, "stream": stream }),
    )
    .await;
    let reply = next_json(&mut socket).await;
    assert_eq!(reply["error"]["code"], "internal");
    assert_eq!(reply["error"]["message"], "AAKAAR_LAB_LSP is not set");
}

#[tokio::test]
async fn two_thousand_writes_arrive_in_order() {
    let server = serve();
    let mut socket = connect(&server, PROTOCOL_VERSION).await;
    let open = json!({ "cmd": "open_project", "path": server.dir.path() });
    send(
        &mut socket,
        json!({ "type": "call", "id": 0, "request": open }),
    )
    .await;
    let project = next_json(&mut socket).await["result"]["id"].clone();
    let stream = json!({ "stream": "terminal", "project": project, "cols": 80, "rows": 24 });
    send(
        &mut socket,
        json!({ "type": "subscribe", "id": 1, "stream": stream }),
    )
    .await;
    let id = loop {
        if let Message::Text(text) = next(&mut socket).await {
            break serde_json::from_str::<Value>(&text).unwrap()["result"].clone();
        }
    };
    let write = |data: String| {
        let request = json!({ "cmd": "write", "id": id, "data": [data] });
        json!({ "type": "call", "id": 2, "request": request })
    };
    let mut seen = String::new();
    if cfg!(windows) {
        // The echo cannot be turned off there, so the program itself looks at what arrives.
        let script = "$a = @(); 'rea' + 'dy'; while (($l = [Console]::ReadLine()) -ne 'end') \
                      { $a += $l }; 'in order: ' + (($a -join ' ') -eq ((0..1999) -join ' '))";
        let windows = std::env::var("SystemRoot").unwrap();
        let powershell = format!(r"{windows}\System32\WindowsPowerShell\v1.0\powershell.exe");
        // First the answer to where the cursor is, which Windows waits for.
        let start = format!("\x1b[1;1R{powershell} -NoProfile -Command \"{script}\"\r");
        send(&mut socket, write(start)).await;
        read_until(&mut socket, &mut seen, "ready").await;
        for n in 0..2000 {
            send(&mut socket, write(format!("{n}\r"))).await;
        }
        send(&mut socket, write("end\r".into())).await;
        read_until(&mut socket, &mut seen, "in order: True").await;
        return;
    }
    // The terminal's own echo is off, so what comes back went through `cat`.
    send(
        &mut socket,
        write("stty -echo -icanon; echo ready; cat\n".into()),
    )
    .await;
    read_until(&mut socket, &mut seen, "ready\r\n").await;

    for n in 0..2000 {
        send(&mut socket, write(format!("{n}\n"))).await;
    }
    send(&mut socket, write("end\n".into())).await;
    seen.clear();
    read_until(&mut socket, &mut seen, "end\r\n").await;
    let expected: Vec<String> = (0..2000).map(|n| n.to_string()).collect();
    let arrived: Vec<&str> = seen.lines().take(2000).collect();
    assert_eq!(arrived, expected);
}

async fn read_until(socket: &mut Socket, seen: &mut String, text: &str) {
    while !seen.contains(text) {
        if let Message::Binary(bytes) = next(socket).await {
            seen.push_str(&String::from_utf8_lossy(&bytes[4..]));
        }
    }
}
