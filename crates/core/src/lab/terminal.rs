//! Spike P0-6: the user's shell on a pseudo-terminal, streamed to the UI in frames.
//!
//! Flow control: the UI acknowledges bytes once they are on screen. While too many are
//! outstanding the core stops reading, the pipe fills and the program in the shell waits.
//! Without this a large `cat` would pile up in memory.

use std::io::{self, Read, Write};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use portable_pty::{CommandBuilder, PtySize};

use crate::sandbox::{Profile, Sandbox, SandboxedProcess, Stdio};

/// Bytes read from the shell but not yet acknowledged by the UI.
const WINDOW: usize = 1024 * 1024;

#[derive(Default)]
struct State {
    /// Read from the shell, not yet sent.
    buffer: Vec<u8>,
    /// Sent, not yet acknowledged.
    in_flight: usize,
    /// The shell has ended or the terminal was dropped.
    closed: bool,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

impl Shared {
    fn update<T>(&self, change: impl FnOnce(&mut State) -> T) -> T {
        let result = change(&mut self.lock());
        self.changed.notify_all();
        result
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait_while(&self, condition: impl Fn(&State) -> bool) -> MutexGuard<'_, State> {
        self.changed
            .wait_while(self.lock(), |state| condition(state))
            .unwrap_or_else(PoisonError::into_inner)
    }
}

pub struct Terminal {
    process: Mutex<SandboxedProcess>,
    shared: Arc<Shared>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols,
        rows,
        ..PtySize::default()
    }
}

impl Terminal {
    /// Returns the terminal and the way to write to it.
    pub fn open(
        cols: u16,
        rows: u16,
        frame: Duration,
        send: impl Fn(Vec<u8>) + Send + 'static,
    ) -> io::Result<(Self, Box<dyn Write + Send>)> {
        let mut shell = CommandBuilder::new_default_prog();
        shell.env("TERM", "xterm-256color");
        shell.env("COLORTERM", "truecolor");
        Self::start(shell, size(cols, rows), frame, send)
    }

    fn start(
        command: CommandBuilder,
        size: PtySize,
        frame: Duration,
        send: impl Fn(Vec<u8>) + Send + 'static,
    ) -> io::Result<(Self, Box<dyn Write + Send>)> {
        let mut process = Sandbox::spawn(Profile::UserShell, command, Stdio::Pty(size))?;
        let writer = process
            .writer
            .take()
            .ok_or_else(|| io::Error::other("no input"))?;
        let shared = Arc::<Shared>::default();
        if let Some(reader) = process.reader.take() {
            let shared = shared.clone();
            std::thread::spawn(move || read(reader, &shared));
        }
        let sender = shared.clone();
        std::thread::spawn(move || send_frames(&sender, frame, send));
        let process = Mutex::new(process);
        Ok((Self { process, shared }, writer))
    }

    pub fn resize(&self, cols: u16, rows: u16) -> io::Result<()> {
        match &self.process().pty {
            Some(pty) => pty
                .resize(size(cols, rows))
                .map_err(|error| io::Error::other(error.to_string())),
            None => Ok(()),
        }
    }

    pub fn acknowledge(&self, bytes: usize) {
        self.shared
            .update(|state| state.in_flight = state.in_flight.saturating_sub(bytes));
    }

    fn process(&self) -> MutexGuard<'_, SandboxedProcess> {
        self.process.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.shared.update(|state| state.closed = true);
    }
}

fn read(mut reader: Box<dyn Read + Send>, shared: &Shared) {
    let mut chunk = vec![0; 64 * 1024];
    loop {
        let state = shared
            .wait_while(|state| !state.closed && state.buffer.len() + state.in_flight >= WINDOW);
        if state.closed {
            return;
        }
        drop(state);
        match reader.read(&mut chunk) {
            Ok(0) | Err(_) => return shared.update(|state| state.closed = true),
            Ok(length) => shared.update(|state| state.buffer.extend_from_slice(&chunk[..length])),
        }
    }
}

/// Sends the first output after a pause at once, so typing feels immediate, and then at most
/// one frame per `frame`.
fn send_frames(shared: &Shared, frame: Duration, send: impl Fn(Vec<u8>)) {
    let mut last: Option<Instant> = None;
    loop {
        let state = shared.wait_while(|state| !state.closed && state.buffer.is_empty());
        if state.buffer.is_empty() {
            return;
        }
        drop(state);
        if let Some(wait) = last.and_then(|last| frame.checked_sub(last.elapsed())) {
            std::thread::sleep(wait);
        }
        let bytes = shared.update(|state| {
            state.in_flight += state.buffer.len();
            std::mem::take(&mut state.buffer)
        });
        last = Some(Instant::now());
        send(bytes);
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use crate::sandbox::family_of;
    use std::sync::mpsc::{Receiver, channel};

    fn open(script: &str) -> (Terminal, Box<dyn Write + Send>, Receiver<Vec<u8>>) {
        let mut command = CommandBuilder::new("sh");
        command.args(["-c", script]);
        let (tx, rx) = channel();
        let frame = Duration::from_millis(16);
        let send = move |bytes| drop(tx.send(bytes));
        let (terminal, writer) = Terminal::start(command, size(80, 24), frame, send).unwrap();
        (terminal, writer, rx)
    }

    fn read_until(rx: &Receiver<Vec<u8>>, text: &str) -> String {
        let mut seen = String::new();
        while !seen.contains(text) {
            let bytes = rx.recv_timeout(Duration::from_secs(5)).expect(text);
            seen.push_str(&String::from_utf8_lossy(&bytes));
        }
        seen
    }

    #[test]
    fn carries_input_and_size() {
        let (terminal, mut input, rx) = open("read line; echo got $line; stty size; read again");
        terminal.resize(101, 33).unwrap();
        input.write_all(b"hello\n").unwrap();
        assert!(read_until(&rx, "33 101").contains("got hello"));
    }

    #[test]
    fn stops_reading_until_output_is_acknowledged() {
        let (terminal, _input, rx) = open("head -c 5000000 /dev/zero | tr '\\0' x; echo; echo END");
        let quiet = Duration::from_millis(400);
        let mut received = 0;
        while let Ok(bytes) = rx.recv_timeout(quiet) {
            received += bytes.len();
        }
        assert!(received >= WINDOW, "{received}");
        assert!(received <= WINDOW + 64 * 1024, "{received}");
        terminal.acknowledge(received);
        loop {
            let bytes = rx.recv_timeout(Duration::from_secs(5)).unwrap();
            terminal.acknowledge(bytes.len());
            if String::from_utf8_lossy(&bytes).contains("END") {
                break;
            }
        }
    }

    #[test]
    fn dropping_it_ends_background_and_stubborn_children() {
        // One job in its own process group, and one that ignores the hang-up signal.
        let script = "set -m; sleep 987 & (trap '' HUP; sleep 988) & echo ready; sleep 989";
        let (terminal, _input, rx) = open(script);
        read_until(&rx, "ready");
        let session = terminal.process().id().unwrap();
        assert!(family_of(session).len() >= 4);
        drop(terminal);
        let deadline = Instant::now() + Duration::from_secs(3);
        while !family_of(session).is_empty() {
            assert!(Instant::now() < deadline, "children survived");
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}
