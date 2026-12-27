//! What the spikes left that a later phase still needs, behind the `lab` feature. Nothing
//! outside this module may use it.

mod lsp;
mod preview;
mod terminal;

use std::path::Path;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aakaar_protocol::lab::{LabEvent, LabRequest, LabStream, PreviewStarted};
use lsp::LanguageServer;
use serde_json::{Value, json};
use terminal::Terminal;

use crate::{Error, Event, Subscription, lock};

#[derive(Default)]
pub struct Lab {
    preview: Mutex<Option<preview::PreviewProxy>>,
    /// The subscription owns the terminal; this only finds it for input.
    terminal: Mutex<Weak<Terminal>>,
    language_server: Mutex<Weak<LanguageServer>>,
}

impl Lab {
    pub async fn handle(&self, request: LabRequest, data_dir: &Path) -> Result<Value, Error> {
        Ok(match request {
            LabRequest::PreviewStart { upstream } => {
                let proxy = preview::PreviewProxy::start(upstream).await?;
                let port = proxy.port;
                *lock(&self.preview) = Some(proxy);
                json!(PreviewStarted { port })
            }
            LabRequest::TerminalInput { data } => json!(self.terminal()?.input(&data)?),
            LabRequest::TerminalResize { cols, rows } => {
                json!(self.terminal()?.resize(cols, rows)?)
            }
            LabRequest::TerminalAck { bytes } => {
                json!(self.terminal()?.acknowledge(bytes as usize))
            }
            LabRequest::LspSend { message } => {
                let server = lock(&self.language_server).upgrade();
                let server = server.ok_or(Error::NotRunning("language server"))?;
                json!(server.send(&message)?)
            }
            LabRequest::LabReport { text } => {
                json!(std::fs::write(data_dir.join("lab-report.json"), text)?)
            }
        })
    }

    pub fn subscribe(
        &self,
        stream: LabStream,
        send: impl Fn(Event) + Send + 'static,
    ) -> Result<Subscription, Error> {
        Ok(match stream {
            LabStream::Terminal {
                cols,
                rows,
                frame_ms,
            } => {
                let frame = Duration::from_millis(frame_ms.into());
                let send = move |bytes| send(Event::Bytes(bytes));
                let terminal = Arc::new(Terminal::open(cols, rows, frame, send)?);
                *lock(&self.terminal) = Arc::downgrade(&terminal);
                Subscription(Box::new(terminal))
            }
            LabStream::Lsp { root } => {
                let command = LanguageServer::lab_command(Path::new(&root))?;
                let forward = move |message| send(Event::Json(Value::String(message)));
                let server = Arc::new(LanguageServer::start(command, forward)?);
                *lock(&self.language_server) = Arc::downgrade(&server);
                Subscription(Box::new(server))
            }
            LabStream::LabEvents {
                per_second,
                frame_ms,
            } => Subscription::task(tokio::spawn(lab_events(per_second, frame_ms, send))),
        })
    }

    fn terminal(&self) -> Result<Arc<Terminal>, Error> {
        let terminal = lock(&self.terminal).upgrade();
        terminal.ok_or(Error::NotRunning("terminal"))
    }
}

async fn lab_events(per_second: u32, frame_ms: u32, send: impl Fn(Event)) {
    let start = tokio::time::Instant::now();
    let mut timer = tokio::time::interval(Duration::from_millis(frame_ms.max(1).into()));
    let mut seq: u32 = 0;
    loop {
        timer.tick().await;
        let due = (start.elapsed().as_secs_f64() * f64::from(per_second)) as u32;
        let since_epoch = SystemTime::now().duration_since(UNIX_EPOCH);
        let sent_ms = since_epoch.unwrap_or_default().as_secs_f64() * 1000.0;
        let events: Vec<LabEvent> = (seq..due)
            .map(|seq| LabEvent {
                seq,
                sent_ms,
                kind: "assistant_message".into(),
                text: "a few words of streamed text".into(),
            })
            .collect();
        seq = due;
        if frame_ms == 0 {
            for event in events {
                send(Event::Json(json!([event])));
            }
        } else if !events.is_empty() {
            send(Event::Json(json!(events)));
        }
    }
}
