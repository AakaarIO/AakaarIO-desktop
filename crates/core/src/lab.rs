//! What the spikes left that a later phase still needs, behind the `lab` feature. Nothing
//! outside this module may use it.

mod lsp;
mod preview;
mod terminal;

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aakaar_protocol::lab::{LabEvent, LabRequest, LabStream, PreviewStarted};
use lsp::LanguageServer;
use serde_json::{Value, json};
use terminal::Terminal;

use crate::input::Inputs;
use crate::{Error, Event, Task, lock};

#[derive(Default)]
pub struct Lab {
    preview: Mutex<Option<preview::PreviewProxy>>,
    /// By stream id. The subscription owns the terminal; this only finds it.
    terminals: Mutex<HashMap<u32, Weak<Terminal>>>,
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
            LabRequest::TerminalResize { id, cols, rows } => {
                json!(self.terminal(id)?.resize(cols, rows)?)
            }
            LabRequest::TerminalAck { id, bytes } => {
                json!(self.terminal(id)?.acknowledge(bytes as usize))
            }
            LabRequest::LabReport { text } => {
                json!(std::fs::write(data_dir.join("lab-report.json"), text)?)
            }
        })
    }

    pub fn subscribe(
        &self,
        id: u32,
        stream: LabStream,
        inputs: &Inputs,
        send: impl Fn(Event) + Send + 'static,
    ) -> Result<Box<dyn Send>, Error> {
        Ok(match stream {
            LabStream::Terminal {
                cols,
                rows,
                frame_ms,
            } => {
                let frame = Duration::from_millis(frame_ms.into());
                let send = move |bytes| send(Event::Bytes(bytes));
                let (terminal, writer) = Terminal::open(cols, rows, frame, send)?;
                let terminal = Arc::new(terminal);
                let mut terminals = lock(&self.terminals);
                terminals.retain(|_, terminal| terminal.strong_count() > 0);
                terminals.insert(id, Arc::downgrade(&terminal));
                Box::new((inputs.open(id, writer, String::into_bytes), terminal))
            }
            LabStream::Lsp { root } => {
                let command = LanguageServer::lab_command(Path::new(&root))?;
                let forward = move |message| send(Event::Json(Value::String(message)));
                let (server, writer) = LanguageServer::start(command, forward)?;
                Box::new((inputs.open(id, writer, lsp::frame), server))
            }
            LabStream::LabEvents {
                per_second,
                frame_ms,
            } => Task::boxed(tokio::spawn(lab_events(per_second, frame_ms, send))),
        })
    }

    fn terminal(&self, id: u32) -> Result<Arc<Terminal>, Error> {
        let terminal = lock(&self.terminals).get(&id).and_then(Weak::upgrade);
        terminal.ok_or(Error::StreamGone(id))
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

#[cfg(all(test, unix))]
mod tests {
    use std::io::{BufRead, BufReader};
    use std::task::Poll;

    use futures_util::poll;
    use portable_pty::CommandBuilder;

    use super::*;
    use crate::Core;
    use crate::sandbox::{Profile, Sandbox, SandboxedProcess, Stdio};

    fn start(program: &str, args: &[&str]) -> SandboxedProcess {
        let mut command = CommandBuilder::new(program);
        command.args(args);
        Sandbox::spawn(Profile::LanguageServer, command, Stdio::Pipes).unwrap()
    }

    fn write(id: u32, data: String) -> Value {
        json!({ "cmd": "write", "id": id, "data": [data] })
    }

    #[tokio::test]
    async fn two_thousand_writes_arrive_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::at(dir.path()).unwrap();
        let mut cat = start("cat", &[]);
        let writer = cat.writer.take().unwrap();
        let input = core.inputs.open(7, writer, String::into_bytes);

        let calls = (0..2000).map(|n| Box::pin(core.call(write(7, format!("{n}\n")))));
        let calls: Vec<_> = calls.collect();
        let mut waiting = Vec::new();
        for mut call in calls {
            // Sent, without waiting for the answer.
            match poll!(&mut call) {
                Poll::Ready(result) => assert_eq!(result.unwrap(), Value::Null),
                Poll::Pending => waiting.push(call),
            }
        }
        for call in waiting.into_iter().rev() {
            call.await.unwrap();
        }
        drop(input);
        let lines = BufReader::new(cat.reader.take().unwrap()).lines();
        let lines: Vec<String> = lines.map_while(Result::ok).collect();
        let expected: Vec<String> = (0..2000).map(|n| n.to_string()).collect();
        assert_eq!(lines, expected);

        let error = core.call(write(7, "late".into())).await.unwrap_err();
        assert_eq!(error.code, aakaar_protocol::ErrorCode::StreamGone);
    }

    /// A program that has stopped reading holds up only its own input.
    #[tokio::test]
    async fn a_stuck_program_does_not_block_the_core() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::at(dir.path()).unwrap();
        let (mut stuck, mut cat) = (start("sleep", &["60"]), start("cat", &[]));
        let encode: fn(String) -> Vec<u8> = String::into_bytes;
        let _stuck_input = core.inputs.open(1, stuck.writer.take().unwrap(), encode);
        let _cat_input = core.inputs.open(2, cat.writer.take().unwrap(), encode);

        let mut paste = Box::pin(core.call(write(1, "x".repeat(1_000_000))));
        let others = async {
            core.call(write(2, "hello\n".into())).await.unwrap();
            core.call(json!({ "cmd": "app_info" })).await.unwrap();
        };
        let deadline = Duration::from_secs(5);
        tokio::select! {
            biased;
            _ = &mut paste => panic!("the pipe holds 64 KB; this cannot have been written"),
            done = tokio::time::timeout(deadline, others) => done.unwrap(),
        }
        // Ending the program frees the thread that was stuck writing to it.
        drop(stuck);
        assert!(
            tokio::time::timeout(deadline, paste)
                .await
                .unwrap()
                .is_err()
        );
    }
}
