//! A project's long-lived processes: its dev server, or an install. They end with the project or
//! the app, together with everything they started.

use std::collections::{HashMap, VecDeque};
use std::io::{self, Read};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use portable_pty::CommandBuilder;
use tokio::sync::watch;

use crate::lock;
use crate::sandbox::{self, Profile, Sandbox, SandboxedProcess, Stdio};

/// How often to look whether a task answers, or has ended.
const LOOK: Duration = Duration::from_millis(200);
/// How long a task that was stopped has until the next one may start.
const END: Duration = Duration::from_secs(3);
/// What a log keeps at most.
const LOG_LINES: usize = 2000;
const LOG_BYTES: usize = 1024 * 1024;
/// A longer line is cut in pieces, so that output without line ends cannot grow without limit.
const LINE_BYTES: usize = 8 * 1024;
/// The first port to try is this one plus a number from the project's id.
const PORTS: u16 = 42_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
    DevServer,
    Install,
}

/// What to run. It comes from the core, never from the UI or a project's files alone.
#[derive(Debug, Clone)]
pub struct Command {
    pub program: PathBuf,
    /// `{port}` stands for the port of a dev server. It is in the variable `PORT` too.
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub folder: PathBuf,
    /// A dev server that does not answer for so long has failed.
    pub patience: Duration,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    Starting,
    /// A dev server answers on its port. An install runs.
    Running,
    /// The person ended it, or an install is done.
    Stopped,
    /// It ended by itself, or never answered.
    Failed {
        why: String,
    },
}

impl State {
    fn is_over(&self) -> bool {
        matches!(self, Self::Stopped | Self::Failed { .. })
    }
}

pub struct Task {
    pub kind: Kind,
    /// The one a dev server has to use, on `127.0.0.1`.
    pub port: Option<u16>,
    state: watch::Sender<State>,
    log: Mutex<Log>,
    /// Told the number of lines there have been.
    lines: watch::Sender<u64>,
    /// None once it was ended.
    process: Mutex<Option<SandboxedProcess>>,
}

impl Task {
    /// The state now and after every change.
    pub fn state(&self) -> watch::Receiver<State> {
        self.state.subscribe()
    }

    /// How many lines there have been, now and after every change.
    pub fn lines(&self) -> watch::Receiver<u64> {
        self.lines.subscribe()
    }

    /// The lines from number `from` on that are still kept, and the number to ask for next. Who
    /// reads slowly misses lines; nothing piles up.
    pub fn log(&self, from: u64) -> (u64, Vec<String>) {
        let log = lock(&self.log);
        let gone = log.count - log.lines.len() as u64;
        let skip = usize::try_from(from.saturating_sub(gone)).unwrap_or(usize::MAX);
        (log.count, log.lines.iter().skip(skip).cloned().collect())
    }

    /// Ends it with everything it started. The first end counts.
    fn end(&self, state: State) {
        let process = lock(&self.process).take();
        self.state.send_if_modified(|now| {
            let ends = !now.is_over();
            if ends {
                *now = state;
            }
            ends
        });
        drop(process);
    }

    fn add(&self, line: &[u8]) {
        let line = String::from_utf8_lossy(line);
        let count = lock(&self.log).add(line.trim_end_matches('\r').into());
        self.lines.send_replace(count);
    }
}

#[derive(Default)]
struct Log {
    lines: VecDeque<String>,
    bytes: usize,
    /// Of all lines, also of those that are gone.
    count: u64,
}

impl Log {
    fn add(&mut self, line: String) -> u64 {
        self.bytes += line.len();
        self.lines.push_back(line);
        while self.lines.len() > LOG_LINES || self.bytes > LOG_BYTES {
            let gone = self.lines.pop_front();
            self.bytes -= gone.map_or(0, |line| line.len());
        }
        self.count += 1;
        self.count
    }
}

/// The tasks of all open projects. A project has one of each kind at most.
pub struct Tasks {
    all: Mutex<HashMap<(u32, Kind), Arc<Task>>>,
    /// Told when a task starts, and when a project is closed.
    started: watch::Sender<()>,
}

impl Default for Tasks {
    fn default() -> Self {
        Self {
            all: Mutex::default(),
            started: watch::Sender::new(()),
        }
    }
}

impl Tasks {
    /// Starts a task. If it is running already, that is the answer.
    pub fn start(&self, project: u32, kind: Kind, command: &Command) -> io::Result<Arc<Task>> {
        // Held until the task is in the list, so that two starts are one task.
        let mut all = lock(&self.all);
        let last = all.get(&(project, kind));
        if let Some(task) = last.filter(|task| !task.state.borrow().is_over()) {
            return Ok(task.clone());
        }
        let port = match kind {
            Kind::DevServer => Some(free_port(project, last.and_then(|task| task.port))?),
            Kind::Install => None,
        };
        let task = start(kind, port, command)?;
        all.insert((project, kind), task.clone());
        self.started.send_replace(());
        Ok(task)
    }

    /// Changes when a task starts, and when a project is closed.
    pub fn started(&self) -> watch::Receiver<()> {
        self.started.subscribe()
    }

    /// The task that was started last, also if it is over.
    pub fn get(&self, project: u32, kind: Kind) -> Option<Arc<Task>> {
        lock(&self.all).get(&(project, kind)).cloned()
    }

