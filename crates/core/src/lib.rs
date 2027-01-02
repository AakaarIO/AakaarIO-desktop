//! The headless core. The Tauri window and the CLI are both thin clients of [`Core`].

mod cloud;
mod db;
mod files;
mod finder;
mod git;
mod ignored;
mod input;
#[cfg(feature = "lab")]
mod lab;
mod run;
mod sandbox;
mod search;
pub mod tasks;
mod terminal;
mod watch;

use std::collections::HashMap;
use std::collections::hash_map::Entry::Vacant;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use aakaar_protocol::{
    AppInfo, ErrorCode, ErrorInfo, FilesChanged, GitState, PROTOCOL_VERSION, RecentProject,
    Request, Stream, Tick,
};
use files::Project;
use serde_json::{Value, json};
use tokio::sync::broadcast::error::RecvError;
use tokio::task::{JoinHandle, spawn_blocking};

use terminal::Terminal;

/// The app's one name on this computer: the window's identifier and the data folder.
/// `src-tauri/tauri.conf.json` has to repeat it for the installers; a test compares them.
pub const APP_ID: &str = "com.aakaario.desktop";

/// The setting that says who makes the commits of a person without Git settings.
const GIT_AUTHOR: &str = "git_author";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("no app-data folder for this user; set AAKAAR_DATA_DIR")]
    NoDataDir,
    #[error("app.db is version {found}, this app supports up to {supported}; update the app")]
    DatabaseTooNew { found: u32, supported: u32 },
    #[error("{0}")]
    BadRequest(serde_json::Error),
    #[error("stream {0} has ended")]
    StreamGone(u32),
    #[error("project {0} is not open")]
    ProjectGone(u32),
    #[error("{0} does not exist")]
    NotFound(String),
    #[error("{0} already exists")]
    AlreadyExists(String),
    #[error("{0} is outside the project")]
    OutsideProject(String),
    #[error("{0} changed on disk")]
    Conflict(String),
    #[error("{0} is not a text file")]
    NotText(String),
    #[error("{0} is over 20 MB")]
    TooLarge(String),
    #[error("{0}")]
    BadPattern(String),
    #[error("{0}")]
    CannotRun(String),
    #[error("Sign in to AakaarIO first")]
    SignedOut,
    #[error("{0}")]
    Cloud(String),
    #[error("Git does not know your name and email address yet")]
    NoAuthor,
    #[error("{0}")]
    Git(String),
    #[error("{0}: {1}")]
    File(String, std::io::Error),
    #[error("database: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
}

impl Error {
    pub fn code(&self) -> ErrorCode {
        match self {
            Self::BadRequest(_) => ErrorCode::BadRequest,
            Self::StreamGone(_) => ErrorCode::StreamGone,
            Self::ProjectGone(_) => ErrorCode::ProjectGone,
            Self::NotFound(_) => ErrorCode::NotFound,
            Self::AlreadyExists(_) => ErrorCode::AlreadyExists,
            Self::OutsideProject(_) => ErrorCode::OutsideProject,
            Self::Conflict(_) => ErrorCode::Conflict,
            Self::NotText(_) => ErrorCode::NotText,
            Self::TooLarge(_) => ErrorCode::TooLarge,
            Self::BadPattern(_) => ErrorCode::BadPattern,
            Self::CannotRun(_) => ErrorCode::CannotRun,
            Self::SignedOut => ErrorCode::SignedOut,
            Self::Cloud(_) => ErrorCode::Cloud,
            Self::NoAuthor => ErrorCode::NoAuthor,
            Self::Git(_) => ErrorCode::Git,
            _ => ErrorCode::Internal,
        }
    }

    pub fn info(&self) -> ErrorInfo {
        ErrorInfo {
            code: self.code(),
            message: self.to_string(),
        }
    }
}

pub struct Core {
    data_dir: PathBuf,
    /// The open ones, by id.
    projects: Mutex<HashMap<u32, Arc<Project>>>,
    next_stream: AtomicU32,
    inputs: input::Inputs,
    /// By stream id. The subscription owns the terminal; this finds it.
    terminals: Mutex<HashMap<u32, OfProject<Weak<Terminal>>>>,
    tasks: Arc<tasks::Tasks>,
    cloud: Arc<cloud::Cloud>,
    db: Mutex<rusqlite::Connection>,
    #[cfg(feature = "lab")]
    lab: lab::Lab,
}

