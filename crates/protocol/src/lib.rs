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
    pub write: (),
}

/// An event stream the UI can subscribe to, and its arguments.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "stream", rename_all = "snake_case")]
pub enum Stream {
    Tick,
    #[cfg(feature = "lab")]
    #[serde(untagged)]
    #[ts(skip)]
    Lab(lab::LabStream),
}

/// Stream name to event type. Exists only for the bindings.
#[derive(TS)]
pub struct Streams {
    pub tick: Tick,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AppInfo {
    pub version: String,
    pub protocol: u32,
    pub os: String,
    pub arch: String,
    pub data_dir: String,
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
    /// A file, a process or the database failed. The message says how.
    Internal,
}

/// Sent once a second, counting from 1 for each subscriber.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Tick {
    pub count: u32,
}
