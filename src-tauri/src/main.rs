//! The window. It forwards commands and streams to the core and does nothing else.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use aakaar_core::{Core, Event, Subscription};
use aakaar_protocol::{ErrorCode, ErrorInfo};
use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::webview::PageLoadEvent;
use tauri::{Manager, RunEvent, State, WebviewWindow};

/// The streams of the page that is loaded now.
#[derive(Default)]
struct Page {
    loads: u32,
    streams: HashMap<u32, Subscription>,
}

#[derive(Default)]
struct Streams(Mutex<Page>);

impl Streams {
    fn page(&self) -> MutexGuard<'_, Page> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[tauri::command]
async fn call(core: State<'_, Core>, request: Value) -> Result<Value, ErrorInfo> {
    core.call(request).await
}

#[tauri::command]
async fn subscribe(
    core: State<'_, Core>,
    streams: State<'_, Streams>,
    stream: Value,
    channel: Channel<InvokeResponseBody>,
) -> Result<u32, ErrorInfo> {
    let loads = streams.page().loads;
    let subscription = core.open(stream, move |event| {
        let _ = channel.send(match event {
            Event::Json(value) => InvokeResponseBody::Json(value.to_string()),
            Event::Bytes(bytes) => InvokeResponseBody::Raw(bytes),
        });
    });
    let subscription = subscription.await?;
    let id = subscription.id;
    let mut page = streams.page();
    if page.loads != loads {
        // The page that asked was reloaded meanwhile, so nobody would ever stop this stream.
        return Err(ErrorInfo {
            code: ErrorCode::StreamGone,
            message: "the page was reloaded".into(),
        });
    }
    page.streams.insert(id, subscription);
    Ok(id)
}

#[tauri::command]
async fn unsubscribe(streams: State<'_, Streams>, id: u32) -> Result<(), ErrorInfo> {
    let ended = streams.page().streams.remove(&id);
    drop(ended); // After the lock is released: ending a stream can take a moment.
    Ok(())
}

/// Asks for a folder with the system's dialog.
#[tauri::command]
async fn pick_folder(window: WebviewWindow) -> Option<String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_parent(&window);
    // GTK would start with a list of recent files, where no folder can be chosen.
    if let Some(home) = std::env::home_dir() {
        dialog = dialog.set_directory(home);
    }
    let folder = dialog.pick_folder().await?;
    Some(folder.path().to_string_lossy().into_owned())
}

/// Being told to stop, by the system or with Ctrl-C, is like closing the window: text is saved and
/// the shells end. If the window does not answer, the app stops without it.
#[cfg(unix)]
async fn close_on_signals(app: tauri::AppHandle) -> std::io::Result<()> {
    use tokio::signal::unix::{SignalKind, signal};
    let mut hangup = signal(SignalKind::hangup())?;
    let mut interrupt = signal(SignalKind::interrupt())?;
    let mut terminate = signal(SignalKind::terminate())?;
    tokio::select! {
        _ = hangup.recv() => {}
        _ = interrupt.recv() => {}
        _ = terminate.recv() => {}
    }
    for window in app.webview_windows().values() {
        let _ = window.close();
    }
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    app.state::<Core>().shutdown();
    std::process::exit(1);
}

/// P2-4: a customer's page in a webview of its own, over the right half of the window. No
/// capability names it, so it may run no command. As a child window it moves with the app and
/// cannot leave it.
#[cfg(all(windows, feature = "lab"))]
fn show_preview(app: &tauri::App, address: &str) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::{PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder, WindowEvent};
    let main = app.get_webview_window("main").ok_or("no window")?;
    let address: tauri::Url = address.parse()?;
    let home = address.origin();
    let preview = WebviewWindowBuilder::new(app, "preview", WebviewUrl::External(address))
        .parent_raw(main.hwnd()?)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .focused(false)
        .on_navigation(move |to| to.origin() == home)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()?;
    let place = move |size: PhysicalSize<u32>| {
        let _ = preview.set_position(PhysicalPosition::new(size.width.div_ceil(2), 0));
        let _ = preview.set_size(PhysicalSize::new(size.width / 2, size.height));
    };
    place(main.inner_size()?);
    main.on_window_event(move |event| {
        if let WindowEvent::Resized(size) = event {
            place(*size);
        }
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(Streams::default())
        .setup(|app| {
            app.manage(Core::open_default()?);
            #[cfg(unix)]
            tauri::async_runtime::spawn(close_on_signals(app.handle().clone()));
            #[cfg(all(windows, feature = "lab"))]
            if let Ok(address) = std::env::var("AAKAAR_LAB_PREVIEW") {
                show_preview(app, &address)?;
            }
            Ok(())
        })
        .on_page_load(|webview, payload| {
            // A reloaded page cannot unsubscribe from what the old one started.
            if webview.label() == "main" && payload.event() == PageLoadEvent::Started {
                let streams = webview.state::<Streams>();
                let mut page = streams.page();
                page.loads += 1;
                page.streams.clear();
            }
        })
        .invoke_handler(tauri::generate_handler![
            call,
            subscribe,
            unsubscribe,
            pick_folder
        ])
        .build(tauri::generate_context!())
        .expect("failed to start the app window")
        .run(|app, event| {
            if let RunEvent::Exit = event
                && let Some(core) = app.try_state::<Core>()
            {
                app.state::<Streams>().page().streams.clear();
                core.shutdown();
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_window_and_the_core_have_one_identity() {
        let config = include_str!("../tauri.conf.json");
        let config: serde_json::Value = serde_json::from_str(config).unwrap();
        assert_eq!(config["identifier"], aakaar_core::APP_ID);
    }

    /// Until the page has painted, the window on Windows shows the page's colour. Not elsewhere:
    /// WebKitGTK gives the colour to every frame, also to a customer's page in the preview.
    #[test]
    fn only_the_window_on_windows_has_the_colour_of_the_page() {
        let window = |config: &str| {
            let config: serde_json::Value = serde_json::from_str(config).unwrap();
            config["app"]["windows"][0].clone()
        };
        let everywhere = window(include_str!("../tauri.conf.json"));
        let mut on_windows = window(include_str!("../tauri.windows.conf.json"));
        let color = on_windows
            .as_object_mut()
            .unwrap()
            .remove("backgroundColor");
        assert_eq!(
            on_windows, everywhere,
            "the list of windows is replaced, not merged"
        );
        let page = include_str!("../../src/styles/tokens.css")
            .lines()
            .find_map(|line| line.trim().strip_prefix("--c-bg:"))
            .map(|value| value.split(';').next().unwrap().trim());
        assert_eq!(color.unwrap().as_str(), page);
    }
}