/// Something with the project it belongs to.
type OfProject<T> = (u32, T);

/// What a stream sends. Bytes stay bytes: as JSON they would be several times larger.
pub enum Event {
    Json(Value),
    Bytes(Vec<u8>),
}

impl Core {
    /// Opens the core on this user's app-data folder, or on `AAKAAR_DATA_DIR` if it is set.
    pub fn open_default() -> Result<Self, Error> {
        let dir = match std::env::var_os("AAKAAR_DATA_DIR") {
            Some(dir) => PathBuf::from(dir),
            None => directories::BaseDirs::new()
                .ok_or(Error::NoDataDir)?
                .data_dir()
                .join(APP_ID),
        };
        Self::at(&dir)
    }

    pub fn at(data_dir: &Path) -> Result<Self, Error> {
        std::fs::create_dir_all(data_dir)?;
        let db = db::open(&data_dir.join("app.db"))?;
        Ok(Self {
            data_dir: data_dir.to_path_buf(),
            db: Mutex::new(db),
            projects: Mutex::default(),
            next_stream: AtomicU32::new(1),
            inputs: input::Inputs::default(),
            terminals: Mutex::default(),
            tasks: Arc::default(),
            cloud: Arc::default(),
            #[cfg(feature = "lab")]
            lab: lab::Lab::default(),
        })
    }

    /// The system opened the app with this link, which the website gives to end signing in.
    /// The page hears how it went from the `account` stream.
    pub async fn opened_with(&self, link: &str) {
        self.cloud.opened_with(link).await;
    }

    /// Runs one command as a client sent it. Every transport calls this, so they cannot
    /// drift apart.
    pub async fn call(&self, request: Value) -> Result<Value, ErrorInfo> {
        let request = serde_json::from_value(request).map_err(Error::BadRequest);
        let result = async { self.handle(request?).await };
        result.await.map_err(|error| error.info())
    }

