//! Tells the rest of the core, and the UI, which files of a project have changed.
//!
//! On Linux every folder needs its own watch, and that is what makes it possible to leave
//! ignored folders out: `node_modules` alone can hold more folders than the rest together.

use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use aakaar_protocol::FilesChanged;
use notify::{Config, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher as _};
use tokio::sync::{broadcast, watch};

use crate::files::TEMPORARY;
use crate::ignored::Ignored;

/// How long to collect changes before reporting them.
const COLLECT: Duration = Duration::from_millis(100);
/// With more changes than this, the report is "anything may have changed".
const MANY: usize = 1000;

enum Message {
    Event(notify::Result<notify::Event>),
    Stop,
}

/// Dropping it ends the watching.
pub struct Watcher {
    changes: broadcast::Sender<Arc<FilesChanged>>,
    live: watch::Receiver<bool>,
    inbox: Sender<Message>,
}

impl Watcher {
    /// Returns at once. The folders are watched a moment later, see [`Watcher::subscribe`].
    pub fn start(root: PathBuf, ignored: Arc<Ignored>) -> io::Result<Self> {
        let (inbox, messages) = channel();
        let events = inbox.clone();
        let wanted = EventKindMask::CREATE
            | EventKindMask::REMOVE
            | EventKindMask::MODIFY_DATA
            | EventKindMask::MODIFY_NAME;
        let watcher = RecommendedWatcher::new(
            move |event| drop(events.send(Message::Event(event))),
            Config::default()
                .with_event_kinds(wanted)
                .with_follow_symlinks(false),
        )
        .map_err(io::Error::other)?;
        let (changes, _) = broadcast::channel(64);
        let (is_live, live) = watch::channel(false);
        let work = Work {
            root,
            ignored,
            watcher,
            changes: changes.clone(),
        };
        std::thread::Builder::new()
            .name("watch".into())
            .spawn(move || work.run(&messages, &is_live))?;
        Ok(Self {
            changes,
            live,
            inbox,
        })
    }

    /// Resolves when the whole project is watched, so nothing after that is missed.
    pub async fn subscribe(&self) -> broadcast::Receiver<Arc<FilesChanged>> {
        let changes = self.changes.subscribe();
        let _ = self.live.clone().wait_for(|live| *live).await;
        changes
    }
}

impl Drop for Watcher {
    fn drop(&mut self) {
        let _ = self.inbox.send(Message::Stop);
    }
}

struct Work {
    root: PathBuf,
    ignored: Arc<Ignored>,
    watcher: RecommendedWatcher,
    changes: broadcast::Sender<Arc<FilesChanged>>,
}

impl Work {
    fn run(mut self, messages: &Receiver<Message>, is_live: &watch::Sender<bool>) {
        let problem = self.watch(&self.root.clone(), &mut |_| {});
        // A `.gitignore` written after its folder was read but before it was watched went
        // unnoticed. From here on, changes are.
        self.ignored.forget();
        is_live.send_replace(true);
        if problem.is_some() {
            self.report(BTreeSet::new(), false, problem);
        }
        while let Ok(Message::Event(first)) = messages.recv() {
            let mut events = vec![first];
            let end = Instant::now() + COLLECT;
            loop {
                match messages.recv_timeout(end.saturating_duration_since(Instant::now())) {
                    Ok(Message::Event(event)) => events.push(event),
                    Err(RecvTimeoutError::Timeout) => break,
                    Ok(Message::Stop) | Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            self.handle(events);
        }
    }

    fn handle(&mut self, events: Vec<notify::Result<notify::Event>>) {
        let mut everything = false;
        let mut problem = None;
        let mut changed = BTreeSet::new();
        for event in events {
            match event {
                Ok(event) => {
                    everything |= event.need_rescan();
                    changed.extend(event.paths);
                }
                Err(error) => problem = Some(error.to_string()),
            }
        }
        changed.retain(|path| self.matters(path));

        if changed.iter().any(|path| path.ends_with(".gitignore")) {
            self.ignored.forget();
            everything = true; // Folders may have joined or left.
        }
        if everything {
            problem = self.watch(&self.root.clone(), &mut |_| {}).or(problem);
        }
        // A new folder may already have files in it, made before the watch was.
        let folders = changed.iter().filter(|path| is_folder(path));
        let folders: Vec<PathBuf> = folders.cloned().collect();
        for folder in folders {
            if !self.ignored.covers(&folder, true) {
                let mut found = |path: &Path| {
                    changed.insert(path.to_path_buf());
                };
                problem = self.watch(&folder, &mut found).or(problem);
            }
        }
        if everything || problem.is_some() || !changed.is_empty() {
            self.report(changed, everything, problem);
        }
    }

    /// The contents of ignored folders are not reported, nor are Git's own files.
    fn matters(&self, path: &Path) -> bool {
        let Ok(inside) = path.strip_prefix(&self.root) else {
            return false;
        };
        let temporary = |name: &std::ffi::OsStr| name.to_string_lossy().starts_with(TEMPORARY);
        !inside.components().any(|part| part.as_os_str() == ".git")
            && !path.file_name().is_some_and(temporary)
            && path
                .parent()
                .is_none_or(|folder| folder == self.root || !self.ignored.covers(folder, true))
    }

    /// Watches a folder and everything below it that Git does not ignore, and names what it
    /// finds there. Returns the first problem.
    fn watch(&mut self, folder: &Path, found: &mut dyn FnMut(&Path)) -> Option<String> {
        if !cfg!(target_os = "linux") {
            if folder != self.root {
                return None; // Part of the one watch on the root.
            }
            let watched = self.watcher.watch(folder, RecursiveMode::Recursive);
            return watched.err().map(|error| error.to_string());
        }
        let mut problem = None;
        let mut add = |folder: &Path| {
            let watched = self.watcher.watch(folder, RecursiveMode::NonRecursive);
            if let Err(error) = watched
                && folder.exists()
                && problem.is_none()
            {
                problem = Some(format!("Not every folder is watched: {error}"));
            }
        };
        add(folder);
        walk(folder, &self.ignored, &mut |path, is_folder| {
            found(path);
            if is_folder {
                add(path);
            }
        });
        problem
    }

    fn report(&self, changed: BTreeSet<PathBuf>, everything: bool, problem: Option<String>) {
        let everything = everything || changed.len() > MANY;
        let paths = if everything {
            Vec::new()
        } else {
            let inside = changed
                .iter()
                .filter_map(|path| path.strip_prefix(&self.root).ok());
            inside.map(name).collect()
        };
        let _ = self.changes.send(Arc::new(FilesChanged {
            paths,
            everything,
            problem,
        }));
    }
}

/// Visits everything below a folder that Git does not ignore, with whether it is a folder.
/// Links are named but not followed.
pub fn walk(folder: &Path, ignored: &Ignored, visit: &mut dyn FnMut(&Path, bool)) {
    let mut folders = vec![folder.to_path_buf()];
    while let Some(folder) = folders.pop() {
        // A folder that cannot be read, or has just gone, has nothing to show.
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            let is_folder = entry.file_type().is_ok_and(|kind| kind.is_dir());
            let path = entry.path();
            if entry.file_name() == ".git" || ignored.names(&path, is_folder) {
                continue;
            }
            visit(&path, is_folder);
            if is_folder {
                folders.push(path);
            }
        }
    }
}

fn is_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|about| about.is_dir())
}

