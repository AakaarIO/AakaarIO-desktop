//! Tasks as the core runs them. The dev server in these tests is this program itself.

use std::io::Write;
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::process::Command as Process;
use std::sync::Arc;
use std::time::{Duration, Instant};

use aakaar_core::Core;
use aakaar_core::tasks::{Command, Kind, State, Task};
use serde_json::{Value, json};

const MODE: &str = "AAKAAR_TEST_SERVER";
const CHILD: &str = "AAKAAR_TEST_CHILD_PORT";

/// Not a test: what the tasks run. As a test, without the variable, it does nothing.
#[test]
fn server() {
    let Ok(mode) = std::env::var(MODE) else {
        return;
    };
    let listen = |port: &str| TcpListener::bind((Ipv4Addr::LOCALHOST, port.parse().unwrap()));
    let serve = |listener: TcpListener| {
        for client in listener.incoming() {
            drop(client);
        }
    };
    let port = std::env::var("PORT").unwrap_or_default();
    match &*mode {
        "serve" => serve(listen(&port).unwrap()),
        "slow" => {
            std::thread::sleep(Duration::from_millis(600));
            serve(listen(&port).unwrap());
        }
        "deaf" => std::thread::sleep(Duration::from_secs(60)),
        "crash" => {
            println!("getting ready");
            eprintln!("cannot read the settings");
            std::process::exit(3);
        }
        "crash later" => {
            let listener = listen(&port).unwrap();
            std::thread::sleep(Duration::from_millis(800));
            drop(listener);
            std::process::exit(4);
        }
        "install" => println!("installed"),
        "noise" => {
            let mut out = std::io::stdout().lock();
            for n in 0..20_000 {
                writeln!(out, "line {n}").unwrap();
            }
        }
        // Starts a child that would stay, and ends or serves itself.
        "parent" | "parent that ends" => {
            let child = Process::new(std::env::current_exe().unwrap())
                .args(["--exact", "server"])
                .env(MODE, "serve")
                .env("PORT", std::env::var(CHILD).unwrap())
                .spawn();
            drop(child.unwrap());
            if mode == "parent" {
                serve(listen(&port).unwrap());
            }
            std::thread::sleep(Duration::from_millis(700));
            std::process::exit(5);
        }
        _ => panic!("{mode}"),
    }
}

struct Shop {
    core: Core,
    project: u32,
    folder: tempfile::TempDir,
}

impl Shop {
    async fn open() -> Self {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().join("shop");
        std::fs::create_dir(&root).unwrap();
        let core = Core::at(&folder.path().join("data")).unwrap();
        // Tests run at the same time, and the port follows from the number of the project. So
        // each has a number of its own.
        let mut project = 0;
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
        let wanted = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        while project < wanted {
            let root = root.join(project.to_string());
            std::fs::create_dir(&root).unwrap();
            let open = json!({ "cmd": "open_project", "path": root.display().to_string() });
            let opened: Value = core.call(open).await.unwrap();
            project = u32::try_from(opened["id"].as_u64().unwrap()).unwrap();
        }
        Self {
            core,
            project,
            folder,
        }
    }

    fn command(&self, mode: &str) -> Command {
        Command {
            program: std::env::current_exe().unwrap(),
            args: ["--exact", "server", "--nocapture"].map(Into::into).into(),
            env: vec![(MODE.into(), mode.into())],
            folder: self.folder.path().join("shop"),
            patience: Duration::from_secs(20),
        }
    }

    fn start(&self, mode: &str) -> Arc<Task> {
        let command = self.command(mode);
        let task = self
            .core
            .tasks()
            .start(self.project, Kind::DevServer, &command);
        task.unwrap()
    }
}

async fn until(task: &Task, wanted: impl Fn(&State) -> bool) -> State {
    let mut state = task.state();
    let wait = tokio::time::timeout(Duration::from_secs(20), state.wait_for(|now| wanted(now)));
    let reached = wait.await.map(|state| state.unwrap().clone());
    reached.unwrap_or_else(|_| panic!("still {:?}\n{:?}", task.state().borrow(), task.log(0)))
}

async fn running(task: &Task) {
    until(task, |state| *state == State::Running).await;
}

fn answers(port: u16) -> bool {
    TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_ok()
}