    pub async fn handle(&self, request: Request) -> Result<Value, Error> {
        Ok(match request {
            Request::AppInfo => serde_json::to_value(self.app_info())?,
            Request::OpenProject { path } => json!(self.open_project(&path).await?),
            Request::CloseProject { project } => {
                let closed = lock(&self.projects).remove(&project);
                drop(closed);
                self.end_terminals(|of| of == project);
                self.tasks.close(|of| of == project);
                Value::Null
            }
            Request::RecentProjects => json!(self.recent_projects()?),
            Request::LoadState { project, key } => {
                saved(db::load_state(&self.db(), project, &key)?)?
            }
            Request::LoadSetting { key } => saved(db::load_setting(&self.db(), &key)?)?,
            Request::SaveSetting { key, value } => {
                json!(db::save_setting(&self.db(), &key, &value.to_string())?)
            }
            Request::SaveState {
                project,
                key,
                value,
            } => json!(db::save_state(
                &self.db(),
                project,
                &key,
                &value.to_string()
            )?),
            Request::Account => json!(self.cloud.account()?),
            Request::BeginSignIn => json!(self.cloud.begin()?),
            Request::FinishSignIn { answer } => json!(self.cloud.finish(&answer).await?),
            Request::SignOut => json!(self.cloud.sign_out()?),
            Request::Credits => json!(self.cloud.credits().await?),
            Request::Blueprint { description } => self.cloud.blueprint(&description).await?,
            Request::Catalog { ask } => self.cloud.catalog(ask).await?,
            Request::ListFolder { project, path } => {
                json!(self.files(project, move |files| files.list(&path)).await?)
            }
            Request::ReadFile { project, path } => {
                json!(self.files(project, move |files| files.read(&path)).await?)
            }
            Request::WriteFile {
                project,
                path,
                text,
                stamp,
            } => {
                let write = move |files: &Project| files.write(&path, &text, &stamp);
                json!(self.files(project, write).await?)
            }
            Request::CreateEntry {
                project,
                path,
                kind,
            } => json!(
                self.files(project, move |files| files.create(&path, kind))
                    .await?
            ),
            Request::RenameEntry { project, from, to } => {
                json!(
                    self.files(project, move |files| files.rename(&from, &to))
                        .await?
                )
            }
            Request::DeleteEntry { project, path } => {
                json!(
                    self.files(project, move |files| files.delete(&path))
                        .await?
                )
            }
            Request::FindFiles { project, query } => {
                let files = self.project(project)?.watcher.files().await;
                let found = spawn_blocking(move || json!(finder::find(&files, &query)));
                found.await.map_err(std::io::Error::other)?
            }
            Request::NamedFiles { project, paths } => {
                let named = move |files: &Project| {
                    let paths = paths.iter().map(|path| files.named(path));
                    Ok(paths.collect::<Vec<_>>())
                };
                json!(self.files(project, named).await?)
            }
            Request::GitStart { project } => json!(self.files(project, Project::git_start).await?),
            Request::GitStage { project, paths } => {
                json!(
                    self.files(project, move |files| files.git_stage(paths))
                        .await?
                )
            }
            Request::GitUnstage { project, paths } => {
                json!(
                    self.files(project, move |files| files.git_unstage(paths))
                        .await?
                )
            }
            Request::GitDiscard { project, path } => {
                json!(
                    self.files(project, move |files| files.git_discard(&path))
                        .await?
                )
            }
            Request::GitCommit { project, message } => {
                let author = saved(db::load_setting(&self.db(), GIT_AUTHOR)?)?;
                let author = serde_json::from_value(author)?;
                let commit = move |files: &Project| files.git_commit(&message, author);
                json!(self.files(project, commit).await?)
            }
            Request::SaveGitAuthor { author } => {
                git::check(&author)?;
                let author = serde_json::to_string(&author)?;
                json!(db::save_setting(&self.db(), GIT_AUTHOR, &author)?)
            }
            Request::GitLast { project, path } => {
                json!(
                    self.files(project, move |files| files.git_last(&path))
                        .await?
                )
            }
            Request::RunProject { project } => json!(self.run(project, false).await?),
            Request::RestartProject { project } => json!(self.run(project, true).await?),
            Request::StopProject { project } => {
                json!(self.tasks.stop(project, tasks::Kind::DevServer))
            }
            Request::ResizeTerminal { id, cols, rows } => {
                json!(self.terminal(id)?.resize(cols, rows)?)
            }
            Request::AckTerminal { id, bytes } => {
                json!(self.terminal(id)?.acknowledge(bytes as usize))
            }
            Request::Write { id, data } => json!(self.inputs.write(id, data).await?),
            #[cfg(feature = "lab")]
            Request::Lab(request) => self.lab.handle(request, &self.data_dir).await?,
        })
    }

    /// Starts a stream as a client asked for it.
    pub async fn open(
        &self,
        stream: Value,
        send: impl Fn(Event) + Send + 'static,
    ) -> Result<Subscription, ErrorInfo> {
        let stream = serde_json::from_value(stream).map_err(Error::BadRequest);
        let result = async { self.subscribe(stream?, send).await };
        result.await.map_err(|error| error.info())
    }

