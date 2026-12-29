//! Git, through the libgit2 that is built in: the person need not have Git installed.

use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Weak, mpsc};
use std::time::{Duration, Instant};

use aakaar_protocol::{FilesChanged, GitAuthor, GitChange, GitChangeKind, GitChanges, GitState};
use git2::build::CheckoutBuilder;
use git2::{
    AttrCheckFlags, AttrValue, Commit, Config, Index, IndexEntry, IndexEntryExtendedFlag,
    IndexTime, Repository, RepositoryInitOptions, RepositoryOpenFlags, RepositoryState, Signature,
    Status, StatusOptions, Tree,
};
use notify::{RecommendedWatcher, RecursiveMode, Watcher as _};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{broadcast, oneshot, watch};

use crate::files::{self, MAX_TEXT, Project, TEMPORARY};
use crate::watch::system_watcher;
use crate::{Error, lock};

/// A list of changes names this many files at most.
const LISTED: usize = 5000;
/// The shortest time between two looks at the repository.
const REST: Duration = Duration::from_millis(50);

/// What everything that works on a project's repository shares.
pub struct Shared {
    /// Held while Git's index is written.
    writing: Mutex<()>,
    /// Told when something in the repository, not in the project's files, may have changed.
    changed: watch::Sender<()>,
}

impl Default for Shared {
    fn default() -> Self {
        Self {
            writing: Mutex::default(),
            changed: watch::Sender::new(()),
        }
    }
}

impl From<git2::Error> for Error {
    fn from(error: git2::Error) -> Self {
        Self::Git(error.message().into())
    }
}

fn refused<T>(why: impl Into<String>) -> Result<T, Error> {
    Err(Error::Git(why.into()))
}

/// Sends how the project stands in Git, now and whenever that changes. Ends with the project.
pub async fn follow(
    project: Weak<Project>,
    mut files: broadcast::Receiver<Arc<FilesChanged>>,
    send: impl Fn(&GitState),
) {
    let Some((root, changed)) = project
        .upgrade()
        .map(|project| (project.root.clone(), project.git.changed.clone()))
    else {
        return;
    };
    let mut repository = changed.subscribe();
    let (ask, asked) = mpsc::channel::<(Arc<Project>, bool, oneshot::Sender<GitState>)>();
    // All looks are on one thread. Every thread has a heap of its own and keeps what a look needed,
    // about 30 MB with 50,000 files, so looks on several threads would keep that several times.
    let looks = std::thread::Builder::new().name("git".into());
    let started = looks.spawn(move || {
        // Without it, only what other programs do to the repository goes unnoticed.
        let mut watcher = watch_repository(root, changed).ok();
        for (project, first, answer) in asked {
            let state = project.git_state(watcher.as_mut(), first);
            drop(project);
            let _ = answer.send(state);
        }
    });
    if started.is_err() {
        return;
    }
    let mut last = None;
    loop {
        let Some(project) = project.upgrade() else {
            return;
        };
        repository.mark_unchanged();
        while files.try_recv().is_ok() {}
        let start = Instant::now();
        let (answer, state) = oneshot::channel();
        let _ = ask.send((project, last.is_none(), answer));
        let Ok(state) = state.await else {
            return;
        };
        if last.as_ref() != Some(&state) {
            send(&state);
            last = Some(state);
        }
        // While a build writes files without pause, this takes half of one processor at most.
        tokio::time::sleep(REST.max(start.elapsed())).await;
        tokio::select! {
            change = files.recv() => if matches!(change, Err(RecvError::Closed)) { return },
            _ = repository.changed() => {}
        }
    }
}

/// Notices what other programs do to the repository, and when one appears. The project's own
/// watcher leaves Git's files out.
fn watch_repository(root: PathBuf, changed: watch::Sender<()>) -> io::Result<RecommendedWatcher> {
    let top = root.clone();
    // Of the project's folder, only the repository matters. In the repository, a lock comes and
    // goes with every change, and also when nothing changes.
    let matters = move |path: &PathBuf| match path.parent() == Some(&top) {
        true => path.ends_with(".git"),
        false => path.extension() != Some(OsStr::new("lock")),
    };
    let mut watcher = system_watcher(move |event| {
        if event.is_ok_and(|event| event.need_rescan() || event.paths.iter().any(&matters)) {
            changed.send_replace(());
        }
    })?;
    let watched = watcher.watch(&root, RecursiveMode::NonRecursive);
    watched.map(|()| watcher).map_err(io::Error::other)
}

