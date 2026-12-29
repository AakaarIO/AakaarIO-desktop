//! Tells the rest of the core, and the UI, which files of a project have changed.
//!
//! On Linux every folder needs its own watch, and that is what makes it possible to leave
//! ignored folders out: `node_modules` alone can hold more folders than the rest together.

use std::collections::BTreeSet;
use std::fs::{self, FileType};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use aakaar_protocol::FilesChanged;
use notify::{Config, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher as _};
use tokio::sync::{broadcast, watch};

use crate::files::TEMPORARY;
use crate::finder::FileList;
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
    files: Arc<FileList>,
}

impl Watcher {
    /// Returns at once. The folders are watched a moment later, see [`Watcher::subscribe`].
    pub fn start(root: PathBuf, ignored: Arc<Ignored>) -> io::Result<Self> {
        let (inbox, messages) = channel();
        let events = inbox.clone();
        let watcher = system_watcher(move |event| drop(events.send(Message::Event(event))))?;
        let (changes, _) = broadcast::channel(64);
        let (is_live, live) = watch::channel(false);
        let files = Arc::new(FileList::default());
        let work = Work {
            root,
            ignored,
            files: files.clone(),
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
            files,
        })
    }

    /// Resolves when the whole project is watched, so nothing after that is missed.
    pub async fn subscribe(&self) -> broadcast::Receiver<Arc<FilesChanged>> {
        let changes = self.changes.subscribe();
        self.live().await;
        changes
    }

    /// Every file that Git does not ignore. The first call waits until they are known.
    pub async fn files(&self) -> Arc<Vec<String>> {
        self.live().await;
        self.files.now()
    }

    async fn live(&self) {
        let _ = self.live.clone().wait_for(|live| *live).await;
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
    files: Arc<FileList>,
    watcher: RecommendedWatcher,
    changes: broadcast::Sender<Arc<FilesChanged>>,
}

