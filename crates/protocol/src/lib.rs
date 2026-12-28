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
    pub list_folder: Vec<Entry>,
    pub read_file: FileText,
    pub write_file: String,
    pub create_entry: (),
    pub rename_entry: (),
    pub delete_entry: (),
    pub find_files: Vec<String>,
    pub named_files: Vec<Option<String>>,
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
    /// The person's shell in the project's folder, by the id of the stream. Its output is bytes;
    /// an event without any says that the shell has ended. Closing the stream or the project ends
    /// the shell and everything it started.
    Terminal {
        project: u32,
        cols: u16,
        rows: u16,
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
    #[ts(type = "ArrayBuffer")]
    pub terminal: Vec<u8>,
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
    /// A file, a process or the database failed. The message says how.
    Internal,
}

/// Sent once a second, counting from 1 for each subscriber.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Tick {
    pub count: u32,
}