/// The repository whose top folder is the project's folder, or how it is without one.
fn find(root: &Path) -> Result<Repository, GitState> {
    let anywhere: [&OsStr; 0] = [];
    let found = Repository::open_ext(root, RepositoryOpenFlags::empty(), anywhere);
    let repository = found.map_err(|error| match error.code() {
        git2::ErrorCode::NotFound => GitState::None,
        _ => GitState::Failed {
            message: error.message().into(),
        },
    })?;
    match repository.workdir().and_then(|top| top.canonicalize().ok()) {
        Some(top) if top == root => Ok(repository),
        Some(top) => Err(GitState::Within {
            folder: crate::files::plain(&top).display().to_string(),
        }),
        None => Err(GitState::None),
    }
}

fn last_commit(repository: &Repository) -> Result<Option<Commit<'_>>, git2::Error> {
    use git2::ErrorCode::{NotFound, UnbornBranch};
    match repository.head() {
        Ok(head) => head.peel_to_commit().map(Some),
        Err(error) if matches!(error.code(), NotFound | UnbornBranch) => Ok(None),
        Err(error) => Err(error),
    }
}

/// What is staged, and what is not.
#[derive(Default)]
struct Changes {
    staged: Vec<GitChange>,
    changed: Vec<GitChange>,
}

/// With `refresh`, Git's index is brought up to date with files that were touched but are the
/// same. That makes the next time faster, but another Git that runs right then would fail.
fn changes(repository: &Repository, refresh: bool) -> Result<Changes, git2::Error> {
    let index = repository.index()?;
    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .update_index(refresh);
    let mut changes = Changes::default();
    for entry in repository.statuses(Some(&mut options))?.iter() {
        let path = String::from_utf8_lossy(entry.path_bytes()).into_owned();
        let name = path.rsplit('/').next().unwrap_or_default();
        // A folder is listed only if it is a repository of its own.
        if name.is_empty() || name.starts_with(TEMPORARY) {
            continue;
        }
        let is = |kind| entry.status().intersects(kind);
        let staged = if is(Status::INDEX_NEW) {
            Some(GitChangeKind::Added)
        } else if is(Status::INDEX_DELETED) {
            Some(GitChangeKind::Deleted)
        } else if is(Status::INDEX_MODIFIED | Status::INDEX_TYPECHANGE) {
            Some(GitChangeKind::Changed)
        } else {
            None
        };
        let changed = if is(Status::CONFLICTED) {
            Some(GitChangeKind::Conflict)
        } else if is(Status::WT_NEW) {
            Some(GitChangeKind::Added)
        } else if is(Status::WT_DELETED) {
            let elsewhere = is_left_out(&index, &path);
            (!elsewhere).then_some(GitChangeKind::Deleted)
        } else if is(Status::WT_MODIFIED | Status::WT_TYPECHANGE) {
            Some(GitChangeKind::Changed)
        } else {
            None
        };
        if let Some(kind) = staged
            && changed != Some(GitChangeKind::Conflict)
        {
            let path = path.clone();
            changes.staged.push(GitChange { path, kind });
        }
        if let Some(kind) = changed {
            changes.changed.push(GitChange { path, kind });
        }
    }
    Ok(changes)
}

/// The person has only a part of the repository's files on disk, and this is not in it.
fn is_left_out(index: &Index, path: &str) -> bool {
    let flags = index.get_path(Path::new(path), 0);
    let flags = flags.map_or(0, |entry| entry.flags_extended);
    IndexEntryExtendedFlag::from_bits_truncate(flags).is_skip_worktree()
}

fn listed(mut files: Vec<GitChange>) -> GitChanges {
    let count = files.len() as u32;
    files.truncate(LISTED);
    GitChanges { files, count }
}

fn paths(changes: Vec<GitChange>) -> Vec<String> {
    changes.into_iter().map(|change| change.path).collect()
}

/// Some files are stored in another form than they have on disk, by a program that the
/// repository names: Git LFS is the best known. libgit2 does not run it, and would store or
/// write the wrong form.
fn check_form(repository: &Repository, path: &str) -> Result<(), Error> {
    for name in ["filter", "working-tree-encoding"] {
        let value = repository.get_attr(Path::new(path), name, AttrCheckFlags::default())?;
        if let AttrValue::String(value) = AttrValue::from_string(value) {
            return refused(format!(
                "{path} needs “{value}”, which works only with the git command"
            ));
        }
    }
    Ok(())
}

