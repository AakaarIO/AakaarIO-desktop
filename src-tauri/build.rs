fn main() {
    // Naming the commands here makes them subject to capabilities; without it Tauri allows
    // an app's own commands from every window.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "call",
            "subscribe",
            "unsubscribe",
            "pick_folder",
            "open_website",
        ]),
    ))
    .expect("failed to run the Tauri build script");
}
