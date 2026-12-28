//! Commands and streams for experiments. Compiled only with the `lab` feature, never in a
//! release. A later phase replaces each one with a real command.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum LabRequest {
    /// Put the preview proxy in front of a dev server, replacing any earlier one.
    PreviewStart { upstream: u16 },
    /// Leaves measurements in `lab-report.json` in the data folder.
    LabReport { text: String },
}

/// Command name to result type. Exists only for the bindings.
#[derive(TS)]
pub struct LabCommands {
    pub preview_start: PreviewStarted,
    pub lab_report: (),
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "stream", rename_all = "snake_case")]
pub enum LabStream {
    /// Starts a language server for a folder. Each event, and each write, is one message.
    Lsp { root: String },
}

/// Stream name to event type. Exists only for the bindings.
#[derive(TS)]
pub struct LabStreams {
    pub lsp: String,
}

/// The port the preview proxy listens on.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PreviewStarted {
    pub port: u16,
}
