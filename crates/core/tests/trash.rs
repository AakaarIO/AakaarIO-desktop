//! Alone in its file because it needs a home folder of its own: the test must not put
//! anything in the person's real trash.
#![cfg(target_os = "linux")]

use std::fs;
use std::process::Command;

use aakaar_core::Core;
use serde_json::json;

const HOME: &str = "AAKAAR_TEST_HOME";

#[tokio::test]
async fn a_deleted_file_lands_in_the_trash() {
    let Some(home) = std::env::var_os(HOME).map(std::path::PathBuf::from) else {
        // Runs itself again, with the home folder that the trash belongs to replaced.
        let home = tempfile::tempdir().unwrap();
        let again = Command::new(std::env::current_exe().unwrap())
            .env(HOME, home.path())
            .env("HOME", home.path())
            .env("XDG_DATA_HOME", home.path().join("data"))
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&again.stdout);
        assert!(
            again.status.success() && text.contains("1 passed"),
            "{text}"
        );
        return;
    };
    let root = home.join("project");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/a.ts"), "text").unwrap();
    let core = Core::at(&home.join("app")).unwrap();
    let open = json!({ "cmd": "open_project", "path": root.display().to_string() });
    let project = core.call(open).await.unwrap()["id"].clone();
    for path in ["src/a.ts", "src"] {
        let delete = json!({ "cmd": "delete_entry", "project": project, "path": path });
        core.call(delete).await.unwrap();
        assert!(!root.join(path).exists());
    }
    let trash = home.join("data/Trash/files");
    assert_eq!(fs::read_to_string(trash.join("a.ts")).unwrap(), "text");
    assert!(trash.join("src").is_dir());
}