impl Work {
    fn run(mut self, messages: &Receiver<Message>, is_live: &watch::Sender<bool>) {
        let problem = self.watch_all();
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
                Ok(event) if only_says_that_a_folder_has_new_contents(&event) => {}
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
            problem = self.watch_all().or(problem);
        }
        // A new folder may already have files in it, made before the watch was.
        let folders = changed.iter().filter(|path| is_folder(path));
        let folders: Vec<PathBuf> = folders.cloned().collect();
        for folder in folders {
            if !self.ignored.covers(&folder, true) {
                let mut found = |path: &Path, _: FileType| {
                    changed.insert(path.to_path_buf());
                };
                problem = self.watch(&folder, &mut found).or(problem);
            }
        }
        if !everything {
            self.list(&changed);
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

    /// Watches the project and lists its files.
    fn watch_all(&mut self) -> Option<String> {
        let root = self.root.clone();
        let mut files = Vec::new();
        let problem = self.watch(&root, &mut |path, kind| {
            if kind.is_file()
                && let Ok(inside) = path.strip_prefix(&root)
            {
                files.push(name(inside));
            }
        });
        self.files.replace(files);
        problem
    }

    /// Brings the list of files up to date with what is on disk at these paths.
    fn list(&self, changed: &BTreeSet<PathBuf>) {
        let (mut new, mut gone) = (Vec::new(), Vec::new());
        for path in changed {
            let Ok(inside) = path.strip_prefix(&self.root) else {
                continue;
            };
            let kind = fs::symlink_metadata(path).map(|about| about.file_type());
            match kind {
                Ok(kind) if kind.is_dir() => {}
                Ok(kind) if kind.is_file() && !self.ignored.covers(path, false) => {
                    new.push(name(inside));
                }
                _ => gone.push(name(inside)),
            }
        }
        self.files.update(new, &gone);
    }

    /// Watches a folder and everything below it that Git does not ignore, and names what it
    /// finds there. Returns the first problem.
    fn watch(&mut self, folder: &Path, found: Visit) -> Option<String> {
        let one_by_one = cfg!(target_os = "linux");
        let mut problem = None;
        let mut add = |folder: &Path| {
            let mode = match one_by_one {
                true => RecursiveMode::NonRecursive,
                false => RecursiveMode::Recursive,
            };
            let watched = self.watcher.watch(folder, mode);
            if let Err(error) = watched
                && folder.exists()
                && problem.is_none()
            {
                problem = Some(format!("Not every folder is watched: {error}"));
            }
        };
        if one_by_one || folder == self.root {
            add(folder);
        }
        walk(folder, &self.ignored, &mut |path, kind| {
            found(path, kind);
            if one_by_one && kind.is_dir() {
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

/// Calls `on_event` for changes in the folders that it is then told to watch.
pub fn system_watcher(
    on_event: impl FnMut(notify::Result<notify::Event>) + Send + 'static,
) -> io::Result<RecommendedWatcher> {
    let wanted = EventKindMask::CREATE
        | EventKindMask::REMOVE
        | EventKindMask::MODIFY_DATA
        | EventKindMask::MODIFY_NAME;
    let config = Config::default()
        .with_event_kinds(wanted)
        .with_follow_symlinks(false);
    RecommendedWatcher::new(on_event, config).map_err(io::Error::other)
}

/// Windows reports a folder as modified for every change in it, also in an ignored one. What
/// changed there has an event of its own, and so has a folder that is new, renamed or gone.
fn only_says_that_a_folder_has_new_contents(event: &notify::Event) -> bool {
    use notify::event::{EventKind, ModifyKind};
    cfg!(windows)
        && event.kind == EventKind::Modify(ModifyKind::Any)
        && !event.need_rescan()
        && event.paths.iter().all(|path| is_folder(path))
}

type Visit<'a> = &'a mut dyn FnMut(&Path, FileType);

/// Visits everything below a folder that Git does not ignore. Links are named but not followed.
fn walk(folder: &Path, ignored: &Ignored, visit: Visit) {
    let mut folders = vec![folder.to_path_buf()];
    while let Some(folder) = folders.pop() {
        // A folder that cannot be read, or has just gone, has nothing to show.
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if entry.file_name() == ".git" || ignored.names(&path, kind.is_dir()) {
                continue;
            }
            visit(&path, kind);
            if kind.is_dir() {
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
        watcher: Watcher,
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
            watcher,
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

        async fn expect_everything(&mut self) {
            let next = timeout(Duration::from_secs(5), self.changes.recv()).await;
            assert!(next.unwrap().unwrap().everything);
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
        let files = project.watcher.files().await;
        let expected = [
            ".gitignore",
            "new/deeper/early.ts",
            "new/deeper/late.ts",
            "src/a.ts",
        ];
        assert_eq!(*files, expected);

        fs::rename(project.root.join("new"), project.root.join("moved")).unwrap();
        project.expect(&["new", "moved"]).await;
        fs::write(project.root.join("moved/deeper/after.ts"), "").unwrap();
        let seen = project.expect(&["moved/deeper/after.ts"]).await;
        assert!(
            !seen.iter().any(|path| path.starts_with("new/")),
            "{seen:?}"
        );
        fs::write(project.root.join("src/.gitignore"), "a.ts\n").unwrap();
        project.expect_everything().await;
        fs::remove_file(project.root.join("moved/deeper/late.ts")).unwrap();
        project.expect(&["moved/deeper/late.ts"]).await;
        let expected = [
            ".gitignore",
            "moved/deeper/after.ts",
            "moved/deeper/early.ts",
            "src/.gitignore",
        ];
        assert_eq!(*project.watcher.files().await, expected);
    }

    #[tokio::test]
    async fn leaves_out_ignored_folders_until_they_are_not_ignored() {
        let mut project = watch_project().await;
        fs::write(project.root.join("node_modules/react/index.js"), "").unwrap();
        fs::write(project.root.join(".git/HEAD"), "").unwrap();
        fs::write(project.root.join(format!("{TEMPORARY}123")), "").unwrap();
        project.expect_nothing().await;

        fs::write(project.root.join(".gitignore"), "").unwrap();
        project.expect_everything().await;
        fs::write(project.root.join("node_modules/react/index.js"), "x").unwrap();
        project.expect(&["node_modules/react/index.js"]).await;
    }
}
