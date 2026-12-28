// Generated from crates/protocol by `npm run bindings`. Do not edit.

export type LabRequest = { "cmd": "preview_start", upstream: number, } | { "cmd": "lab_report", text: string, };

export type LabCommands = { preview_start: PreviewStarted, lab_report: null, };

export type LabStream = { "stream": "lsp", root: string, };

export type LabStreams = { lsp: string, };

export type PreviewStarted = { port: number, };
