//! A normal build must not know the lab commands. Run with and without `--features lab`.

use aakaar_protocol::{Request, Stream};

const COMMANDS: &[&str] = &[
    r#"{"cmd":"preview_start","upstream":5173}"#,
    r#"{"cmd":"terminal_input","data":"x"}"#,
    r#"{"cmd":"terminal_resize","cols":80,"rows":24}"#,
    r#"{"cmd":"terminal_ack","bytes":1}"#,
    r#"{"cmd":"lsp_send","message":"{}"}"#,
    r#"{"cmd":"lab_report","text":"x"}"#,
];
const STREAMS: &[&str] = &[
    r#"{"stream":"terminal","cols":80,"rows":24,"frame_ms":4}"#,
    r#"{"stream":"lsp","root":"/"}"#,
    r#"{"stream":"lab_events","per_second":1,"frame_ms":16}"#,
];

#[cfg(not(feature = "lab"))]
#[test]
fn a_normal_build_refuses_every_lab_command() {
    for text in COMMANDS {
        let error = serde_json::from_str::<Request>(text).unwrap_err();
        assert!(error.to_string().contains("unknown variant"), "{error}");
    }
    for text in STREAMS {
        let error = serde_json::from_str::<Stream>(text).unwrap_err();
        assert!(error.to_string().contains("unknown variant"), "{error}");
    }
}

/// Keeps the lists above complete and spelled correctly.
#[cfg(feature = "lab")]
#[test]
fn a_lab_build_accepts_every_lab_command() {
    use aakaar_protocol::lab::{LabRequest, LabStream};
    use ts_rs::{Config, TS};

    for text in COMMANDS {
        assert!(matches!(serde_json::from_str(text), Ok(Request::Lab(_))));
    }
    for text in STREAMS {
        assert!(matches!(serde_json::from_str(text), Ok(Stream::Lab(_))));
    }
    let cfg = Config::new();
    let commands = LabRequest::decl(&cfg).matches("\"cmd\"").count();
    let streams = LabStream::decl(&cfg).matches("\"stream\"").count();
    assert_eq!((commands, streams), (COMMANDS.len(), STREAMS.len()));
}
