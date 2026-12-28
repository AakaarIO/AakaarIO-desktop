//! What the spikes left that a later phase still needs, behind the `lab` feature. Nothing
//! outside this module may use it.

mod lsp;
mod preview;

use std::path::Path;
use std::sync::Mutex;

use aakaar_protocol::lab::{LabRequest, LabStream, PreviewStarted};
use lsp::LanguageServer;
use serde_json::{Value, json};

use crate::input::Inputs;
use crate::{Error, Event, lock};

#[derive(Default)]
pub struct Lab {
    preview: Mutex<Option<preview::PreviewProxy>>,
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
            LabStream::Lsp { root } => {
                let command = LanguageServer::lab_command(Path::new(&root))?;
                let forward = move |message| send(Event::Json(Value::String(message)));
                let (server, writer) = LanguageServer::start(command, forward)?;
                Box::new((inputs.open(id, writer, lsp::frame), server))
            }
        })
    }
}
