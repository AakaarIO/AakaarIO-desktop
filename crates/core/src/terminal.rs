//! The person's shell on a pseudo-terminal, streamed to the UI in frames.
//!
//! Flow control: the UI acknowledges bytes once they are on screen. While too many are
//! outstanding the core stops reading, the pipe fills and the program in the shell waits.
//! Without this a large `cat` would pile up in memory.
//!
//! Known gap on Linux: a program that starts a session of its own (`setsid`) outlives its terminal, until
//! the sandbox of Phase 3 puts everything in a control group.

use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use portable_pty::{CommandBuilder, PtySize};

use crate::sandbox::{Profile, Sandbox, SandboxedProcess, Stdio};

/// Bytes read from the shell but not yet acknowledged by the UI.
const WINDOW: usize = 1024 * 1024;
/// The shortest time between two messages to the UI.
const FRAME: Duration = Duration::from_millis(4);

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
    /// None once it was ended.
    process: Arc<Mutex<Option<SandboxedProcess>>>,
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
    /// Starts the shell in `folder`. Returns the terminal and the way to write to it. `send` gets
    /// the output, and nothing when the shell has ended.
    pub fn open(
        folder: &Path,
        cols: u16,
        rows: u16,
        send: impl Fn(Vec<u8>) + Send + 'static,
    ) -> io::Result<(Self, Box<dyn Write + Send>)> {
        let mut shell = shell();
        shell.cwd(crate::files::plain(folder));
        shell.env("TERM", "xterm-256color");
        shell.env("COLORTERM", "truecolor");
        Self::start(shell, size(cols, rows), send)
    }

    fn start(
        command: CommandBuilder,
        size: PtySize,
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
        std::thread::spawn(move || send_frames(&sender, send));
        let process = Arc::new(Mutex::new(Some(process)));
        #[cfg(windows)]
        close_with_shell(&process);
        Ok((Self { process, shared }, writer))
    }

    pub fn resize(&self, cols: u16, rows: u16) -> io::Result<()> {
        match self
            .process()
            .as_ref()
            .and_then(|process| process.pty.as_ref())
        {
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

    /// Ends the shell and everything in its session.
    pub fn end(&self) {
        self.shared.update(|state| state.closed = true);
        let process = self.process().take();
        drop(process);
    }

    fn process(&self) -> MutexGuard<'_, Option<SandboxedProcess>> {
        crate::lock(&self.process)
    }
}

/// Closes the pseudo-terminal when the shell has ended. Only then does its reader come to an end,
/// after the last output.
#[cfg(windows)]
fn close_with_shell(process: &Arc<Mutex<Option<SandboxedProcess>>>) {
    let weak = Arc::downgrade(process);
    if let Some(process) = crate::lock(process).as_mut() {
        process.when_ended(move || {
            let ended = weak
                .upgrade()
                .and_then(|process| crate::lock(&process).take());
            drop(ended); // After the lock is released: closing can take a moment.
        });
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.end();
    }
}

/// `$SHELL`, or `/bin/sh` if there is none that can be started.
#[cfg(unix)]
fn shell() -> CommandBuilder {
    let shell = std::env::var_os("SHELL").filter(|shell| Path::new(shell).is_file());
    let mut command = CommandBuilder::new(shell.unwrap_or_else(|| "/bin/sh".into()));
    if cfg!(target_os = "macos") {
        command.arg("-l"); // There, `PATH` is only set in a login shell.
    }
    command
}