    pub fn stop(&self, project: u32, kind: Kind) {
        if let Some(task) = self.get(project, kind) {
            task.end(State::Stopped);
        }
    }

    /// Stops the task, waits until it is gone, and starts it. Blocks for a moment.
    pub fn restart(&self, project: u32, kind: Kind, command: &Command) -> io::Result<Arc<Task>> {
        self.stop(project, kind);
        sandbox::wait_until_ended(END);
        self.start(project, kind, command)
    }

    /// Ends the tasks of these projects and forgets them.
    pub fn close(&self, which: impl Fn(u32) -> bool) {
        let closed: Vec<_> = lock(&self.all)
            .extract_if(|(project, _), _| which(*project))
            .collect();
        for (_, task) in closed {
            task.end(State::Stopped);
        }
        self.started.send_replace(());
    }
}

fn start(kind: Kind, port: Option<u16>, command: &Command) -> io::Result<Arc<Task>> {
    let mut builder = CommandBuilder::new(&command.program);
    let number = port.map(|port| port.to_string()).unwrap_or_default();
    for arg in &command.args {
        builder.arg(arg.replace("{port}", &number));
    }
    if port.is_some() {
        builder.env("PORT", &number);
    }
    for (name, value) in &command.env {
        builder.env(name, value);
    }
    builder.cwd(crate::files::plain(&command.folder));
    let profile = match kind {
        Kind::DevServer => Profile::DevServer,
        Kind::Install => Profile::Install,
    };
    let mut process = Sandbox::spawn(profile, builder, Stdio::Output)?;
    let outputs = [process.reader.take(), process.errors.take()];
    let first = match kind {
        Kind::DevServer => State::Starting,
        Kind::Install => State::Running,
    };
    let task = Arc::new(Task {
        kind,
        port,
        state: watch::Sender::new(first),
        log: Mutex::default(),
        lines: watch::Sender::new(0),
        process: Mutex::new(Some(process)),
    });
    let readers = outputs.into_iter().flatten().map(|output| {
        let task = task.clone();
        std::thread::spawn(move || read(output, &task))
    });
    let readers = readers.collect();
    let (watched, patience) = (task.clone(), command.patience);
    std::thread::spawn(move || watch_over(&watched, readers, patience));
    Ok(task)
}

/// Follows a task until it is over.
fn watch_over(task: &Task, readers: Vec<std::thread::JoinHandle<()>>, patience: Duration) {
    let start = Instant::now();
    loop {
        let ended = match lock(&task.process).as_mut() {
            Some(process) => process.exit_code(),
            None => return,
        };
        if let Some(code) = ended {
            // What it started may still hold its output open, so that is ended first.
            drop(lock(&task.process).take());
            for reader in readers {
                let _ = reader.join(); // The last lines often say what went wrong.
            }
            return task.end(match (task.kind, code) {
                (Kind::Install, 0) => State::Stopped,
                _ => State::Failed {
                    why: format!("It ended by itself with code {code}"),
                },
            });
        }
        if let Some(port) = task.port
            && *task.state.borrow() == State::Starting
        {
            if answers(port) {
                task.state.send_if_modified(|state| {
                    let starts = *state == State::Starting;
                    if starts {
                        *state = State::Running;
                    }
                    starts
                });
            } else if start.elapsed() > patience {
                let why = format!("It does not answer on 127.0.0.1:{port}");
                return task.end(State::Failed { why });
            }
        }
        std::thread::sleep(LOOK);
    }
}

fn answers(port: u16) -> bool {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    TcpStream::connect_timeout(&address, LOOK).is_ok()
}

/// The port the project had, or one that follows from its id, so that a page finds what it saved
/// in the browser the last time. Any other one if that is taken.
fn free_port(project: u32, last: Option<u16>) -> io::Result<u16> {
    let own = PORTS + u16::try_from(project % 5000).unwrap_or_default();
    let is_free = |port: &u16| {
        // On Windows, binding may work beside a program that listens on all addresses.
        !answers(*port) && TcpListener::bind((Ipv4Addr::LOCALHOST, *port)).is_ok()
    };
    if let Some(port) = last.into_iter().chain([own]).find(is_free) {
        return Ok(port);
    }
    let any = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    Ok(any.local_addr()?.port())
}

fn read(mut output: Box<dyn Read + Send>, task: &Task) {
    let mut chunk = vec![0; 16 * 1024];
    let mut line = Vec::new();
    while let Ok(length @ 1..) = output.read(&mut chunk) {
        for part in chunk[..length].split_inclusive(|byte| *byte == b'\n') {
            line.extend_from_slice(part);
            if line.ends_with(b"\n") {
                line.pop();
                task.add(&line);
                line.clear();
            }
            while line.len() >= LINE_BYTES {
                let rest = line.split_off(LINE_BYTES);
                task.add(&line);
                line = rest;
            }
        }
    }
    if !line.is_empty() {
        task.add(&line);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_log_keeps_the_last_lines() {
        let mut log = Log::default();
        for n in 0..LOG_LINES + 5 {
            log.add(n.to_string());
        }
        assert_eq!(log.count, 2005);
        assert_eq!((log.lines.len(), &*log.lines[0]), (LOG_LINES, "5"));
        for _ in 0..300 {
            log.add("x".repeat(LINE_BYTES));
        }
        assert_eq!(log.lines.len(), LOG_BYTES / LINE_BYTES);
        assert_eq!(log.bytes, LOG_BYTES);
    }
}
