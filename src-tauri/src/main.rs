//! The window. It forwards commands and streams to the core and does nothing else.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use aakaar_core::{Core, Event, Subscription};
use aakaar_protocol::{ErrorCode, ErrorInfo};
use serde_json::{Value, json};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewWindow};
use tauri_plugin_deep_link::DeepLinkExt;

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

/// Opens a page of the website in the person's browser. The page only names which one, so nothing
/// else can be opened this way.
#[tauri::command]
async fn open_website(
    core: State<'_, Core>,
    page: String,
    item: Option<String>,
) -> Result<(), ErrorInfo> {
    // An id of the catalog, which becomes a part of the address.
    let plain = |id: &String| {
        let fits = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
        (1..=100).contains(&id.len()) && id.chars().all(fits)
    };
    let address = match (&*page, item.filter(plain)) {
        ("asset", Some(id)) => format!("https://aakaario.com/gallery?asset={id}").into(),
        ("signup", _) => "https://aakaario.com/signup".into(),
        ("deployer", _) => "https://aakaario.com/deployer".into(),
        ("maintenance", _) => "https://aakaario.com/maintenance".into(),
        // ORION is a web app, and stays one.
        ("orion", _) => "https://aakaario.com/workspace/crm".into(),
        // The core makes the address, with what only it knows about this try.
        ("connect", _) => core.call(json!({ "cmd": "begin_sign_in" })).await?,
        _ => Value::Null,
    };
    let opened = match address.as_str() {
        Some(address) => open_in_browser(address),
        None => Err(format!("no such page: {page}")),
    };
    opened.map_err(|message| ErrorInfo {
        code: ErrorCode::Internal,
        message,
    })
}

/// Brings the window to the person, who is in another program.
fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The website ends signing in with a link that the system gives to this app.
fn follow_links(app: &tauri::App) {
    // Not in a test run: this is a setting of the person's account on the computer.
    #[cfg(any(windows, target_os = "linux"))]
    if std::env::var_os("AAKAAR_DATA_DIR").is_none() {
        let _ = app.deep_link().register_all();
    }
    let handle = app.handle().clone();
    app.deep_link().on_open_url(move |event| {
        for link in event.urls() {
            let handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                show(&handle);
                handle.state::<Core>().opened_with(link.as_str()).await;
            });
        }
    });
}

#[cfg(windows)]
fn open_in_browser(address: &str) -> Result<(), String> {
    open::that_detached(address).map_err(|error| format!("Could not open {address}: {error}"))
}

/// Elsewhere it takes a process, which has to go through the core's sandbox. Not written yet.
#[cfg(not(windows))]
fn open_in_browser(address: &str) -> Result<(), String> {
    Err(format!("Open {address} in your browser."))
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
        // A second start only shows the first, and gives it the link it was started with.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_deep_link::init())
        .manage(Streams::default())
        .setup(|app| {
            app.manage(Core::open_default()?);
            follow_links(app);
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
            pick_folder,
            open_website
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