/// PowerShell 7 if it is installed, or the PowerShell that is part of Windows, or `cmd`.
#[cfg(windows)]
fn shell() -> CommandBuilder {
    // Full paths only: a `pwsh.exe` that lies in the project must never be started.
    let path = std::env::var_os("PATH").unwrap_or_default();
    let folders = std::env::split_paths(&path).filter(|folder| folder.is_absolute());
    let new = folders.map(|folder| folder.join("pwsh.exe"));
    let windows = std::env::var_os("SystemRoot").map(std::path::PathBuf::from);
    let old = windows.map(|root| root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
    // Not `is_file`: from the Microsoft Store it is an alias, which cannot be followed.
    let mut found = new
        .chain(old)
        .filter(|shell| shell.symlink_metadata().is_ok());
    match found.next() {
        Some(shell) => {
            let mut command = CommandBuilder::new(shell);
            command.arg("-NoLogo");
            command
        }
        None => CommandBuilder::new_default_prog(),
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

/// Sends the first output after a pause at once, so typing feels immediate, and then one message
/// per frame.
fn send_frames(shared: &Shared, send: impl Fn(Vec<u8>)) {
    let mut last: Option<Instant> = None;
    loop {
        let state = shared.wait_while(|state| !state.closed && state.buffer.is_empty());
        if state.buffer.is_empty() {
            drop(state);
            return send(Vec::new());
        }
        drop(state);
        if let Some(wait) = last.and_then(|last| FRAME.checked_sub(last.elapsed())) {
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
        let send = move |bytes| drop(tx.send(bytes));
        let (terminal, writer) = Terminal::start(command, size(80, 24), send).unwrap();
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
        let script = "set -m; sleep 987 & (trap '' HUP; echo ready; sleep 988) & sleep 989";
        let (terminal, _input, rx) = open(script);
        read_until(&rx, "ready");
        let session = terminal.process().as_ref().unwrap().id().unwrap();
        let wait_for = |what: &str, done: &dyn Fn(usize) -> bool| {
            let deadline = Instant::now() + Duration::from_secs(3);
            while !done(family_of(session).len()) {
                assert!(Instant::now() < deadline, "{what}");
                std::thread::sleep(Duration::from_millis(20));
            }
        };
        // The shell and its three children, which it starts in its own time.
        wait_for("not all children started", &|count| count >= 4);
        drop(terminal);
        wait_for("children survived", &|count| count == 0);
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, channel};

    /// Windows' own PowerShell, without the person's profile.
    fn open(script: &str) -> (Terminal, Box<dyn Write + Send>, Receiver<Vec<u8>>) {
        let mut command = CommandBuilder::new("powershell.exe");
        command.args(["-NoLogo", "-NoProfile", "-Command", script]);
        let (tx, rx) = channel();
        let send = move |bytes| drop(tx.send(bytes));
        let (terminal, mut writer) = Terminal::start(command, size(80, 24), send).unwrap();
        // Windows asks where the cursor is and waits for the answer, which xterm.js gives.
        writer.write_all(b"\x1b[1;1R").unwrap();
        (terminal, writer, rx)
    }

    fn read_until(rx: &Receiver<Vec<u8>>, text: &str) -> String {
        let mut seen = String::new();
        while !seen.contains(text) {
            let bytes = rx.recv_timeout(Duration::from_secs(15));
            let bytes = bytes.unwrap_or_else(|_| panic!("wanted {text}, saw {seen:?}"));
            seen.push_str(&String::from_utf8_lossy(&bytes));
        }
        seen
    }

    #[test]
    fn carries_input_and_size_and_says_when_the_shell_has_ended() {
        let script = "'ready'; $line = [Console]::ReadLine(); \"got $line\"; \
                      \"$([Console]::WindowWidth)x$([Console]::WindowHeight)\"";
        let (terminal, mut input, rx) = open(script);
        read_until(&rx, "ready");
        terminal.resize(101, 33).unwrap();
        input.write_all(b"hello\r").unwrap();
        let seen = read_until(&rx, "101x33");
        assert!(seen.contains("got hello"), "{seen:?}");
        while !rx.recv_timeout(Duration::from_secs(5)).unwrap().is_empty() {}
        assert!(terminal.process().is_none());
    }

    #[test]
    fn stops_reading_until_output_is_acknowledged() {
        let script = "$line = 'x' * 79; $many = (@($line) * 1000) -join \"`n\"; \
                      foreach ($i in 1..40) { [Console]::WriteLine($many) }; 'END'";
        let (terminal, _input, rx) = open(script);
        let mut received = 0;
        while received < 1000 {
            received += rx.recv_timeout(Duration::from_secs(15)).unwrap().len();
        }
        while let Ok(bytes) = rx.recv_timeout(Duration::from_millis(1500)) {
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
    fn dropping_it_ends_children_with_and_without_a_console_of_their_own() {
        // `ping` shares the console. The other has none, so closing the console leaves it alone.
        let script = "Start-Process -NoNewWindow ping '-n 60 127.0.0.1'; \
                      Start-Process -WindowStyle Hidden powershell '-NoProfile -Command Start-Sleep 60'; \
                      'ready'; Start-Sleep 60";
        let (terminal, _input, rx) = open(script);
        read_until(&rx, "ready");
        let ids = terminal.process().as_ref().unwrap().family();
        assert!(ids.len() >= 3, "{ids:?}");
        drop(terminal);
        let deadline = Instant::now() + Duration::from_secs(5);
        while ids.iter().any(|id| is_running(*id)) {
            assert!(Instant::now() < deadline, "children survived");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn is_running(id: usize) -> bool {
        let list = std::process::Command::new("tasklist")
            .args(["/NH", "/FO", "CSV", "/FI", &format!("PID eq {id}")])
            .output();
        String::from_utf8_lossy(&list.unwrap().stdout).contains(&format!("\"{id}\""))
    }

    #[test]
    fn the_shell_is_powershell_by_its_full_path() {
        let shell = shell();
        let program = Path::new(&shell.get_argv()[0]);
        assert!(program.is_absolute(), "{program:?}");
        let name = program.file_stem().unwrap();
        assert!(name == "pwsh" || name == "powershell", "{name:?}");
    }
}
