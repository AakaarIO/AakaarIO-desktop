//! Runs the project a person has open: finds out how, and tells the UI how it goes. Nothing in a
//! project starts by itself; the person asks for it every time.

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};
use std::time::Duration;

use aakaar_protocol::{RunLog, RunState};
use serde_json::Value;

use crate::Error;
use crate::files::{Project, plain};
use crate::tasks::{Command, Kind, State, Task, Tasks};

/// The first start of a large project compiles a lot.
const PATIENCE: Duration = Duration::from_secs(120);
/// The shortest time between two messages with output, and the most lines in one. The UI is sent
/// the last lines; from a program that writes faster than this, some are left out.
const REST: Duration = Duration::from_millis(100);
const LINES: usize = 500;

/// How to start the dev server of the project in this folder.
pub fn command(root: &Path) -> Result<Command, Error> {
    let refused = |why: &str| Err(Error::CannotRun(why.into()));
    let about = fs::read(root.join("package.json")).unwrap_or_default();
    let about: Value = serde_json::from_slice(&about).unwrap_or_default();
    let uses = |name: &str| {
        let lists = ["dependencies", "devDependencies"];
        lists.iter().any(|list| about[list][name].is_string())
    };
    // The tool is started itself, not through a script of the project, so that its port and
    // address are sure. Next.js first: such a project can have Vite for its tests.
    let (script, args): (_, &[&str]) = if uses("next") {
        let args = &["dev", "--port", "{port}", "--hostname", "127.0.0.1"];
        ("node_modules/next/dist/bin/next", args)
    } else if uses("vite") {
        let args = &["--port", "{port}", "--strictPort", "--host", "127.0.0.1"];
        ("node_modules/vite/bin/vite.js", args)
    } else {
        return refused(
            "This project cannot be run from here yet. That works for Vite and Next.js; for \
             anything else, use the terminal",
        );
    };
    let script = root.join(script);
    if !script.is_file() {
        return refused(
            "The packages of this project are not installed. Run “npm install” in the terminal, \
             then try again",
        );
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    let Some(program) = node(&path, root) else {
        return refused(
            "Node.js is not on this computer. Install it from nodejs.org, then try again",
        );
    };
    let script = plain(&script).to_string_lossy().into_owned();
    let args = args.iter().map(|arg| (*arg).to_owned());
    let env = [
        ("NO_COLOR", "1"),
        ("BROWSER", "none"),
        ("NEXT_TELEMETRY_DISABLED", "1"),
    ];
    Ok(Command {
        program,
        args: std::iter::once(script).chain(args).collect(),
        env: env.map(|(name, value)| (name.into(), value.into())).into(),
        folder: root.into(),
        patience: PATIENCE,
    })
}

/// The first Node in `PATH`, but never one that lies in the project.
fn node(path: &OsStr, root: &Path) -> Option<PathBuf> {
    let name = Path::new("node").with_extension(std::env::consts::EXE_EXTENSION);
    let folders = std::env::split_paths(path).filter(|folder| folder.is_absolute());
    let programs = folders.map(|folder| folder.join(&name));
    let mut found = programs.filter(|program| {
        let real = program.canonicalize();
        program.is_file() && real.is_ok_and(|real| !real.starts_with(root))
    });
    found.next()
}

fn state_of(task: Option<&Task>) -> RunState {
    let Some(task) = task else {
        return RunState::Idle;
    };
    let address = format!("http://127.0.0.1:{}", task.port.unwrap_or_default());
    match task.state().borrow().clone() {
        State::Starting => RunState::Starting,
        State::Running => RunState::Running { address },
        State::Stopped => RunState::Stopped,
        State::Failed { why } => RunState::Failed { message: why },
    }
}

/// Sends how the project runs, now and after every change, until the project is closed.
pub async fn follow_state(
    tasks: Arc<Tasks>,
    (id, project): (u32, Weak<Project>),
    send: impl Fn(&RunState),
) {
    let mut started = tasks.started();
    let mut last = None;
    while project.strong_count() > 0 {
        started.mark_unchanged();
        let task = tasks.get(id, Kind::DevServer);
        let changes = task.as_ref().map(|task| task.state());
        let state = state_of(task.as_deref());
        if last.as_ref() != Some(&state) {
            send(&state);
            last = Some(state);
        }
        let changed = async {
            match changes {
                Some(mut changes) => drop(changes.changed().await),
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            _ = started.changed() => {}
            () = changed => {}
        }
    }
}

/// Sends the output that is kept, and then what is added to it, until the project is closed.
pub async fn follow_log(
    tasks: Arc<Tasks>,
    (id, project): (u32, Weak<Project>),
    send: impl Fn(&RunLog),
) {
    let mut started = tasks.started();
    let mut last: Option<Arc<Task>> = None;
    let mut next = 0;
    while project.strong_count() > 0 {
        started.mark_unchanged();
        let Some(task) = tasks.get(id, Kind::DevServer) else {
            let _ = started.changed().await;
            continue;
        };
        let restarted = !last.as_ref().is_some_and(|last| Arc::ptr_eq(last, &task));
        if restarted {
            next = 0;
        }
        let mut added = task.lines();
        added.mark_unchanged();
        let (count, mut lines) = task.log(next);
        next = count;
        lines.drain(..lines.len().saturating_sub(LINES));
        if restarted || !lines.is_empty() {
            send(&RunLog { restarted, lines });
        }
        last = Some(task);
        tokio::time::sleep(REST).await;
        tokio::select! {
            _ = started.changed() => {}
            _ = added.changed() => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_out_how_to_run_a_project() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let why = || match command(root) {
            Err(Error::CannotRun(why)) => why,
            other => panic!("{other:?}"),
        };
        assert!(why().contains("cannot be run"));
        for text in ["not JSON", "[]", r#"{ "scripts": { "dev": "vite" } }"#] {
            fs::write(root.join("package.json"), text).unwrap();
            assert!(why().contains("cannot be run"), "{text}");
        }
        let both = r#"{ "dependencies": { "next": "1" }, "devDependencies": { "vite": "1" } }"#;
        fs::write(root.join("package.json"), both).unwrap();
        assert!(why().contains("not installed"));
        let bin = root.join("node_modules/next/dist/bin");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("next"), "").unwrap();
        // This computer has Node or not.
        match command(root) {
            Ok(command) => assert_eq!(command.args[1..3], ["dev", "--port"]),
            Err(error) => assert!(error.to_string().contains("nodejs.org"), "{error}"),
        }
    }

    #[test]
    fn never_takes_node_from_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let name = Path::new("node").with_extension(std::env::consts::EXE_EXTENSION);
        for folder in ["shop/bin", "tools"] {
            fs::create_dir_all(base.join(folder)).unwrap();
            fs::write(base.join(folder).join(&name), "").unwrap();
        }
        let root = base.join("shop");
        let find = |folders: &[PathBuf]| node(&std::env::join_paths(folders).unwrap(), &root);
        let (inside, outside) = (plain(&root.join("bin")).into(), plain(&base).join("tools"));
        assert_eq!(find(&[inside, "relative".into()]), None);
        assert_eq!(
            find(&[root.join("bin"), outside.clone()]),
            Some(outside.join(&name))
        );
    }
}
