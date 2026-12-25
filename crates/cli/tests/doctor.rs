use std::process::Command;

fn doctor(data_dir: &std::path::Path) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_aakaar"))
        .arg("doctor")
        .env("AAKAAR_DATA_DIR", data_dir)
        .output()
        .unwrap()
}

#[test]
fn doctor_passes_on_a_fresh_folder() {
    let dir = tempfile::tempdir().unwrap();
    let output = doctor(&dir.path().join("data"));
    assert!(output.status.success());
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(text.contains("database  ok"), "{text}");
}

#[test]
fn doctor_fails_on_a_broken_database() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("app.db"), "not a database, just some text").unwrap();
    assert!(!doctor(dir.path()).status.success());
}
