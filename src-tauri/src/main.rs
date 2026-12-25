//! The window. It forwards commands and streams to the core and does nothing else.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, PoisonError};

use aakaar_core::{Core, Subscription};
use aakaar_protocol::{Request, Stream};
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, State};

#[derive(Default)]
struct Subscriptions {
    next_id: AtomicU32,
    active: Mutex<HashMap<u32, Subscription>>,
}

impl Subscriptions {
    fn with<T>(&self, f: impl FnOnce(&mut HashMap<u32, Subscription>) -> T) -> T {
        f(&mut self.active.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

#[tauri::command]
async fn call(core: State<'_, Core>, request: Request) -> Result<Value, String> {
    core.handle(request)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn subscribe(
    core: State<'_, Core>,
    subscriptions: State<'_, Subscriptions>,
    stream: Stream,
    channel: Channel<Value>,
) -> Result<u32, String> {
    let subscription = core.subscribe(stream, move |event| {
        let _ = channel.send(event);
    });
    let id = subscriptions.next_id.fetch_add(1, Ordering::Relaxed);
    subscriptions.with(|active| active.insert(id, subscription));
    Ok(id)
}

#[tauri::command]
async fn unsubscribe(subscriptions: State<'_, Subscriptions>, id: u32) -> Result<(), String> {
    subscriptions.with(|active| active.remove(&id));
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(Subscriptions::default())
        .setup(|app| {
            app.manage(Core::open_default()?);
            Ok(())
        })
        .on_page_load(|webview, payload| {
            // A reloaded page cannot unsubscribe from what the old one started.
            if payload.event() == PageLoadEvent::Started {
                webview.state::<Subscriptions>().with(HashMap::clear);
            }
        })
        .invoke_handler(tauri::generate_handler![call, subscribe, unsubscribe])
        .run(tauri::generate_context!())
        .expect("failed to start the app window");
}
