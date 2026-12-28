//! The test must not put anything in the person's real trash, so it has a home folder of its own.
#![cfg(target_os = "linux")]

mod common;

use std::fs;

use common::{alone, open};
use serde_json::json;

#[tokio::test]
async fn a_deleted_file_lands_in_the_trash() {
    let Some(home) = alone("a_deleted_file_lands_in_the_trash", |_, _| {}) else {
        return;
    };
    let root = home.join("shop");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/a.ts"), "text").unwrap();
    let (core, project) = open(&home).await;
    for path in ["src/a.ts", "src"] {
        let delete = json!({ "cmd": "delete_entry", "project": project, "path": path });
        core.call(delete).await.unwrap();
        assert!(!root.join(path).exists());
    }
    let trash = home.join("share/Trash/files");
    assert_eq!(fs::read_to_string(trash.join("a.ts")).unwrap(), "text");
    assert!(trash.join("src").is_dir());
}
