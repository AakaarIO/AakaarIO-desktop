//! Commands and streams for experiments. Compiled only with the `lab` feature, never in a
//! release. A later phase replaces each one with a real command.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum LabRequest {
    /// Put the preview proxy in front of a dev server, replacing any earlier one.
    PreviewStart {
        upstream: u16,
    },
    /// The three terminal calls act on the most recently opened terminal.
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
    /// One message to the most recently started language server.
    LspSend {
        message: String,
    },
    /// Leaves measurements in `lab-report.json` in the data folder.
    LabReport {
        text: String,
    },
}

/// Command name to result type. Exists only for the bindings.
#[derive(TS)]
pub struct LabCommands {
    pub preview_start: PreviewStarted,
    pub terminal_input: (),
    pub terminal_resize: (),
    pub terminal_ack: (),
    pub lsp_send: (),
    pub lab_report: (),
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "stream", rename_all = "snake_case")]
pub enum LabStream {
    /// Opens the user's shell. Ending the subscription kills it.
    Terminal { cols: u16, rows: u16, frame_ms: u32 },
    /// Starts a language server for a folder. Each event is one message.
    Lsp { root: String },
    /// Synthetic agent events, batched into frames; 0 sends each one alone.
    LabEvents { per_second: u32, frame_ms: u32 },
}

/// Stream name to event type. Exists only for the bindings.
#[derive(TS)]
pub struct LabStreams {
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

/// The port the preview proxy listens on.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PreviewStarted {
    pub port: u16,
}
