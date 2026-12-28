//! Terminals as a client sees them. Every test runs in a process of its own, with `/bin/sh` and a
//! home folder of its own: never the person's shell, whose start-up reads and writes their files.
#![cfg(target_os = "linux")]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use aakaar_core::{Core, Event, Subscription};
use serde_json::{Value, json};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use tokio::time::timeout;

const HOME: &str = "AAKAAR_TEST_HOME";

/// Runs the test that calls it once more, alone. Returns the home folder there, and None here.
fn alone(test: &str) -> Option<PathBuf> {
    if let Some(home) = std::env::var_os(HOME) {
        return Some(home.into());
    }
    let home = tempfile::tempdir().unwrap();
    let again = Command::new(std::env::current_exe().unwrap())
        .args([test, "--exact"])
        .env(HOME, home.path())
        .env("HOME", home.path())
        .env("SHELL", "/bin/sh")
        .env_remove("ENV")
        .env_remove("HISTFILE")
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&again.stdout);
    let passed = again.status.success() && text.contains("1 passed");
    assert!(passed, "{text}{}", String::from_utf8_lossy(&again.stderr));
    None
}

/// A core with the project "shop" open.
async fn open(home: &Path) -> (Core, Value) {
    let root = home.join("shop");
    std::fs::create_dir_all(&root).unwrap();
    let core = Core::at(&home.join("data")).unwrap();
    let project = json!({ "cmd": "open_project", "path": root.display().to_string() });
    let project = core.call(project).await.unwrap()["id"].clone();
    (core, project)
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
        let stream = json!({ "stream": "terminal", "project": project, "cols": 80, "rows": 24 });
        let stream = core.open(stream, send).await.unwrap();
        Self {
            core,
            stream,
            output,
        }
    }

    async fn write(&self, text: &str) {
        let write = json!({ "cmd": "write", "id": self.stream.id, "data": [text] });
        self.core.call(write).await.unwrap();
    }

    async fn next(&mut self) -> Vec<u8> {
        let next = timeout(Duration::from_secs(5), self.output.recv()).await;
        next.expect("output in time").expect("the stream goes on")
    }

    /// Runs a command and returns what it printed.
    async fn run(&mut self, command: &str) -> String {
        // In two parts, so that the echo of this line is not taken for the end.
        self.write(&format!("{command}; echo do''ne\n")).await;
        let mut seen = String::new();
        while !seen.contains("done\r\n") {
            seen.push_str(&String::from_utf8_lossy(&self.next().await));
        }
        // A shell that is still starting echoes the line a second time.
        let from = seen.rfind("do''ne\r\n").map_or(0, |at| at + 8);
        let to = seen.rfind("done\r\n").unwrap();
        seen[from..to].to_owned()
    }

    /// Starts a job in the background and one that ignores the hang-up signal. Returns the
    /// session they are in.
    async fn start_jobs(&mut self) -> String {
        self.run("set -m; sleep 57 & (trap '' HUP; sleep 58) & :")
            .await;
        let session = self.run("echo =$$=").await;
        let session = session.split('=').nth(1).unwrap().to_owned();
        // The shell and the two jobs.
        for _ in 0..1000 {
            if processes_in(&session).len() == 3 {
                return session;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("the jobs did not start: {:?}", processes_in(&session));
    }
}

/// Every process there is now in a session.
fn processes_in(session: &str) -> Vec<String> {
    let all = std::fs::read_dir("/proc").unwrap().flatten();
    let stats = all.filter_map(|entry| std::fs::read_to_string(entry.path().join("stat")).ok());
    let in_session = |stat: &String| {
        let fields = stat.rsplit_once(')').map_or("", |(_, rest)| rest);
        fields.split_whitespace().nth(3) == Some(session)
    };
    stats.filter(in_session).collect()
}

async fn assert_ends(session: &str) {
    for _ in 0..200 {
        if processes_in(session).is_empty() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("still there: {:?}", processes_in(session));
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
    let folder = home.join("shop").canonicalize().unwrap();
    assert!(one.run("pwd").await.contains(folder.to_str().unwrap()));

    let resize = |id: u32, cols: u16| {
        core.call(json!({ "cmd": "resize_terminal", "id": id, "cols": cols, "rows": 33 }))
    };
    resize(two.stream.id, 101).await.unwrap();
    one.run("name=first").await;
    two.run("name=second").await;
    assert!(
        two.run("stty size; echo $name")
            .await
            .contains("33 101\r\nsecond")
    );
    assert!(
        one.run("stty size; echo $name")
            .await
            .contains("24 80\r\nfirst")
    );

    // Leaving the shell says so; the other goes on.
    let id = one.stream.id;
    one.write("exit\n").await;
    while !one.next().await.is_empty() {}
    assert!(two.run("echo $name").await.contains("second"));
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
    let (first, second) = (one.start_jobs().await, two.start_jobs().await);
    drop(one);
    assert_ends(&first).await;
    assert_eq!(processes_in(&second).len(), 3);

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
    let sessions = [held.start_jobs().await, dropped.start_jobs().await];
    drop(dropped); // Its processes are still being ended when the app quits.
    core.shutdown();
    // The process ends now, so nothing can be cleaned up after this.
    for session in sessions {
        assert_eq!(processes_in(&session), [""; 0]);
    }
}
