//! The test must not leave anything in the person's real trash: see `common::alone`.
#![cfg(any(target_os = "linux", windows))]

mod common;

use std::fs;

use common::{alone, in_trash, open};
use serde_json::json;

#[tokio::test]
async fn a_deleted_file_lands_in_the_trash() {
    let Some(home) = alone("a_deleted_file_lands_in_the_trash", |_, _| {}) else {
        return;
    };
    let root = home.join("shop");
    fs::create_dir_all(root.join("src")).unwrap();
    let root = root.canonicalize().unwrap();
    fs::write(root.join("src/a.ts"), "text").unwrap();
    let (core, project) = open(&home).await;
    for path in ["src/a.ts", "src"] {
        let delete = json!({ "cmd": "delete_entry", "project": project, "path": path });
        core.call(delete).await.unwrap();
        assert!(!root.join(path).exists());
    }
    let file = in_trash(&home, &root.join("src/a.ts")).unwrap();
    assert_eq!(fs::read_to_string(file).unwrap(), "text");
    assert!(in_trash(&home, &root.join("src")).unwrap().is_dir());
}
