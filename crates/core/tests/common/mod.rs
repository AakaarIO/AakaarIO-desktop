//! What several test files need.

use std::path::{Path, PathBuf};
use std::process::Command;

use aakaar_core::Core;
use serde_json::{Value, json};

const HOME: &str = "AAKAAR_TEST_HOME";

/// Runs the test that calls it once more, alone and with a home folder of its own: never the
/// person's. Returns that folder there, and None here. `set` prepares the process.
pub fn alone(test: &str, set: impl Fn(&mut Command, &Path)) -> Option<PathBuf> {
    if let Some(home) = std::env::var_os(HOME) {
        return Some(home.into());
    }
    let home = tempfile::tempdir().unwrap();
    let mut again = Command::new(std::env::current_exe().unwrap());
    again
        .args([test, "--exact"])
        .env(HOME, home.path())
        .env("HOME", home.path())
        .env("XDG_DATA_HOME", home.path().join("share"));
    set(&mut again, home.path());
    let again = again.output().unwrap();
    let text = String::from_utf8_lossy(&again.stdout);
    let passed = again.status.success() && text.contains("1 passed");
    assert!(passed, "{text}{}", String::from_utf8_lossy(&again.stderr));
    None
}

/// A core with the project "shop" open.
pub async fn open(home: &Path) -> (Core, Value) {
    let root = home.join("shop");
    std::fs::create_dir_all(&root).unwrap();
    let core = Core::at(&home.join("data")).unwrap();
    let project = json!({ "cmd": "open_project", "path": root.display().to_string() });
    let project = core.call(project).await.unwrap()["id"].clone();
    (core, project)
}
