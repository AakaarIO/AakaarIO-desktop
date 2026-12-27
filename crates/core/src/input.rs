//! Input to a running process. It is written on its own thread, in the order it was sent, so a
//! program that has stopped reading holds up only its own input and never the core.

use std::collections::HashMap;
use std::io::{self, Write};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};

use tokio::sync::oneshot;

use crate::{Error, lock};

struct Batch {
    data: Vec<String>,
    done: oneshot::Sender<io::Result<()>>,
}

/// The processes that take input now, by stream id.
#[derive(Clone, Default)]
pub struct Inputs(Arc<Mutex<HashMap<u32, Sender<Batch>>>>);

impl Inputs {
    /// Takes over `writer`. `encode` turns one message into the bytes the program expects.
    pub fn open(
        &self,
        id: u32,
        mut writer: Box<dyn Write + Send>,
        encode: fn(String) -> Vec<u8>,
    ) -> OpenInput {
        let (queue, batches) = channel::<Batch>();
        std::thread::spawn(move || {
            for Batch { data, done } in batches {
                let bytes: Vec<u8> = data.into_iter().flat_map(encode).collect();
                let _ = done.send(writer.write_all(&bytes).and_then(|()| writer.flush()));
            }
        });
        lock(&self.0).insert(id, queue);
        OpenInput {
            id,
            inputs: self.clone(),
        }
    }

    /// Joins the queue on the first poll, then waits until the program has taken the data.
    pub async fn write(&self, id: u32, data: Vec<String>) -> Result<(), Error> {
        let (done, written) = oneshot::channel();
        let queue = lock(&self.0).get(&id).cloned();
        queue
            .and_then(|queue| queue.send(Batch { data, done }).ok())
            .ok_or(Error::StreamGone(id))?;
        Ok(written.await.map_err(|_| Error::StreamGone(id))??)
    }
}

/// Dropping it closes the input, once what is queued has been written.
pub struct OpenInput {
    id: u32,
    inputs: Inputs,
}

impl Drop for OpenInput {
    fn drop(&mut self) {
        lock(&self.inputs.0).remove(&self.id);
    }
}