impl Project {
    fn repository(&self) -> Result<Repository, Error> {
        find(&self.root).or_else(|state| match state {
            GitState::Failed { message } => refused(message),
            _ => refused("This project has no Git repository"),
        })
    }

    fn git_state(&self, mut watcher: Option<&mut RecommendedWatcher>, first: bool) -> GitState {
        let state = self.look(watcher.as_deref_mut(), first);
        if !matches!(state, GitState::Failed { .. }) {
            return state;
        }
        // Maybe `git_start` is still making the repository. Once it is done, this is not wrong.
        drop(lock(&self.git.writing));
        self.look(watcher, first)
    }

    fn look(&self, watcher: Option<&mut RecommendedWatcher>, first: bool) -> GitState {
        let state = find(&self.root).and_then(|repository| {
            if let Some(watcher) = watcher {
                // Again every time: it may be a new folder with the same name.
                let _ = watcher.watch(repository.path(), RecursiveMode::NonRecursive);
            }
            let state = self.ready(&repository, first);
            state.map_err(|error| GitState::Failed {
                message: error.message().into(),
            })
        });
        state.unwrap_or_else(|other| other)
    }

    fn ready(&self, repository: &Repository, first: bool) -> Result<GitState, git2::Error> {
        let refreshed = first.then(|| {
            let _writing = lock(&self.git.writing);
            changes(repository, true).ok()
        });
        let changes = match refreshed.flatten() {
            Some(changes) => changes,
            None => changes(repository, false)?,
        };
        let head = repository.find_reference("HEAD")?;
        let branch = head.symbolic_target()?;
        let branch = branch.map(|name| name.strip_prefix("refs/heads/").unwrap_or(name).into());
        Ok(GitState::Ready {
            branch,
            head: last_commit(repository)?.map(|commit| commit.id().to_string()),
            staged: listed(changes.staged),
            changed: listed(changes.changed),
        })
    }

    pub fn git_start(&self) -> Result<(), Error> {
        let _writing = lock(&self.git.writing);
        let settings = Config::open_default();
        let branch = settings.and_then(|settings| settings.get_string("init.defaultBranch"));
        let mut how = RepositoryInitOptions::new();
        how.no_reinit(true)
            .initial_head(branch.as_deref().unwrap_or("main"))?;
        Repository::init_opts(&self.root, &how)?;
        self.git.changed.send_replace(());
        Ok(())
    }

    pub fn git_stage(&self, wanted: Option<Vec<String>>) -> Result<(), Error> {
        self.with_index(|repository, index| {
            let wanted = match wanted {
                Some(wanted) => wanted,
                None => {
                    let mut all = changes(repository, false)?.changed;
                    all.retain(|change| change.kind != GitChangeKind::Conflict);
                    paths(all)
                }
            };
            for path in &wanted {
                let inside = Path::new(path);
                let is_there = match fs::symlink_metadata(self.unlinked(path)?) {
                    // Where the file was, there may be a folder now. One that is a repository of
                    // its own stands in the index like a file.
                    Ok(about) => !about.is_dir() || is_repository(index, inside),
                    Err(error) if is_gone(&error) => false,
                    Err(error) => return Err(files::failed(path, error)),
                };
                if is_there {
                    check_form(repository, path)?;
                    index.add_path(inside)?;
                } else {
                    index.remove_path(inside)?;
                }
            }
            Ok(())
        })
    }

    pub fn git_unstage(&self, wanted: Option<Vec<String>>) -> Result<(), Error> {
        self.with_index(|repository, index| {
            let wanted = match wanted {
                Some(wanted) => wanted,
                None => paths(changes(repository, false)?.staged),
            };
            let last = last_commit(repository)?;
            let tree = last.map(|commit| commit.tree()).transpose()?;
            for path in &wanted {
                self.unlinked(path)?;
                match tree
                    .as_ref()
                    .map(|tree| committed(tree, path))
                    .transpose()?
                {
                    Some(Some(entry)) => index.add(&entry)?,
                    _ => index.remove_path(Path::new(path))?,
                }
            }
            Ok(())
        })
    }

    pub fn git_discard(&self, path: &str) -> Result<(), Error> {
        let file = self.unlinked(path)?;
        self.with_index(|repository, index| {
            let inside = Path::new(path);
            let is_known = index.get_path(inside, 0).is_some();
            if !is_known && (1..=3).any(|side| index.get_path(inside, side).is_some()) {
                return refused(format!("{path} has a conflict. Solve that, then stage it"));
            }
            if is_known {
                check_form(repository, path)?;
            }
            match fs::symlink_metadata(&file) {
                Ok(about) if about.is_dir() => return refused(format!("{path} is a folder now")),
                Ok(_) => self.delete(path)?,
                Err(error) if is_known && error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(files::failed(path, error)),
            }
            if is_known {
                let mut how = CheckoutBuilder::new();
                // Names with brackets are names here, not patterns.
                how.force().disable_pathspec_match(true).path(inside)?;
                repository.checkout_index(Some(index), Some(&mut how))?;
            }
            Ok(())
        })
    }

