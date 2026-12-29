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
        // The same on Windows, where the others would be looked at as well.
        .env("USERPROFILE", home.path())
        .env_remove("HOMEDRIVE")
        .env_remove("HOMEPATH")
        .env("XDG_DATA_HOME", home.path().join("share"));
    set(&mut again, home.path());
    let again = again.output().unwrap();
    #[cfg(windows)]
    empty_trash(home.path());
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

/// Where something is now that was deleted from `path`, or None if it is not in the trash.
#[cfg(not(windows))]
#[allow(dead_code)] // Not every test file deletes something.
pub fn in_trash(home: &Path, path: &Path) -> Option<PathBuf> {
    let place = home.join("share/Trash/files").join(path.file_name()?);
    place.exists().then_some(place)
}

#[cfg(windows)]
#[allow(dead_code)]
pub fn in_trash(_home: &Path, path: &Path) -> Option<PathBuf> {
    let path = dunce::simplified(path);
    let items = trash::os_limited::list().unwrap();
    let mut ours = items
        .into_iter()
        .filter(|item| item.original_path() == path);
    ours.next().map(|item| item.id.into())
}

/// Windows has one Recycle Bin, whatever the home folder is. This takes out what the test put in,
/// and nothing else.
#[cfg(windows)]
fn empty_trash(home: &Path) {
    let home = dunce::canonicalize(home).unwrap();
    let mut items = trash::os_limited::list().unwrap();
    items.retain(|item| item.original_parent.starts_with(&home));
    if !items.is_empty() {
        trash::os_limited::purge_all(items).unwrap();
    }
}
