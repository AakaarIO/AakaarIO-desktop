//! Types for commands and events. The TypeScript bindings are generated from this crate;
//! nobody writes a command type by hand on the TypeScript side.
//!
//! To add a command: a variant in `Request`, a field in `Commands`, a match arm in
//! `aakaar_core::Core::handle`, then `npm run bindings`. Streams work the same way.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub mod bindings;

/// A command and its arguments.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum Request {
    AppInfo,
}

/// Command name to result type. Exists only for the bindings.
#[derive(TS)]
pub struct Commands {
    pub app_info: AppInfo,
}

/// An event stream the UI can subscribe to.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Stream {
    Tick,
}

/// Stream name to event type. Exists only for the bindings.
#[derive(TS)]
pub struct Streams {
    pub tick: Tick,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub data_dir: String,
}

/// Sent once a second, counting from 1 for each subscriber.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Tick {
    pub count: u32,
}
