//! Notifications système (voir `src/notify.ts` côté front, et GLOSSARY.md, « Notification
//! système »).
//!
//! Sous Windows, elles sont envoyées directement par WinRT : `tauri-plugin-notification` ne
//! suit pas le clic, et Windows ne relance pas l'exécutable à sa place. Un clic ramène la
//! fenêtre principale au premier plan et émet `EVT_CLICKED`. Ailleurs, le plugin les envoie,
//! sans retour du clic.

use tauri::{AppHandle, Manager};

/// Clic sur une notification liée à une conversation (contenu : son identifiant).
#[cfg(windows)]
const EVT_CLICKED: &str = "system-notification-clicked";

/// Envoie une notification système, liée ou non à une conversation. Renvoie `true` si un clic
/// dessus sera signalé par `EVT_CLICKED`.
#[tauri::command(async)]
pub fn notify_system(app: AppHandle, title: String, body: String, session_id: Option<String>) -> Result<bool, String> {
    show(app, &title, &body, session_id)
}

/// Fenêtre principale au premier plan, restaurée si elle était réduite.
pub fn focus_main_window(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else { return };
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
}

#[cfg(windows)]
fn show(app: AppHandle, title: &str, body: &str, session_id: Option<String>) -> Result<bool, String> {
    use tauri::Emitter;
    use tauri_winrt_notification::Toast;

    // L'identifiant de l'app n'est connu de Windows qu'une fois l'app installée.
    let app_id = if cfg!(debug_assertions) { Toast::POWERSHELL_APP_ID.to_string() } else { app.config().identifier.clone() };
    Toast::new(&app_id)
        .title(title)
        .text1(body)
        .sound(None)
        .on_activated(move |_| {
            focus_main_window(&app);
            if let Some(id) = &session_id {
                let _ = app.emit_to("main", EVT_CLICKED, id);
            }
            Ok(())
        })
        .show()
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(not(windows))]
fn show(app: AppHandle, title: &str, body: &str, _session_id: Option<String>) -> Result<bool, String> {
    use tauri_plugin_notification::NotificationExt;

    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())?;
    Ok(false)
}
