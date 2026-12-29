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

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, pipe};
    use std::task::Poll;
    use std::time::Duration;

    use futures_util::poll;
    use serde_json::{Value, json};
    use tokio::time::timeout;

    use crate::Core;

    fn write(id: u32, data: String) -> Value {
        json!({ "cmd": "write", "id": id, "data": [data] })
    }

    #[tokio::test]
    async fn two_thousand_writes_arrive_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::at(dir.path()).unwrap();
        let (reader, writer) = pipe().unwrap();
        let input = core.inputs.open(7, Box::new(writer), String::into_bytes);
        // Read from the start: on Windows a pipe holds less than all of it.
        let lines = std::thread::spawn(move || -> Vec<String> {
            BufReader::new(reader)
                .lines()
                .map_while(Result::ok)
                .collect()
        });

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
        let lines = lines.join().unwrap();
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
        let ((stuck, to_stuck), (_reader, to_other)) = (pipe().unwrap(), pipe().unwrap());
        let encode: fn(String) -> Vec<u8> = String::into_bytes;
        let _stuck_input = core.inputs.open(1, Box::new(to_stuck), encode);
        let _other_input = core.inputs.open(2, Box::new(to_other), encode);

        let mut paste = Box::pin(core.call(write(1, "x".repeat(1_000_000))));
        let others = async {
            core.call(write(2, "hello\n".into())).await.unwrap();
            core.call(json!({ "cmd": "app_info" })).await.unwrap();
        };
        let deadline = Duration::from_secs(5);
        tokio::select! {
            biased;
            _ = &mut paste => panic!("the pipe holds 64 KB; this cannot have been written"),
            done = timeout(deadline, others) => done.unwrap(),
        }
        // The end of the program frees the thread that was stuck writing to it.
        drop(stuck);
        assert!(timeout(deadline, paste).await.unwrap().is_err());
    }
}
