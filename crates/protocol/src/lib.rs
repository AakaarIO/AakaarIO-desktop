//! Types for commands and events. The TypeScript bindings are generated from this crate;
//! nobody writes a command type by hand on the TypeScript side.
//!
//! To add a command: a variant in `Request`, a field in `Commands`, a match arm in
//! `aakaar_core::Core::handle`, then `npm run bindings`. Streams work the same way.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub mod bindings;
#[cfg(feature = "lab")]
pub mod lab;

/// Raise it when a client built before a change would misread the core after it.
pub const PROTOCOL_VERSION: u32 = 1;

/// A command and its arguments. Calls run at the same time and may overtake each other;
/// where order matters, use [`Request::Write`].
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum Request {
    AppInfo,
    /// Opens a folder as a project and puts it first in the list of recent ones.
    OpenProject {
        path: String,
    },
    CloseProject {
        project: u32,
    },
    /// Most recently opened first.
    RecentProjects,
    /// What the UI saved under this key, or null.
    LoadState {
        project: u32,
        key: String,
    },
    /// Keeps any JSON for the UI. The core does not look inside.
    SaveState {
        project: u32,
        key: String,
        #[ts(type = "unknown")]
        value: serde_json::Value,
    },
    /// The same for the app as a whole.
    LoadSetting {
        key: String,
    },
    SaveSetting {
        key: String,
        #[ts(type = "unknown")]
        value: serde_json::Value,
    },
    /// Who is signed in to AakaarIO on this computer. Does not ask the server.
    Account,
    /// Starts signing in. Returns the address of the website's page for it, which the person's
    /// browser has to open. A later call makes the earlier address useless.
    BeginSignIn,
    /// Ends signing in with what the website gave: the link that opened the app, or the code
    /// alone, as the person can copy it there.
    FinishSignIn {
        answer: String,
    },
    SignOut,
    /// What the person can spend, from the server. Fails with `signed_out` if the session ended.
    Credits,
    /// The Blueprint agent's plan for what the person described, as the server gives it. Costs
    /// credits. Fails with `signed_out`, or with `cloud` and the reason.
    Blueprint {
        description: String,
    },
    /// The catalog of templates on the server. The answer is the server's JSON. What belongs to
    /// the person's account fails with `signed_out` when nobody is signed in.
    Catalog {
        ask: CatalogAsk,
    },
    /// Paths in a project are relative to its folder, with `/` between names. One level.
    ListFolder {
        project: u32,
        path: String,
    },
    ReadFile {
        project: u32,
        path: String,
    },
    /// Fails with `conflict` if the file is no longer the text that `stamp` was given for.
    /// Returns the new stamp.
    WriteFile {
        project: u32,
        path: String,
        text: String,
        stamp: String,
    },
    CreateEntry {
        project: u32,
        path: String,
        kind: EntryKind,
    },
    RenameEntry {
        project: u32,
        from: String,
        to: String,
    },
    /// Moves it to the system's trash.
    DeleteEntry {
        project: u32,
        path: String,
    },
    /// Files whose path fits what was typed, best first. At most 100, without the ones that Git
    /// ignores.
    FindFiles {
        project: u32,
        query: String,
    },
    /// For each path in the output of a program, the file of the project that it names, if any.
    /// It may be a full path or start at the project's root.
    NamedFiles {
        project: u32,
        paths: Vec<String>,
    },
    /// Starts a repository in a project that has none.
    GitStart {
        project: u32,
    },
    /// Puts files as they are on disk into the next commit. Without paths: every changed file
    /// except those with a conflict.
    GitStage {
        project: u32,
        paths: Option<Vec<String>>,
    },
    /// Takes files out of the next commit. Nothing changes on disk. Without paths: all of them.
    GitUnstage {
        project: u32,
        paths: Option<Vec<String>>,
    },
    /// Brings a file back as it was staged, or else committed. What is on disk goes to the
    /// system's trash; for a file that Git does not know, that is all.
    GitDiscard {
        project: u32,
        path: String,
    },
    /// Commits what is staged. The author comes from the person's Git settings. If those have
    /// none, it is the one from [`Request::SaveGitAuthor`], and without that either it fails with
    /// `no_author`.
    GitCommit {
        project: u32,
        message: String,
    },
    /// Kept in the app's settings, not in the person's Git settings.
    SaveGitAuthor {
        author: GitAuthor,
    },
    /// The text of a file in the last commit. Empty if it was not in there.
    GitLast {
        project: u32,
        path: String,
    },
    /// Starts the project's dev server. If it runs already, nothing happens. Fails with
    /// `cannot_run` if the app does not know how, or something is missing.
    RunProject {
        project: u32,
    },
    RestartProject {
        project: u32,
    },
    /// Ends the dev server and everything it started.
    StopProject {
        project: u32,
    },
    /// Call it when the terminal on the screen has another size.
    ResizeTerminal {
        id: u32,
        cols: u16,
        rows: u16,
    },
    /// So many bytes of output are on the screen. The core reads at most 1 MB ahead of this.
    AckTerminal {
        id: u32,
        bytes: u32,
    },
    /// Input for the process behind a stream. Answered once the process has taken it.
    /// A client sends the next one after that, so everything arrives in order.
    Write {
        id: u32,
        data: Vec<String>,
    },
    /// Not compiled into normal builds, so they refuse it like any unknown command.
    #[cfg(feature = "lab")]
    #[serde(untagged)]
    #[ts(skip)]
    Lab(lab::LabRequest),
}