    /// Starts a stream. It is live when this returns, and stops when the [`Subscription`] is
    /// dropped. Must be called inside a Tokio runtime.
    pub async fn subscribe(
        &self,
        stream: Stream,
        send: impl Fn(Event) + Send + 'static,
    ) -> Result<Subscription, Error> {
        let id = self.next_stream.fetch_add(1, Ordering::Relaxed);
        let feed: Box<dyn Send> = match stream {
            Stream::Tick => Task::boxed(tokio::spawn(async move {
                let mut timer = tokio::time::interval(Duration::from_secs(1));
                let mut count: u32 = 0;
                loop {
                    timer.tick().await;
                    count = count.wrapping_add(1);
                    send(Event::Json(json!(Tick { count })));
                }
            })),
            Stream::Files { project } => {
                let mut changes = self.project(project)?.watcher.subscribe().await;
                Task::boxed(tokio::spawn(async move {
                    loop {
                        let changed = match changes.recv().await {
                            Ok(changed) => json!(*changed),
                            Err(RecvError::Lagged(_)) => json!(FilesChanged {
                                paths: Vec::new(),
                                everything: true,
                                problem: None,
                            }),
                            Err(RecvError::Closed) => return, // The project was closed.
                        };
                        send(Event::Json(changed));
                    }
                }))
            }
            Stream::Git { project } => {
                let project = self.project(project)?;
                let changes = project.watcher.subscribe().await;
                let send = move |state: &GitState| send(Event::Json(json!(state)));
                let project = Arc::downgrade(&project);
                Task::boxed(tokio::spawn(git::follow(project, changes, send)))
            }
            Stream::Terminal {
                project,
                cols,
                rows,
            } => {
                let send = move |bytes| send(Event::Bytes(bytes));
                let folder = &self.project(project)?.root;
                let (terminal, writer) = Terminal::open(folder, cols, rows, send)?;
                let terminal = Arc::new(terminal);
                let mut terminals = lock(&self.terminals);
                terminals.retain(|_, (_, terminal)| terminal.strong_count() > 0);
                terminals.insert(id, (project, Arc::downgrade(&terminal)));
                Box::new((self.inputs.open(id, writer, String::into_bytes), terminal))
            }
            Stream::Account => {
                let cloud = self.cloud.clone();
                let send = move |news: &_| send(Event::Json(json!(news)));
                Task::boxed(tokio::spawn(async move { cloud.follow(send).await }))
            }
            Stream::Run { project } => {
                let project = (project, Arc::downgrade(&self.project(project)?));
                let send = move |state: &_| send(Event::Json(json!(state)));
                let tasks = self.tasks.clone();
                Task::boxed(tokio::spawn(run::follow_state(tasks, project, send)))
            }
            Stream::RunLog { project } => {
                let project = (project, Arc::downgrade(&self.project(project)?));
                let send = move |log: &_| send(Event::Json(json!(log)));
                let tasks = self.tasks.clone();
                Task::boxed(tokio::spawn(run::follow_log(tasks, project, send)))
            }
            Stream::Search { project, query } => {
                let project = self.project(project)?;
                let files = project.watcher.files().await;
                let send = move |results| send(Event::Json(json!(results)));
                Box::new(search::start(&project.root, files, &query, send)?)
            }
            #[cfg(feature = "lab")]
            Stream::Lab(stream) => self.lab.subscribe(id, stream, &self.inputs, send)?,
        };
        Ok(Subscription { id, _feed: feed })
    }

    /// Ends every process the core has started and waits until it is gone, for a second at most.
    /// To call before the app quits.
    pub fn shutdown(&self) {
        self.end_terminals(|_| true);
        self.tasks.close(|_| true);
        sandbox::wait_until_ended(Duration::from_secs(1));
    }

    pub fn tasks(&self) -> &tasks::Tasks {
        &self.tasks
    }

    fn end_terminals(&self, which: impl Fn(u32) -> bool) {
        let ended: Vec<_> = {
            let mut terminals = lock(&self.terminals);
            let ended = terminals.extract_if(|_, (project, _)| which(*project));
            ended.filter_map(|(_, (_, one))| one.upgrade()).collect()
        };
        for terminal in ended {
            terminal.end();
        }
    }

    fn terminal(&self, id: u32) -> Result<Arc<Terminal>, Error> {
        let terminals = lock(&self.terminals);
        let terminal = terminals.get(&id).and_then(|(_, one)| one.upgrade());
        terminal.ok_or(Error::StreamGone(id))
    }

    async fn open_project(&self, path: &str) -> Result<aakaar_protocol::Project, Error> {
        let root = Path::new(path).canonicalize();
        let root = root.ok().filter(|root| root.is_dir());
        let root = root.ok_or_else(|| Error::NotFound(path.into()))?;
        let name = root.file_name().unwrap_or(root.as_os_str());
        // Every path crosses to the UI as text, so a folder whose name is not text cannot work.
        let text = files::plain(&root)
            .to_str()
            .ok_or_else(|| Error::NotText(path.into()))?;
        let project = db::open_project(&self.db(), &name.to_string_lossy(), text)?;
        if let Vacant(place) = lock(&self.projects).entry(project.id) {
            place.insert(Arc::new(Project::open(root)?));
        }
        Ok(project)
    }

    fn recent_projects(&self) -> Result<Vec<RecentProject>, Error> {
        let projects = db::recent_projects(&self.db())?.into_iter();
        let projects = projects.map(|(name, root)| RecentProject {
            missing: !Path::new(&root).is_dir(),
            name,
            root,
        });
        Ok(projects.collect())
    }

    fn project(&self, id: u32) -> Result<Arc<Project>, Error> {
        let project = lock(&self.projects).get(&id).cloned();
        project.ok_or(Error::ProjectGone(id))
    }