    pub fn git_commit(&self, message: &str, author: Option<GitAuthor>) -> Result<(), Error> {
        let _writing = lock(&self.git.writing);
        let repository = self.repository()?;
        if repository.state() != RepositoryState::Clean {
            return refused("Git is in the middle of a merge or the like. Finish it in a terminal");
        }
        let message = git2::message_prettify(message, None)?;
        if message.is_empty() {
            return refused("A commit needs a message");
        }
        let mut index = repository.index()?;
        if index.has_conflicts() {
            return refused("Some files have a conflict. Solve that, then stage them");
        }
        let last = last_commit(&repository)?;
        let tree = index.write_tree()?;
        let same = match &last {
            Some(last) => last.tree_id() == tree,
            None => index.is_empty(),
        };
        if same {
            return refused("Nothing is staged. Stage what the commit should have in it");
        }
        let author = match (repository.signature(), author) {
            (Ok(author), _) => author,
            (Err(_), Some(author)) => signature(&author)?,
            (Err(_), None) => return Err(Error::NoAuthor),
        };
        let tree = repository.find_tree(tree)?;
        let parents: Vec<_> = last.iter().collect();
        repository.commit(Some("HEAD"), &author, &author, &message, &tree, &parents)?;
        self.git.changed.send_replace(());
        Ok(())
    }

    pub fn git_last(&self, path: &str) -> Result<String, Error> {
        self.unlinked(path)?;
        let repository = self.repository()?;
        let Some(last) = last_commit(&repository)? else {
            return Ok(String::new());
        };
        let Some(entry) = committed(&last.tree()?, path)? else {
            return Ok(String::new());
        };
        let file = repository.find_blob(entry.id);
        let file = file.map_err(|_| Error::NotText(path.into()))?;
        if file.size() as u64 > MAX_TEXT {
            return Err(Error::TooLarge(path.into()));
        }
        files::text(path, file.content().to_vec())
    }

    /// Changes the index and writes it, unless the change fails.
    fn with_index(
        &self,
        change: impl FnOnce(&Repository, &mut Index) -> Result<(), Error>,
    ) -> Result<(), Error> {
        let _writing = lock(&self.git.writing);
        let repository = self.repository()?;
        let mut index = repository.index()?;
        change(&repository, &mut index)?;
        index.write()?;
        self.git.changed.send_replace(());
        Ok(())
    }
}

/// Neither the file nor, maybe, the folder it was in.
fn is_gone(error: &io::Error) -> bool {
    use io::ErrorKind::{NotADirectory, NotFound};
    matches!(error.kind(), NotFound | NotADirectory)
}

fn is_repository(index: &Index, path: &Path) -> bool {
    const REPOSITORY: u32 = 0o160_000;
    let entry = index.get_path(path, 0);
    entry.is_some_and(|entry| entry.mode == REPOSITORY)
}

/// A file of a commit, as the index holds it.
fn committed(tree: &Tree, path: &str) -> Result<Option<IndexEntry>, git2::Error> {
    let entry = match tree.get_path(Path::new(path)) {
        Err(error) if error.code() == git2::ErrorCode::NotFound => return Ok(None),
        entry => entry?,
    };
    Ok(Some(IndexEntry {
        // Empty times say that nobody has compared it with the file on disk.
        ctime: IndexTime::new(0, 0),
        mtime: IndexTime::new(0, 0),
        dev: 0,
        ino: 0,
        mode: entry.filemode() as u32,
        uid: 0,
        gid: 0,
        file_size: 0,
        id: entry.id(),
        flags: 0,
        flags_extended: 0,
        path: path.into(),
    }))
}

fn signature(author: &GitAuthor) -> Result<Signature<'static>, git2::Error> {
    Signature::now(author.name.trim(), author.email.trim())
}

/// Whether commits can be made with it.
pub fn check(author: &GitAuthor) -> Result<(), Error> {
    if author.name.trim().is_empty() || author.email.trim().is_empty() {
        return refused("Commits need a name and an email address");
    }
    signature(author)?;
    Ok(())
}
