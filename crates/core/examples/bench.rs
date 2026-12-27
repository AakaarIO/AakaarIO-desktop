//! Times the core on a large project, without a window. Prints JSON.
//!
//!     python3 scripts/fixture.py target/fixture
//!     cargo run --release -p aakaar-core --example bench -- target/fixture

use std::time::Instant;

use aakaar_core::{Core, Event};
use serde_json::{Value, json};

/// Memory of this process in MB (1,000,000 bytes). Linux only.
fn memory() -> f64 {
    let text = std::fs::read_to_string("/proc/self/smaps_rollup").unwrap_or_default();
    let line = text.lines().find(|line| line.starts_with("Pss:"));
    let kb = line.and_then(|line| line.split_whitespace().nth(1)?.parse::<f64>().ok());
    kb.unwrap_or_default() * 1024.0 / 1e6
}

/// Runs a command `times` times and returns the median in milliseconds with the last answer.
async fn time(core: &Core, times: usize, request: Value) -> (f64, Value) {
    let mut taken = Vec::new();
    let mut answer = Value::Null;
    for _ in 0..times {
        let start = Instant::now();
        answer = core.call(request.clone()).await.expect("the command works");
        taken.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    taken.sort_by(f64::total_cmp);
    (taken[times / 2], answer)
}

/// Searches five times. The medians until the first results and until the end, in milliseconds,
/// and how long the first of the five took: with files that are not in memory yet, it shows the
/// disk.
async fn search(core: &Core, project: &Value, text: &str) -> Value {
    let (mut firsts, mut ends, mut lines) = (Vec::new(), Vec::new(), 0);
    for _ in 0..5 {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let send = move |event| {
            if let Event::Json(some) = event {
                let _ = tx.send(some);
            }
        };
        let query = json!({
            "text": text, "regex": false, "match_case": true, "whole_word": false,
            "include": "", "exclude": "",
        });
        let stream = json!({ "stream": "search", "project": project, "query": query });
        let start = Instant::now();
        let _search = core.open(stream, send).await.expect("the search starts");
        let mut first = None;
        lines = 0;
        while let Some(some) = rx.recv().await {
            first.get_or_insert(start.elapsed());
            for file in some["files"].as_array().into_iter().flatten() {
                lines += file["lines"].as_array().map_or(0, Vec::len);
            }
            if !some["end"].is_null() {
                break;
            }
        }
        firsts.push(first.expect("a result").as_secs_f64() * 1000.0);
        ends.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    let once = json!({ "first_ms": firsts[0], "all_ms": ends[0] });
    firsts.sort_by(f64::total_cmp);
    ends.sort_by(f64::total_cmp);
    json!({ "first_ms": firsts[2], "all_ms": ends[2], "lines": lines, "once": once })
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let folder = std::env::args().nth(1).expect("the folder of a project");
    let data = tempfile::tempdir().expect("a temporary folder");
    let core = Core::at(data.path()).expect("the core opens");
    let before = memory();

    let start = Instant::now();
    let open = json!({ "cmd": "open_project", "path": folder });
    let project = core.call(open).await.expect("the project opens")["id"].clone();
    let open_ms = start.elapsed().as_secs_f64() * 1000.0;
    let files = json!({ "stream": "files", "project": project });
    let _files = core
        .open(files, |_| {})
        .await
        .expect("the project is watched");
    let watching_ms = start.elapsed().as_secs_f64() * 1000.0;
    let memory_extra_mb = memory() - before;

    let list = |path: &str| json!({ "cmd": "list_folder", "project": project, "path": path });
    let (list_root_ms, _) = time(&core, 9, list("")).await;
    let (list_5000_ms, entries) = time(&core, 9, list("src/many")).await;
    assert_eq!(entries.as_array().map(Vec::len), Some(5000));

    let find = |query: &str| json!({ "cmd": "find_files", "project": project, "query": query });
    let (find_ms, found) = time(&core, 9, find("cartpage3tsx")).await;
    assert!(!found.as_array().expect("a list").is_empty());
    let (find_one_letter_ms, _) = time(&core, 9, find("c")).await;

    // One file in a hundred has the first, nearly all have the second, none has the third.
    let rare = search(&core, &project, "zebraCrossing").await;
    let common = search(&core, &project, "return").await;
    let none = search(&core, &project, "notInAnyFile").await;

    let result = json!({
        "open_ms": open_ms,
        // By then all files are listed too.
        "watching_ms": watching_ms,
        "memory_extra_mb": memory_extra_mb,
        "list_root_ms": list_root_ms,
        "list_5000_ms": list_5000_ms,
        "find_ms": find_ms,
        "find_one_letter_ms": find_one_letter_ms,
        "search": { "rare": rare, "common": common, "none": none },
    });
    println!("{result:#}");
}
