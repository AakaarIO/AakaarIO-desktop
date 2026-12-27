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
    /// Lab (P0-4): put the preview proxy in front of a dev server, replacing any earlier one.
    PreviewStart {
        upstream: u16,
    },
    /// Lab (P0-6): the three calls act on the most recently opened terminal.
    TerminalInput {
        data: String,
    },
    TerminalResize {
        cols: u16,
        rows: u16,
    },
    /// Output that is on screen; the core reads more from the shell only after this.
    TerminalAck {
        bytes: u32,
    },
    /// Lab (P0-5): one message to the most recently started language server.
    LspSend {
        message: String,
    },
    /// Lab: leaves measurements in `lab-report.json` in the data folder.
    LabReport {
        text: String,
    },
}

/// Command name to result type. Exists only for the bindings.
#[derive(TS)]
pub struct Commands {
    pub app_info: AppInfo,
    pub preview_start: PreviewStarted,
    pub terminal_input: (),
    pub terminal_resize: (),
    pub terminal_ack: (),
    pub lsp_send: (),
    pub lab_report: (),
}

/// An event stream the UI can subscribe to, and its arguments.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "stream", rename_all = "snake_case")]
pub enum Stream {
    Tick,
    /// Lab (P0-6): opens the user's shell. Ending the subscription kills it.
    Terminal {
        cols: u16,
        rows: u16,
        frame_ms: u32,
    },
    /// Lab (P0-5): starts a language server for a folder. Each event is one message.
    Lsp {
        root: String,
    },
    /// Lab (P0-6): synthetic agent events, batched into frames; 0 sends each one alone.
    LabEvents {
        per_second: u32,
        frame_ms: u32,
    },
}

/// Stream name to event type. Exists only for the bindings.
#[derive(TS)]
pub struct Streams {
    pub tick: Tick,
    #[ts(type = "ArrayBuffer")]
    pub terminal: Vec<u8>,
    pub lsp: String,
    pub lab_events: Vec<LabEvent>,
}

/// About the size and shape of an agent text update.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct LabEvent {
    pub seq: u32,
    pub sent_ms: f64,
    pub kind: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub data_dir: String,
}

/// The port the preview proxy listens on.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PreviewStarted {
    pub port: u16,
}

/// Sent once a second, counting from 1 for each subscriber.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct Tick {
    pub count: u32,
}