async fn gone(port: u16) {
    let start = Instant::now();
    while answers(port) {
        assert!(start.elapsed() < Duration::from_secs(5), "{port} answers");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

fn free() -> u16 {
    let any = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    any.local_addr().unwrap().port()
}

#[tokio::test]
async fn starts_once_stops_and_starts_again_on_the_same_port() {
    let shop = Shop::open().await;
    let task = shop.start("slow");
    assert_eq!(*task.state().borrow(), State::Starting);
    assert!(Arc::ptr_eq(&task, &shop.start("slow")), "one task");
    running(&task).await;
    let port = task.port.unwrap();
    assert!(answers(port));

    let command = shop.command("serve");
    let again = shop
        .core
        .tasks()
        .restart(shop.project, Kind::DevServer, &command);
    let again = again.unwrap();
    assert_eq!(*task.state().borrow(), State::Stopped);
    running(&again).await;
    assert_eq!(again.port, Some(port));

    shop.core.tasks().stop(shop.project, Kind::DevServer);
    assert_eq!(*again.state().borrow(), State::Stopped);
    gone(port).await;
}

#[tokio::test]
async fn takes_another_port_if_the_usual_one_is_taken() {
    let shop = Shop::open().await;
    let task = shop.start("serve");
    running(&task).await;
    let usual = task.port.unwrap();
    shop.core.tasks().stop(shop.project, Kind::DevServer);
    gone(usual).await;
    let _other = TcpListener::bind((Ipv4Addr::LOCALHOST, usual)).unwrap();
    let task = shop.start("serve");
    running(&task).await;
    assert_ne!(task.port, Some(usual));
}

#[tokio::test]
async fn says_why_a_task_failed() {
    let shop = Shop::open().await;
    let over = |state: &State| matches!(state, State::Failed { .. });
    let failed = |why: &str| State::Failed { why: why.into() };

    let task = shop.start("crash");
    assert_eq!(
        until(&task, over).await,
        failed("It ended by itself with code 3")
    );
    let (_, lines) = task.log(0);
    assert!(
        lines.iter().any(|line| line.ends_with("getting ready")),
        "{lines:?}"
    );
    assert!(
        lines.contains(&"cannot read the settings".into()),
        "{lines:?}"
    );

    let task = shop.start("crash later");
    running(&task).await;
    assert_eq!(
        until(&task, over).await,
        failed("It ended by itself with code 4")
    );

    let mut command = shop.command("deaf");
    command.patience = Duration::from_millis(500);
    let task = shop
        .core
        .tasks()
        .start(shop.project, Kind::DevServer, &command);
    let task = task.unwrap();
    let why = format!("It does not answer on 127.0.0.1:{}", task.port.unwrap());
    assert_eq!(until(&task, over).await, failed(&why));
}

#[tokio::test]
async fn an_install_is_done_when_it_ends_well() {
    let shop = Shop::open().await;
    for (mode, good) in [("install", true), ("crash", false)] {
        let command = shop.command(mode);
        let task = shop
            .core
            .tasks()
            .start(shop.project, Kind::Install, &command);
        let task = task.unwrap();
        assert_eq!(task.port, None);
        let end = until(&task, |state| *state != State::Running).await;
        assert_eq!(end == State::Stopped, good, "{end:?}");
    }
}

#[tokio::test]
async fn ends_what_a_task_started() {
    let shop = Shop::open().await;
    for mode in ["parent", "parent that ends"] {
        let port = free();
        let mut command = shop.command(mode);
        command.env.push((CHILD.into(), port.to_string()));
        let task = shop
            .core
            .tasks()
            .start(shop.project, Kind::DevServer, &command);
        let task = task.unwrap();
        let start = Instant::now();
        while !answers(port) {
            assert!(
                start.elapsed() < Duration::from_secs(10),
                "{:?}",
                task.log(0)
            );
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        if mode == "parent" {
            running(&task).await;
            shop.core.tasks().stop(shop.project, Kind::DevServer);
        } else {
            until(&task, |state| matches!(state, State::Failed { .. })).await;
        }
        gone(port).await;
    }
}

#[tokio::test]
async fn closing_the_project_or_the_app_ends_its_tasks() {
    let shop = Shop::open().await;
    let task = shop.start("serve");
    running(&task).await;
    let close = json!({ "cmd": "close_project", "project": shop.project });
    shop.core.call(close).await.unwrap();
    assert_eq!(*task.state().borrow(), State::Stopped);
    gone(task.port.unwrap()).await;

    let task = shop.start("serve");
    running(&task).await;
    shop.core.shutdown();
    assert!(!answers(task.port.unwrap()), "gone when `shutdown` returns");
}

#[tokio::test]
async fn keeps_the_last_lines_of_much_output() {
    let shop = Shop::open().await;
    let task = shop.start("noise");
    until(&task, |state| matches!(state, State::Failed { .. })).await;
    let (count, lines) = task.log(0);
    assert!(count >= 20_000, "{count}");
    assert_eq!(lines.len(), 2000);
    assert!(lines.contains(&"line 19999".into()), "{:?}", lines.last());
    let (next, last) = task.log(count - 1);
    assert_eq!((next, last.len()), (count, 1));
    assert!(task.log(next).1.is_empty());
}
