//! The microphone, for the page's voice conversation (`public/voice.js`, ADR 328). The page asks the window for
//! `navigator.mediaDevices.getUserMedia`; what each engine needs from the app before it answers:
//!
//! - **macOS:** the bundle's `Info.plist` names a reason (`NSMicrophoneUsageDescription`) and the entitlements file
//!   holds `com.apple.security.device.audio-input`; without the key WebKit gives the page no `navigator.mediaDevices`
//!   at all. The system then asks once, and the request below is what WebKit asks the app before that.
//! - **Linux (WebKitGTK):** `enable-media-stream` is off by default, and a request nobody answers is denied.
//! - **Windows (WebView2):** a request nobody answers is asked of the person by WebView2.
//!
//! The app answers for the microphone, and only for a page of the front door the window is signed in to: a page of
//! another site never shows in a window of the app (`route::left_door`), and a camera, a location or a
//! notification is left to the engine's own default.

use crate::{route, App};
use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::{Manager, Webview, Wry};

/// What to answer when `shown` asks for `kind`: yes for the microphone of this botdot's own page, the engine's own
/// default for all else.
fn answer(door: Option<&tauri::Url>, shown: Option<&tauri::Url>, kind: &PermissionKind) -> PermissionResponse {
    match (door, shown, kind) {
        (Some(door), Some(shown), PermissionKind::Microphone) if route::shows_in_app(door, shown) => PermissionResponse::Allow,
        _ => PermissionResponse::Default,
    }
}

/// The handler of every window of the app (`guarded`).
pub fn request(webview: Webview<Wry>, kind: PermissionKind) -> PermissionResponse {
    let door = webview.app_handle().state::<App>().door();
    answer(door.as_ref(), webview.url().ok().as_ref(), &kind)
}

/// WebKitGTK does not offer `getUserMedia` to a page until the window's settings say so.
#[cfg(target_os = "linux")]
pub fn enable(window: &tauri::WebviewWindow<Wry>) {
    use webkit2gtk::{SettingsExt, WebViewExt};
    let _ = window.with_webview(|webview| {
        if let Some(settings) = webview.inner().settings() {
            settings.set_enable_media_stream(true);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::Url;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn the_microphone_is_allowed_for_the_front_doors_own_page_only() {
        let door = url("https://botdot.example.com/");
        let own = url("https://botdot.example.com/chat/b1");
        let other = url("https://elsewhere.example.com/");
        assert_eq!(answer(Some(&door), Some(&own), &PermissionKind::Microphone), PermissionResponse::Allow);
        assert_eq!(answer(Some(&door), Some(&other), &PermissionKind::Microphone), PermissionResponse::Default);
        assert_eq!(answer(Some(&door), None, &PermissionKind::Microphone), PermissionResponse::Default);
        // Not signed in to a door yet: the app's own screen asks for nothing.
        assert_eq!(answer(None, Some(&own), &PermissionKind::Microphone), PermissionResponse::Default);
    }

    #[test]
    fn nothing_but_the_microphone_is_allowed() {
        let door = url("https://botdot.example.com/");
        for kind in [PermissionKind::Camera, PermissionKind::Geolocation, PermissionKind::Notifications, PermissionKind::DisplayCapture, PermissionKind::Other] {
            assert_eq!(answer(Some(&door), Some(&door), &kind), PermissionResponse::Default);
        }
    }
}
