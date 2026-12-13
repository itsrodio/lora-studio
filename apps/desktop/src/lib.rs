mod backend;

use backend::{BackendManager, BackendStatus};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, State, WindowEvent,
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const APP_CLOSE_REQUESTED_EVENT: &str = "app-close-requested";

#[derive(Clone, Default)]
struct CloseGuardState {
    ready: Arc<AtomicBool>,
}

fn restore_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn register_close_guard(state: State<'_, CloseGuardState>) {
    state.ready.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn get_backend_status(manager: State<'_, BackendManager>) -> BackendStatus {
    manager.current_status()
}

#[tauri::command]
fn restart_backend(app: AppHandle, manager: State<'_, BackendManager>) -> BackendStatus {
    manager.start_async(app);
    manager.current_status()
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[tauri::command]
fn show_main_window(app: AppHandle) {
    restore_main_window(&app);
}

#[tauri::command]
async fn confirm_exit(app: AppHandle, manager: State<'_, BackendManager>) -> Result<(), String> {
    let mgr = manager.inner().clone();
    let _ = tauri::async_runtime::spawn_blocking(move || mgr.shutdown()).await;
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn restart_app(app: AppHandle, manager: State<'_, BackendManager>) -> Result<(), String> {
    let mgr = manager.inner().clone();
    let _ = tauri::async_runtime::spawn_blocking(move || mgr.shutdown()).await;
    app.restart();
}

pub fn run() {
    let manager = BackendManager::new();
    let close_guard = CloseGuardState::default();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(manager.clone())
        .manage(close_guard.clone())
        .invoke_handler(tauri::generate_handler![
            register_close_guard,
            get_backend_status,
            restart_backend,
            hide_to_tray,
            show_main_window,
            confirm_exit,
            restart_app
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let open_item = MenuItemBuilder::with_id("open", "Open LoRA Studio").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit LoRA Studio").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .items(&[&open_item, &quit_item])
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("LoRA Studio")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => restore_main_window(app),
                    "quit" => {
                        let guard_ready =
                            app.state::<CloseGuardState>().ready.load(Ordering::SeqCst);
                        if !guard_ready || app.emit(APP_CLOSE_REQUESTED_EVENT, "tray").is_err() {
                            app.state::<BackendManager>().shutdown();
                            app.exit(0);
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        restore_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder.build(app)?;

            let backend_manager = app.state::<BackendManager>().inner().clone();
            backend_manager.start_async(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let guard_ready = window
                    .app_handle()
                    .state::<CloseGuardState>()
                    .ready
                    .load(Ordering::SeqCst);
                if guard_ready && window.emit(APP_CLOSE_REQUESTED_EVENT, "window").is_ok() {
                    api.prevent_close();
                } else {
                    window.app_handle().state::<BackendManager>().shutdown();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            manager.shutdown();
        }
    });
}
