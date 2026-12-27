// Generated from crates/protocol by `npm run bindings`. Do not edit.

export type LabRequest = { "cmd": "preview_start", upstream: number, } | { "cmd": "terminal_input", data: string, } | { "cmd": "terminal_resize", cols: number, rows: number, } | { "cmd": "terminal_ack", bytes: number, } | { "cmd": "lsp_send", message: string, } | { "cmd": "lab_report", text: string, };

export type LabCommands = { preview_start: PreviewStarted, terminal_input: null, terminal_resize: null, terminal_ack: null, lsp_send: null, lab_report: null, };

export type LabStream = { "stream": "terminal", cols: number, rows: number, frame_ms: number, } | { "stream": "lsp", root: string, } | { "stream": "lab_events", per_second: number, frame_ms: number, };

export type LabStreams = { terminal: ArrayBuffer, lsp: string, lab_events: Array<LabEvent>, };

export type LabEvent = { seq: number, sent_ms: number, kind: string, text: string, };

export type PreviewStarted = { port: number, };