    async fn run(&self, project: u32, again: bool) -> Result<(), Error> {
        let tasks = self.tasks.clone();
        let run = move |files: &Project| {
            let command = run::command(&files.root)?;
            let kind = tasks::Kind::DevServer;
            match again {
                true => tasks.restart(project, kind, &command)?,
                false => tasks.start(project, kind, &command)?,
            };
            Ok(())
        };
        self.files(project, run).await?;
        // It may have been closed meanwhile. Then nobody would ever stop this.
        if self.project(project).is_err() {
            self.tasks.close(|of| of == project);
        }
        Ok(())
    }

    /// Works on a project's files on a thread that may wait for the disk.
    async fn files<T: Send + 'static>(
        &self,
        project: u32,
        work: impl FnOnce(&Project) -> Result<T, Error> + Send + 'static,
    ) -> Result<T, Error> {
        let project = self.project(project)?;
        let done = spawn_blocking(move || work(&project)).await;
        done.map_err(std::io::Error::other)?
    }

    pub fn app_info(&self) -> AppInfo {
        AppInfo {
            version: env!("CARGO_PKG_VERSION").into(),
            protocol: PROTOCOL_VERSION,
            os: std::env::consts::OS.into(),
            arch: std::env::consts::ARCH.into(),
            data_dir: self.data_dir.display().to_string(),
        }
    }

    /// Runs SQLite's own check and returns the schema version.
    pub fn check_database(&self) -> Result<u32, Error> {
        let db = self.db();
        db.query_row("PRAGMA quick_check", [], |row| row.get::<_, String>(0))
            .and_then(|result| match result.as_str() {
                "ok" => Ok(()),
                _ => Err(rusqlite::Error::InvalidQuery),
            })?;
        db::version(&db)
    }

    fn db(&self) -> MutexGuard<'_, rusqlite::Connection> {
        lock(&self.db)
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keeps a stream going. Dropping it ends the stream and whatever feeds it.
pub struct Subscription {
    /// Unique in this core. Commands name the stream by it.
    pub id: u32,
    _feed: Box<dyn Send>,
}

/// A task that ends when this is dropped.
struct Task(JoinHandle<()>);

impl Task {
    fn boxed(task: JoinHandle<()>) -> Box<dyn Send> {
        Box::new(Self(task))
    }
}

impl Drop for Task {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// JSON as it was saved, or null.
fn saved(value: Option<String>) -> Result<Value, Error> {
    Ok(value.map_or(Ok(Value::Null), |value| serde_json::from_str(&value))?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn app_info_reports_the_data_dir() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::at(&dir.path().join("new")).unwrap();
        let info = core.handle(Request::AppInfo).await.unwrap();
        assert_eq!(info["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(
            info["data_dir"],
            dir.path().join("new").display().to_string()
        );
        assert_eq!(core.check_database().unwrap(), 3);
    }

    #[tokio::test]
    async fn remembers_projects_and_their_state() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["one", "two"] {
            std::fs::create_dir(dir.path().join(name)).unwrap();
        }
        let folder = |name: &str| dir.path().join(name).display().to_string();
        let open = |name: &str| json!({ "cmd": "open_project", "path": folder(name) });
        let recent = json!({ "cmd": "recent_projects" });
        let data = dir.path().join("data");

        let core = Core::at(&data).unwrap();
        let one = core.call(open("one")).await.unwrap();
        assert_eq!(one["name"], "one");
        let two = core.call(open("two")).await.unwrap();
        assert_ne!(one["id"], two["id"]);
        tokio::time::sleep(Duration::from_millis(5)).await; // The order is kept by the clock.
        let again = core.call(open("one/../one")).await.unwrap();
        assert_eq!(again, one, "the same folder is the same project");

        let load = json!({ "cmd": "load_state", "project": one["id"], "key": "tabs" });
        assert_eq!(core.call(load.clone()).await.unwrap(), Value::Null);
        let tabs = json!([{ "path": "a.ts", "cursor": 7 }]);
        for value in [json!("old"), tabs.clone()] {
            let save = json!({
                "cmd": "save_state", "project": one["id"], "key": "tabs", "value": value,
            });
            core.call(save).await.unwrap();
        }
        let setting = json!({ "cmd": "load_setting", "key": "name" });
        assert_eq!(core.call(setting.clone()).await.unwrap(), Value::Null);
        let save = json!({ "cmd": "save_setting", "key": "name", "value": "Ada" });
        core.call(save).await.unwrap();
        drop(core);

        std::fs::remove_dir(dir.path().join("two")).unwrap();
        let core = Core::at(&data).unwrap();
        let projects = core.call(recent).await.unwrap();
        let projects = projects.as_array().unwrap();
        assert_eq!(projects.len(), 2);
        assert_eq!(
            (&projects[0]["name"], &projects[0]["missing"]),
            (&json!("one"), &json!(false))
        );
        assert_eq!(
            (&projects[1]["name"], &projects[1]["missing"]),
            (&json!("two"), &json!(true))
        );
        let error = core.call(open("two")).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::NotFound);
        assert_eq!(core.call(open("one")).await.unwrap(), one);
        assert_eq!(core.call(load).await.unwrap(), tabs);
        assert_eq!(core.call(setting).await.unwrap(), "Ada");
    }