/// A path as the UI writes it: with `/` on every system.
pub fn name(inside: &Path) -> String {
    let parts = inside.components();
    let parts: Vec<_> = parts
        .map(|part| part.as_os_str().to_string_lossy())
        .collect();
    parts.join("/")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::time::timeout;

    struct Fixture {
        root: PathBuf,
        changes: broadcast::Receiver<Arc<FilesChanged>>,
        _watcher: Watcher,
        _dir: tempfile::TempDir,
    }

    async fn watch_project() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for folder in ["src/deep", "node_modules/react", ".git"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        fs::write(root.join(".gitignore"), "node_modules\n").unwrap();
        fs::write(root.join("src/a.ts"), "a").unwrap();
        let watcher = Watcher::start(root.clone(), Arc::new(Ignored::new(&root))).unwrap();
        let changes = watcher.subscribe().await;
        Fixture {
            root,
            changes,
            _watcher: watcher,
            _dir: dir,
        }
    }

    impl Fixture {
        /// Collects reports until every one of `paths` was named.
        async fn expect(&mut self, paths: &[&str]) -> BTreeSet<String> {
            let mut seen = BTreeSet::new();
            while !paths.iter().all(|path| seen.contains(*path)) {
                let next = timeout(Duration::from_secs(5), self.changes.recv()).await;
                let next = next.unwrap_or_else(|_| panic!("wanted {paths:?}, saw {seen:?}"));
                seen.extend(next.unwrap().paths.iter().cloned());
            }
            seen
        }

        async fn expect_nothing(&mut self) {
            let next = timeout(Duration::from_millis(400), self.changes.recv()).await;
            assert!(next.is_err(), "{next:?}");
        }
    }

    #[tokio::test]
    async fn reports_changes_and_renames() {
        let mut project = watch_project().await;
        fs::write(project.root.join("src/a.ts"), "b").unwrap();
        project.expect(&["src/a.ts"]).await;
        fs::rename(project.root.join("src/a.ts"), project.root.join("b.ts")).unwrap();
        project.expect(&["src/a.ts", "b.ts"]).await;
        fs::remove_file(project.root.join("b.ts")).unwrap();
        project.expect(&["b.ts"]).await;
    }

    #[tokio::test]
    async fn follows_new_and_moved_folders() {
        let mut project = watch_project().await;
        fs::create_dir_all(project.root.join("new/deeper")).unwrap();
        fs::write(project.root.join("new/deeper/early.ts"), "").unwrap();
        project.expect(&["new/deeper/early.ts"]).await;
        fs::write(project.root.join("new/deeper/late.ts"), "").unwrap();
        project.expect(&["new/deeper/late.ts"]).await;

        fs::rename(project.root.join("new"), project.root.join("moved")).unwrap();
        project.expect(&["new", "moved"]).await;
        fs::write(project.root.join("moved/deeper/after.ts"), "").unwrap();
        let seen = project.expect(&["moved/deeper/after.ts"]).await;
        assert!(
            !seen.iter().any(|path| path.starts_with("new/")),
            "{seen:?}"
        );
    }

    #[tokio::test]
    async fn leaves_out_ignored_folders_until_they_are_not_ignored() {
        let mut project = watch_project().await;
        fs::write(project.root.join("node_modules/react/index.js"), "").unwrap();
        fs::write(project.root.join(".git/HEAD"), "").unwrap();
        fs::write(project.root.join(format!("{TEMPORARY}123")), "").unwrap();
        project.expect_nothing().await;

        fs::write(project.root.join(".gitignore"), "").unwrap();
        let next = timeout(Duration::from_secs(5), project.changes.recv()).await;
        assert!(next.unwrap().unwrap().everything);
        fs::write(project.root.join("node_modules/react/index.js"), "x").unwrap();
        project.expect(&["node_modules/react/index.js"]).await;
    }
}
