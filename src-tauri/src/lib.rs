//! Desktop shell for Lara.
//!
//! Deliberately thin: all financial logic lives in the shared TypeScript
//! frontend (and, from Phase 2, the hosted backend), so the same code can run
//! as a website. The shell only hosts the WebView with a strict CSP and grants
//! only one extra permission: opening https:// links in your default browser
//! (used for the bank's consent page - see capabilities/default.json).

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running Lara");
}