/// Command name to result type. Exists only for the bindings.
#[derive(TS)]
pub struct Commands {
    pub app_info: AppInfo,
    pub open_project: Project,
    pub close_project: (),
    pub recent_projects: Vec<RecentProject>,
    #[ts(type = "unknown")]
    pub load_state: serde_json::Value,
    pub save_state: (),
    #[ts(type = "unknown")]
    pub load_setting: serde_json::Value,
    pub save_setting: (),
    pub account: Account,
    pub begin_sign_in: String,
    pub finish_sign_in: Account,
    pub sign_out: (),
    pub credits: f64,
    #[ts(type = "unknown")]
    pub blueprint: serde_json::Value,
    #[ts(type = "unknown")]
    pub catalog: serde_json::Value,
    pub list_folder: Vec<Entry>,
    pub read_file: FileText,
    pub write_file: String,
    pub create_entry: (),
    pub rename_entry: (),
    pub delete_entry: (),
    pub find_files: Vec<String>,
    pub named_files: Vec<Option<String>>,
    pub git_start: (),
    pub git_stage: (),
    pub git_unstage: (),
    pub git_discard: (),
    pub git_commit: (),
    pub save_git_author: (),
    pub git_last: String,
    pub run_project: (),
    pub restart_project: (),
    pub stop_project: (),
    pub resize_terminal: (),
    pub ack_terminal: (),
    pub write: (),
}

/// An event stream the UI can subscribe to, and its arguments.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "stream", rename_all = "snake_case")]
pub enum Stream {
    Tick,
    /// What changed in a project's files, about ten times a second at most. The contents of
    /// folders that Git ignores are left out.
    Files {
        project: u32,
    },
    /// How the project stands in Git: now, and again after every change.
    Git {
        project: u32,
    },
    /// The person's shell in the project's folder, by the id of the stream. Its output is bytes;
    /// an event without any says that the shell has ended. Closing the stream or the project ends
    /// the shell and everything it started.
    Terminal {
        project: u32,
        cols: u16,
        rows: u16,
    },
    Account,
    /// How the project's dev server is doing: now, and again after every change.
    Run {
        project: u32,
    },
    /// What the dev server writes: the last lines first, then what is added.
    RunLog {
        project: u32,
    },
    /// Lines that match, in the order of their files. Closing the stream ends the search.
    Search {
        project: u32,
        query: SearchQuery,
    },
    #[cfg(feature = "lab")]
    #[serde(untagged)]
    #[ts(skip)]
    Lab(lab::LabStream),
}

