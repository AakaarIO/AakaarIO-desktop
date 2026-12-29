//! Terminals on Windows as a client sees them. The shell is a copy of `cmd` that is called
//! `pwsh.exe`: never the person's PowerShell, which runs their profile and keeps a history.
#![cfg(windows)]

mod common;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::time::Duration;

use aakaar_core::{Core, Event, Subscription};
use common::open;
use serde_json::{Value, json};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use tokio::time::timeout;

fn system(program: &str) -> PathBuf {
    let windows = PathBuf::from(std::env::var_os("SystemRoot").unwrap());
    windows.join("System32").join(program)
}

fn alone(test: &str) -> Option<PathBuf> {
    common::alone(test, |process, home| {
        let programs = home.join("programs");
        std::fs::create_dir(&programs).unwrap();
        std::fs::copy(system("cmd.exe"), programs.join("pwsh.exe")).unwrap();
        process.env("PATH", programs).env("PROMPT", "$G");
    })
}

struct Terminal<'a> {
    core: &'a Core,
    stream: Subscription,
    output: UnboundedReceiver<Vec<u8>>,
}

impl<'a> Terminal<'a> {
    async fn new(core: &'a Core, project: &Value) -> Self {
        let (tx, output) = unbounded_channel();
        let send = move |event| {
            if let Event::Bytes(bytes) = event {
                let _ = tx.send(bytes);
            }
        };
        let stream = json!({ "stream": "terminal", "project": project, "cols": 200, "rows": 24 });
        let stream = core.open(stream, send).await.unwrap();
        let terminal = Self {
            core,
            stream,
            output,
        };
        // Windows asks where the cursor is and waits for the answer, which xterm.js gives.
        terminal.write("\x1b[1;1R").await;
        terminal
    }

    async fn write(&self, text: &str) {
        let write = json!({ "cmd": "write", "id": self.stream.id, "data": [text] });
        self.core.call(write).await.unwrap();
    }

    async fn next(&mut self) -> Vec<u8> {
        let next = timeout(Duration::from_secs(10), self.output.recv()).await;
        next.expect("output in time").expect("the stream goes on")
    }

    /// Runs a command and returns everything the terminal showed until it was done.
    async fn run(&mut self, command: &str) -> String {
        // With a `^`, so that the echo of this line is not taken for the end, and with a number,
        // because Windows shows older lines again after a change of size.
        static RUNS: AtomicUsize = AtomicUsize::new(100);
        let run = RUNS.fetch_add(1, Relaxed);
        self.write(&format!("{command}& echo do^ne{run}\r")).await;
        let mut seen = String::new();
        while !seen.contains(&format!("done{run}")) {
            seen.push_str(&String::from_utf8_lossy(&self.next().await));
        }
        seen
    }

    /// Starts a job that shares the console and one that has none. Returns their name.
    async fn start_jobs(&mut self, home: &Path, name: &str) -> String {
        // A name of its own, to find them again in the list of all processes.
        let name = format!("{name}-{}.exe", std::process::id());
        let job = home.join(&name);
        std::fs::copy(system("ping.exe"), &job).unwrap();
        let job = job.display();
        self.run(&format!("start /b {job} -n 60 127.0.0.1 >nul"))
            .await;
        self.run(&format!("start /min {job} -n 60 127.0.0.1")).await;
        for _ in 0..50 {
            if running(&name) == 2 {
                return name;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("{} of 2 jobs started", running(&name));
    }
}

fn running(name: &str) -> usize {
    let list = std::process::Command::new(system("tasklist.exe"))
        .args(["/NH", "/FO", "CSV", "/FI", &format!("IMAGENAME eq {name}")])
        .output();
    String::from_utf8_lossy(&list.unwrap().stdout)
        .matches(name)
        .count()
}

async fn assert_ends(name: &str) {
    for _ in 0..50 {
        if running(name) == 0 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("{} of {name} still there", running(name));
}

#[tokio::test]
async fn two_terminals_at_once() {
    let Some(home) = alone("two_terminals_at_once") else {
        return;
    };
    let (core, project) = open(&home).await;
    let mut one = Terminal::new(&core, &project).await;
    let mut two = Terminal::new(&core, &project).await;
    assert_ne!(one.stream.id, two.stream.id);
    let folder = dunce::canonicalize(home.join("shop")).unwrap();
    let shown = one.run("cd").await;
    assert!(shown.contains(folder.to_str().unwrap()), "{shown:?}");
    assert!(!shown.contains(r"\\?\"), "{shown:?}");

    one.run("set name=first").await;
    two.run("set name=second").await;
    let resize = |id: u32, cols: u16| {
        core.call(json!({ "cmd": "resize_terminal", "id": id, "cols": cols, "rows": 33 }))
    };
    resize(two.stream.id, 101).await.unwrap();
    assert!(two.run("echo =%name%=").await.contains("=second="));
    assert!(one.run("echo =%name%=").await.contains("=first="));

    // Leaving the shell says so; the other goes on.
    let id = one.stream.id;
    one.write("exit\r").await;
    while !one.next().await.is_empty() {}
    assert!(two.run("echo =%name%=").await.contains("=second="));
    drop(one);
    let error = resize(id, 80).await.unwrap_err();
    assert_eq!(error.code, aakaar_protocol::ErrorCode::StreamGone);
}

#[tokio::test]
async fn closing_a_terminal_ends_all_that_it_started() {
    let Some(home) = alone("closing_a_terminal_ends_all_that_it_started") else {
        return;
    };
    let (core, project) = open(&home).await;
    let mut one = Terminal::new(&core, &project).await;
    let mut two = Terminal::new(&core, &project).await;
    let first = one.start_jobs(&home, "first").await;
    let second = two.start_jobs(&home, "second").await;
    drop(one);
    assert_ends(&first).await;
    assert_eq!(running(&second), 2);

    // The client still holds the stream, and still the shell ends with its project.
    let close = json!({ "cmd": "close_project", "project": project });
    core.call(close).await.unwrap();
    assert_ends(&second).await;
    while !two.next().await.is_empty() {}
}

#[tokio::test]
async fn nothing_is_left_when_the_app_quits() {
    let Some(home) = alone("nothing_is_left_when_the_app_quits") else {
        return;
    };
    let (core, project) = open(&home).await;
    let mut held = Terminal::new(&core, &project).await;
    let mut dropped = Terminal::new(&core, &project).await;
    let first = held.start_jobs(&home, "held").await;
    let second = dropped.start_jobs(&home, "dropped").await;
    drop(dropped);
    core.shutdown();
    assert_ends(&first).await;
    assert_ends(&second).await;
}