    #[tokio::test]
    async fn a_closed_project_ends_its_streams() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        std::fs::create_dir(&root).unwrap();
        let core = Core::at(&dir.path().join("data")).unwrap();
        let open = json!({ "cmd": "open_project", "path": root.display().to_string() });
        let project = core.call(open).await.unwrap()["id"].clone();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let send = move |event| {
            if let Event::Json(changed) = event {
                let _ = tx.send(changed);
            }
        };
        let files = json!({ "stream": "files", "project": project });
        let _stream = core.open(files.clone(), send).await.unwrap();
        std::fs::write(root.join("a.ts"), "").unwrap();
        let patience = Duration::from_secs(5);
        let changed = tokio::time::timeout(patience, rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(changed["paths"], json!(["a.ts"]));

        let close = json!({ "cmd": "close_project", "project": project });
        core.call(close).await.unwrap();
        let end = tokio::time::timeout(patience, rx.recv()).await.unwrap();
        assert!(end.is_none(), "{end:?}");
        let error = core.open(files, |_| {}).await.err().unwrap();
        assert_eq!(error.code, ErrorCode::ProjectGone);
    }

    #[tokio::test]
    async fn finds_files_and_text() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        std::fs::create_dir_all(root.join("dist")).unwrap();
        std::fs::write(root.join(".gitignore"), "dist\n").unwrap();
        std::fs::write(root.join("cart.ts"), "let cart;\n").unwrap();
        std::fs::write(root.join("dist/cart.js"), "let cart;\n").unwrap();
        let core = Core::at(&dir.path().join("data")).unwrap();
        let open = json!({ "cmd": "open_project", "path": root.display().to_string() });
        let project = core.call(open).await.unwrap()["id"].clone();

        let find = json!({ "cmd": "find_files", "project": project, "query": "crt" });
        assert_eq!(core.call(find).await.unwrap(), json!(["cart.ts"]));

        let search = |text: &str| {
            json!({ "stream": "search", "project": project, "query": {
                "text": text, "regex": true, "match_case": false, "whole_word": false,
                "include": "", "exclude": "",
            } })
        };
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let send = move |event| {
            if let Event::Json(some) = event {
                let _ = tx.send(some);
            }
        };
        let _search = core.open(search("c.rt"), send).await.unwrap();
        let mut files = Vec::new();
        loop {
            let patience = Duration::from_secs(5);
            let some = tokio::time::timeout(patience, rx.recv()).await;
            let some = some.unwrap().unwrap();
            files.extend(some["files"].as_array().unwrap().clone());
            if some["end"] == "complete" {
                break;
            }
        }
        let line = json!({ "line": 1, "column": 5, "text": "let cart;", "marks": [[4, 8]] });
        assert_eq!(files, [json!({ "path": "cart.ts", "lines": [line] })]);
        let error = core.open(search("("), |_| {}).await.err().unwrap();
        assert_eq!(error.code, ErrorCode::BadPattern);
    }

    #[tokio::test(start_paused = true)]
    async fn ticks_until_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::at(dir.path()).unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let send = move |event| {
            if let Event::Json(tick) = event {
                let _ = tx.send(tick);
            }
        };
        let subscription = core.subscribe(Stream::Tick, send).await.unwrap();
        for expected in 1..=3 {
            assert_eq!(rx.recv().await.unwrap()["count"], expected);
        }
        drop(subscription);
        assert!(rx.recv().await.is_none());
    }
}