/// Stream name to event type. Exists only for the bindings.
#[derive(TS)]
pub struct Streams {
    pub tick: Tick,
    pub files: FilesChanged,
    pub git: GitState,
    #[ts(type = "ArrayBuffer")]
    pub terminal: Vec<u8>,
    pub account: AccountNews,
    pub run: RunState,
    pub run_log: RunLog,
    pub search: SearchResults,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AppInfo {
    pub version: String,
    pub protocol: u32,
    pub os: String,
    pub arch: String,
    pub data_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Project {
    pub id: u32,
    pub name: String,
    /// The folder, as the system writes it.
    pub root: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RecentProject {
    pub name: String,
    pub root: String,
    /// The folder is not there now. It may be on a disk that is not connected.
    pub missing: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum EntryKind {
    Folder,
    File,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Entry {
    pub name: String,
    pub kind: EntryKind,
    /// Git ignores it.
    pub ignored: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct FileText {
    pub text: String,
    /// Identifies this text. A write names the stamp it started from.
    pub stamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct FilesChanged {
    /// Created, changed, renamed (both names) or gone.
    pub paths: Vec<String>,
    /// Too much changed to name it; look again at everything.
    pub everything: bool,
    /// Why some changes may go unnoticed.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct SearchQuery {
    pub text: String,
    /// `text` is a regular expression.
    pub regex: bool,
    pub match_case: bool,
    pub whole_word: bool,
    /// Patterns as in a `.gitignore`, separated by commas. Empty means every file.
    pub include: String,
    pub exclude: String,
}

/// Some more results. The last event of a search has `end`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
pub struct SearchResults {
    pub files: Vec<FileMatches>,
    pub end: Option<SearchEnd>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum SearchEnd {
    Complete,
    /// There are more matches than one search shows.
    Capped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct FileMatches {
    pub path: String,
    pub lines: Vec<LineMatch>,
}

/// Columns and marks count as JavaScript does, in UTF-16 units.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct LineMatch {
    /// Of the first match, both from 1.
    pub line: u32,
    pub column: u32,
    /// The line without its indent, or a part of it if it is long.
    pub text: String,
    /// Start and end of each match in `text`.
    pub marks: Vec<(u32, u32)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Account {
    SignedOut,
    SignedIn { email: String },
}

/// What the catalog holds: whole apps to start from, and pieces for an app.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum CatalogKind {
    Template,
    Asset,
}

/// What a person did with something of the catalog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum CatalogUse {
    View,
    Use,
    Copy,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "what", rename_all = "snake_case")]
pub enum CatalogAsk {
    /// A page of templates. The filters are those of the website: `q`, `category`, `style`,
    /// `framework`, `tier`, `device`, `sort`, `page`, `page_size`. Others are left out.
    Templates {
        filters: std::collections::BTreeMap<String, String>,
    },
    /// A page of the Gallery's assets. The filters are those of templates, and `collection`,
    /// `kind`, `ids`, and `source` to have the code of each with it.
    Assets {
        filters: std::collections::BTreeMap<String, String>,
    },
    /// One asset, with its code.
    Asset {
        id: String,
    },
    /// The words the catalog can be filtered by.
    Facets,
    /// What the person saved, of both kinds.
    Favorites,
    Save {
        kind: CatalogKind,
        id: String,
    },
    Unsave {
        kind: CatalogKind,
        id: String,
    },
    /// The templates the person looked at or used, newest first.
    Recent,
    /// Tells the catalog what the person did with a template or an asset.
    Track {
        kind: CatalogKind,
        id: String,
        action: CatalogUse,
    },
}

/// Who is signed in: when the stream starts, and after every change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct AccountNews {
    pub account: Account,
    /// Why signing in from the browser did not work, if that is the news.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum RunState {
    /// It was not started since the project was opened.
    Idle,
    Starting,
    /// It answers at this address, on this computer only.
    Running {
        address: String,
    },
    Stopped,
    /// It ended by itself, or does not answer.
    Failed {
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RunLog {
    /// The lines are of a new start. What came before does not belong to them.
    pub restarted: bool,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum GitState {
    /// The project has no repository.
    None,
    /// The project is a part of the repository in this folder.
    Within { folder: String },
    /// There is one, but it cannot be read. The message says why.
    Failed { message: String },
    Ready {
        /// None if a commit is checked out instead of a branch.
        branch: Option<String>,
        /// The last commit. None before the first one.
        head: Option<String>,
        staged: GitChanges,
        /// What is on disk and not staged. A file can be in both.
        changed: GitChanges,
    },
}

/// The first files of a list, by path, and how many there are in all.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct GitChanges {
    pub files: Vec<GitChange>,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct GitChange {
    pub path: String,
    pub kind: GitChangeKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum GitChangeKind {
    Added,
    Changed,
    Deleted,
    /// Two versions of it were not put together yet. Staging it says that they are.
    Conflict,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct GitAuthor {
    pub name: String,
    pub email: String,
}

/// Why a command or a stream failed.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ErrorInfo {
    pub code: ErrorCode,
    /// For a person to read. Programs decide by the code.
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// This build does not know the command, or its arguments are wrong.
    BadRequest,
    /// The stream has ended, or never existed.
    StreamGone,
    /// No project with this id is open.
    ProjectGone,
    NotFound,
    AlreadyExists,
    /// The path leads out of the project.
    OutsideProject,
    /// The file changed on disk since it was read.
    Conflict,
    /// Not text in UTF-8, or not a file at all.
    NotText,
    TooLarge,
    /// The regular expression or a file pattern of a search is wrong. The message says how.
    BadPattern,
    /// The app cannot run this project. The message says why.
    CannotRun,
    /// Nobody is signed in to AakaarIO, or the session has ended.
    SignedOut,
    /// AakaarIO refused, or cannot be reached. The message says which.
    Cloud,
    /// Neither the person's Git settings nor the app's say who makes a commit.
    NoAuthor,
    /// Git cannot do this. The message says why.
    Git,
    /// A file, a process or the database failed. The message says how.
    Internal,
}

/// Sent once a second, counting from 1 for each subscriber.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Tick {
    pub count: u32,
}
