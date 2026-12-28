//! Times the core on a large project, without a window. Prints JSON.
//!
//!     python3 scripts/fixture.py target/fixture
//!     cargo run --release -p aakaar-core --example bench -- target/fixture

use std::path::Path;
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

/// Git on the whole project, in milliseconds. The first time, it makes the folder a repository
/// with every file in one commit.
async fn git(core: &Core, project: &Value, folder: &Path) -> Value {
    let (tx, mut states) = tokio::sync::mpsc::unbounded_channel();
    let follow = async || {
        let tx = tx.clone();
        let send = move |event| {
            if let Event::Json(state) = event {
                let _ = tx.send((Instant::now(), state));
            }
        };
        let stream = json!({ "stream": "git", "project": project });
        core.open(stream, send).await.expect("the stream starts")
    };
    let run = async |command: Value| {
        let start = Instant::now();
        core.call(command).await.expect("the command works");
        ms(start, Instant::now())
    };
    let mut made = Value::Null;
    if !folder.join(".git").exists() {
        run(json!({ "cmd": "git_start", "project": project })).await;
        let start = Instant::now();
        let stream = follow().await;
        let (at, new) = states.recv().await.expect("a state");
        drop(stream);
        let stage_ms = run(json!({ "cmd": "git_stage", "project": project, "paths": null })).await;
        let author = json!({ "name": "Bench", "email": "bench@example.com" });
        run(json!({ "cmd": "save_git_author", "author": author })).await;
        let commit = json!({ "cmd": "git_commit", "project": project, "message": "All" });
        made = json!({
            "all_new_ms": ms(start, at), "files": new["changed"]["count"],
            "stage_ms": stage_ms, "commit_ms": run(commit).await,
        });
        while states.try_recv().is_ok() {}
    }

    let before = memory();
    let mut first = Vec::new();
    for _ in 0..5 {
        let start = Instant::now();
        let _stream = follow().await;
        first.push(ms(start, states.recv().await.expect("a state").0));
    }
    // From writing a file until the change is reported. The watcher collects for 100 ms.
    let _stream = follow().await;
    let _ = states.recv().await;
    let (file, mut after) = (folder.join("package.json"), Vec::new());
    let text = std::fs::read_to_string(&file).expect("the fixture has it");
    for turn in 0..10 {
        tokio::time::sleep(std::time::Duration::from_millis(700)).await;
        let start = Instant::now();
        let new = if turn % 2 == 0 { "{}" } else { &text };
        std::fs::write(&file, new).expect("the file can be written");
        after.push(ms(start, states.recv().await.expect("a state").0));
    }
    json!({
        "first_ms": range(first), "after_change_ms": range(after), "made": made,
        // What stays with the process after looking 16 times.
        "memory_extra_mb": memory() - before,
    })
}

fn ms(from: Instant, to: Instant) -> f64 {
    (to - from).as_secs_f64() * 1000.0
}

fn range(mut times: Vec<f64>) -> Value {
    times.sort_by(f64::total_cmp);
    json!({ "median": times[times.len() / 2], "worst": times[times.len() - 1] })
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let folder = std::env::args().nth(1).expect("the folder of a project");
    let data = tempfile::tempdir().expect("a temporary folder");
    let core = Core::at(data.path()).expect("the core opens");
    let before = memory();

    let start = Instant::now();
    let open = json!({ "cmd": "open_project", "path": &folder });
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

    let git = git(&core, &project, Path::new(&folder)).await;

    let result = json!({
        "open_ms": open_ms,
        // By then all files are listed too.
        "watching_ms": watching_ms,
        "memory_extra_mb": memory_extra_mb,
        "list_root_ms": list_root_ms,
        "list_5000_ms": list_5000_ms,
        "find_ms": find_ms,
        "find_one_letter_ms": find_one_letter_ms,
        "git": git,
        "search": { "rare": rare, "common": common, "none": none },
    });
    println!("{result:#}");
}
