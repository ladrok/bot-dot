// The app: a window onto a front door's web page (ADR 137), on Windows, the Mac and Linux (ADR 170). The one screen of
// its own, ui/, asks for an address; the tray icon's menu (the menu bar's on the Mac) holds the rest.

mod address;
mod catcher;
#[cfg(target_os = "macos")]
mod dialogs;
mod feed;
#[cfg(target_os = "macos")]
mod gpu;
mod handoff;
mod keep;
#[cfg(local)]
mod local;
mod menu;
mod microphone;
mod notify;
mod route;
mod update;

use handoff::Waiting;
use keep::Kept;
use menu::Asked;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tauri::webview::{cookie::Cookie, NewWindowResponse, PageLoadEvent};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri::WindowEvent;
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_deep_link::DeepLinkExt;
#[cfg(local)]
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

/// How a start at login starts: in the tray, with no window.
const HIDDEN: &str = "--hidden";
/// The seconds a VM's front door has to answer once the VM is up.
#[cfg(local)]
const WAKE_TRIES: u32 = 60;

struct App {
    file: PathBuf,
    /// What the file holds.
    kept: Mutex<Kept>,
    /// The address of the app's own screen.
    screen: Mutex<Option<Url>>,
    /// The front door the window is on, once signed in.
    door: Mutex<Option<Url>>,
    /// Numbers the windows of the front door's own links.
    windows: AtomicUsize,
    /// A sign-in waiting in the browser.
    waiting: Mutex<Waiting>,
    /// The ChatGPT sign-in whose redirect the app catches (`catch_sign_in`): setting it ends the listening.
    catching: Mutex<Option<Arc<AtomicBool>>>,
    /// The feeds followed, one for each address with a session: its session's cookie and its number. A feed whose
    /// number is no longer here stops.
    feeds: Mutex<HashMap<String, (String, u64)>>,
    feed_numbers: AtomicU64,
    /// The botdot on this computer is being set up.
    setting_up: AtomicBool,
    /// The botdot on this computer is being removed.
    removing: AtomicBool,
    /// The window's GPU process, to notice WebKit replacing it.
    #[cfg(target_os = "macos")]
    gpu: gpu::Watch,
}

impl App {
    fn door(&self) -> Option<Url> {
        self.door.lock().unwrap().clone()
    }

    /// A change to what is kept, written at once.
    fn keep<T>(&self, change: impl FnOnce(&mut Kept) -> T) -> std::io::Result<T> {
        let mut kept = self.kept.lock().unwrap();
        let result = change(&mut kept);
        keep::save(&self.file, &kept)?;
        Ok(result)
    }
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn bring_forward(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    #[cfg(target_os = "macos")]
    gpu::check(app);
}

// The feed of every address with a session, for its notifications (ADR 138), and of no other: asked again whenever
// a session starts or ends, or an address goes.
fn follow_feeds(app: &AppHandle) {
    let state = app.state::<App>();
    let sessions: HashMap<String, String> = state.kept.lock().unwrap().botdots.iter().filter_map(|b| Some((b.address.clone(), b.cookie.clone()?))).collect();
    let mut feeds = state.feeds.lock().unwrap();
    for address in feeds.keys().filter(|a| !sessions.contains_key(*a)).cloned().collect::<Vec<_>>() {
        feeds.remove(&address);
        notify::remove_all_of(&address);
    }
    for (address, cookie) in sessions {
        if feeds.get(&address).is_some_and(|(followed, _)| *followed == cookie) {
            continue;
        }
        let Some(url) = address::parse(&address) else { continue };
        let number = state.feed_numbers.fetch_add(1, Ordering::SeqCst);
        feeds.insert(address.clone(), (cookie.clone(), number));
        let (alive, on, of) = (app.clone(), app.clone(), address.clone());
        feed::follow(
            url,
            feed::cookie_of(&cookie).to_string(),
            move || alive.state::<App>().feeds.lock().unwrap().get(&of).is_some_and(|(_, n)| *n == number),
            move |said| match said {
                feed::Said::Notification(notice) if !shown_in_front(&on, &address) => notify::show(&address, &notice),
                feed::Said::Notification(_) => {}
                feed::Said::Closed(tag) => notify::remove(&address, &tag),
            },
        );
    }
}

// A window of the app in front, on this botdot: what would ring shows there already.
fn shown_in_front(app: &AppHandle, address: &str) -> bool {
    let on_it = app.state::<App>().door().is_some_and(|door| door.as_str() == address);
    on_it && app.webview_windows().values().any(|w| w.is_focused().unwrap_or(false) && w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
}

// A click on a notification: the window comes forward on its botdot, and the page opens the target as on a push's
// tap. Another botdot than the one shown is entered on the target's own page.
fn open_target(app: &AppHandle, address: &str, target: &str) {
    bring_forward(app);
    let state = app.state::<App>();
    let Some(window) = main_window(app) else { return };
    if state.door().is_some_and(|door| door.as_str() == address) {
        let target = serde_json::to_string(target).unwrap_or_default();
        let _ = window.eval(format!("postMessage({{ type: 'open', target: {target} }}, location.origin)"));
        return;
    }
    let cookie = state.kept.lock().unwrap().get(address).and_then(|b| b.cookie.clone());
    let (Some(url), Some(cookie)) = (address::parse(address), cookie) else { return };
    state.waiting.lock().unwrap().cancel();
    let _ = state.keep(|kept| kept.choose(address));
    refresh_menus(app);
    let mut page = url.clone();
    page.set_fragment(Some(&route::fragment_of(target)));
    // The cookie off the main thread: there it deadlocks on Windows.
    let app = app.clone();
    tauri::async_runtime::spawn(async move { enter_at(&app, &url, &cookie, page) });
}

fn open_in_browser(app: &AppHandle, url: &Url) {
    let _ = app.opener().open_url(url.as_str(), None::<&str>);
    if catcher::is_sign_in(url) {
        catch_sign_in(app);
    }
}

// A ChatGPT plan sign-in on a server that is not on this computer (ADR 346): the browser it was just opened in is on this
// computer, and OpenAI sends it back to a loopback address that nothing answers. The app answers it for the one request,
// while the server still waits for it, and says so to the front door, so that the page waits instead of asking for the
// address. Where the port is busy it says nothing, and the page asks.
fn catch_sign_in(app: &AppHandle) {
    let state = app.state::<App>();
    let Some(door) = state.door() else { return };
    let Some(cookie) = state.kept.lock().unwrap().get(door.as_str()).and_then(|b| b.cookie.clone()) else { return };
    let cookie = feed::cookie_of(&cookie).to_string();
    let stop = Arc::new(AtomicBool::new(false));
    // A newer sign-in takes the place of the one before.
    if let Some(before) = state.catching.lock().unwrap().replace(stop.clone()) {
        before.store(true, Ordering::SeqCst);
    }
    std::thread::spawn(move || {
        let words = catcher::words();
        if catcher::pending(&door, &cookie) != Some(true) {
            return;
        }
        let bound = (0..20).find_map(|_| catcher::bind(catcher::PORT).ok().or_else(|| { std::thread::sleep(std::time::Duration::from_millis(50)); None }));
        let Some(listener) = bound else {
            catcher::tell(&door, &cookie, false);
            return;
        };
        catcher::tell(&door, &cookie, true);
        // The listening goes when the owner cancels the attempt, or it ends, in the page.
        let over = Arc::new(AtomicBool::new(false));
        let watch = (stop.clone(), over.clone(), door.clone(), cookie.clone());
        std::thread::spawn(move || {
            let (stop, over, door, cookie) = watch;
            while !over.load(Ordering::SeqCst) {
                for _ in 0..50 {
                    std::thread::sleep(std::time::Duration::from_millis(100));
                    if over.load(Ordering::SeqCst) {
                        return;
                    }
                }
                if catcher::pending(&door, &cookie) == Some(false) {
                    stop.store(true, Ordering::SeqCst);
                }
            }
        });
        let ended = catcher::run(listener, catcher::ATTEMPT, &stop, &|address| catcher::paste(&door, &cookie, address, words), words);
        over.store(true, Ordering::SeqCst);
        // A request that did not finish the sign-in, or none in time: the page asks for the address.
        if ended != catcher::Ended::Cancelled {
            catcher::tell(&door, &cookie, false);
        }
    });
}

// The cookie, for this address and no other, then the page.
fn enter(app: &AppHandle, address: &Url, set_cookie: &str) -> Option<()> {
    enter_at(app, address, set_cookie, address.clone())
}

fn enter_at(app: &AppHandle, address: &Url, set_cookie: &str, page: Url) -> Option<()> {
    let window = main_window(app)?;
    let mut cookie = Cookie::parse(set_cookie.to_string()).ok()?;
    cookie.set_domain(address.host_str()?.to_string());
    window.set_cookie(cookie).ok()?;
    *app.state::<App>().door.lock().unwrap() = Some(address.clone());
    window.navigate(page).ok()
}

// The session is over: its cookie goes, here and in the window, the windows of its links close, and the app's screen
// comes back with the address.
fn session_over(app: &AppHandle, door: &Url) {
    if let Some(catching) = app.state::<App>().catching.lock().unwrap().take() {
        catching.store(true, Ordering::SeqCst);
    }
    let _ = app.state::<App>().keep(|kept| kept.session_over(door.as_str()));
    follow_feeds(app);
    forget_cookies(app, door);
    to_screen(app, false);
}

// All cookies and not cookies_for_url: that one finds nothing for an address that is a number, as 127.0.0.1.
fn forget_cookies(app: &AppHandle, door: &Url) {
    if let Some(window) = main_window(app) {
        for cookie in window.cookies().unwrap_or_default() {
            if cookie.domain() == door.host_str() {
                let _ = window.delete_cookie(cookie);
            }
        }
    }
}

// Off the front door, to the app's screen: it enters the botdot shown now, or asks for a new address when `adding`.
// The windows of the front door's links close with it.
fn to_screen(app: &AppHandle, adding: bool) {
    let state = app.state::<App>();
    state.waiting.lock().unwrap().cancel();
    *state.door.lock().unwrap() = None;
    for (label, window) in app.webview_windows() {
        if label != "main" {
            let _ = window.close();
        }
    }
    let screen = state.screen.lock().unwrap().clone();
    if let (Some(window), Some(mut screen)) = (main_window(app), screen) {
        screen.set_query(adding.then_some("add"));
        let _ = window.navigate(screen);
    }
}

// The menus again, after the list, "Open at login" or the system's notification setting changed.
fn refresh_menus(app: &AppHandle) {
    let shown = menu::Shown { login: app.autolaunch().is_enabled().unwrap_or(false), notifications_off: notify::off() };
    let state = app.state::<App>();
    let kept = state.kept.lock().unwrap();
    if let (Some(tray), Ok(menu)) = (app.tray_by_id("tray"), menu::tray(app, &kept, shown)) {
        let _ = tray.set_menu(Some(menu));
    }
    #[cfg(target_os = "macos")]
    if let Ok(menu) = menu::app_menu(app, &kept, shown) {
        let _ = app.set_menu(menu);
    }
}

fn on_menu(app: &AppHandle, id: &str) {
    match menu::asked(id) {
        Asked::Show(address) => {
            bring_forward(app);
            // The one already in the window stays as it is.
            if app.state::<App>().door().is_none_or(|door| door.as_str() != address) {
                let _ = app.state::<App>().keep(|kept| kept.choose(&address));
                to_screen(app, false);
            }
        }
        Asked::Add => {
            bring_forward(app);
            to_screen(app, true);
        }
        Asked::Remove => {
            let state = app.state::<App>();
            let current = state.kept.lock().unwrap().current().map(|b| b.address.clone());
            if let Some(address) = current {
                let _ = state.keep(|kept| kept.remove(&address));
                follow_feeds(app);
                to_screen(app, false);
                // The cookies off the main thread: there they deadlock on Windows, and the window stays black.
                if let Some(url) = address::parse(&address) {
                    let app = app.clone();
                    std::thread::spawn(move || forget_cookies(&app, &url));
                }
            }
        }
        #[cfg(local)]
        Asked::UpdateLocal => update_local(app),
        #[cfg(local)]
        Asked::RemoveLocal => remove_local(app),
        #[cfg(not(local))]
        Asked::UpdateLocal | Asked::RemoveLocal => {}
        Asked::Login => {
            let autolaunch = app.autolaunch();
            let _ = if autolaunch.is_enabled().unwrap_or(false) { autolaunch.disable() } else { autolaunch.enable() };
        }
        Asked::Notifications => {
            if let Some(settings) = notify::settings(&app.config().identifier) {
                let _ = app.opener().open_url(settings, None::<&str>);
            }
        }
        Asked::Quit => app.exit(0),
        Asked::Other => return,
    }
    refresh_menus(app);
}

// Every window of the app: where its page may go.
fn guarded<'a>(app: &AppHandle, builder: WebviewWindowBuilder<'a, Wry, AppHandle>) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let (on_load, on_new_window) = (app.clone(), app.clone());
    // The page's own drag and drop (a bot's key to another place, a file onto a chat): Tauri's handler, on by
    // default, takes every drag for itself on macOS and Windows, and the page never sees it.
    let builder = builder.disable_drag_drop_handler();
    builder
        .on_permission_request(microphone::request)
        .on_page_load(move |window, load| {
            let Some(door) = on_load.state::<App>().door() else { return };
            if load.event() != PageLoadEvent::Started {
                return;
            }
            if route::session_over(&door, load.url()) {
                let app = on_load.clone();
                tauri::async_runtime::spawn(async move { session_over(&app, &door) });
            } else if route::left_door(&door, load.url()) {
                open_in_browser(&on_load, load.url());
                let _ = if window.label() == "main" { window.eval("history.back()") } else { window.close() };
            } else if window.label() != "main" && route::shows_in_app(&door, load.url()) {
                // A window opened blank, hidden until its page is one of this botdot's own (`new_window`). Never the
                // main window, which stays in the tray when the app starts hidden.
                let _ = window.show();
            }
        })
        .on_new_window(move |to, features| {
            let Some(door) = on_new_window.state::<App>().door() else { return NewWindowResponse::Deny };
            match route::new_window(&door, &to) {
                route::Window::OfTheApp => {
                    let number = on_new_window.state::<App>().windows.fetch_add(1, Ordering::Relaxed);
                    let blank = route::opens_blank(&to);
                    let builder = WebviewWindowBuilder::new(&on_new_window, format!("page-{number}"), WebviewUrl::External(to)).title("botdot");
                    let builder = builder.window_features(features);
                    // `window.open('about:blank')` on a press, given its address once botdot answers (a sign-in page
                    // of an app, a Google Doc): hidden until then, so another site goes to the browser with no empty
                    // window of the app in between, and a page that never gets an address shows nothing.
                    let builder = builder.visible(!blank);
                    match guarded(&on_new_window, builder).build() {
                        Ok(window) => {
                            #[cfg(target_os = "linux")]
                            microphone::enable(&window);
                            #[cfg(target_os = "macos")]
                            dialogs::add(&window);
                            NewWindowResponse::Create { window }
                        }
                        Err(_) => NewWindowResponse::Deny,
                    }
                }
                route::Window::Browser => {
                    open_in_browser(&on_new_window, &to);
                    NewWindowResponse::Deny
                }
                route::Window::Nothing => NewWindowResponse::Deny,
            }
        })
        .on_download(|_, _| true)
}

async fn answers(address: &Url) -> bool {
    let address = address.clone();
    tauri::async_runtime::spawn_blocking(move || handoff::reachable(&address)).await.unwrap_or(false)
}

async fn reachable(app: &AppHandle, address: &Url) -> bool {
    if answers(address).await {
        return true;
    }
    #[cfg(local)]
    if wake_local(app, address).await {
        return true;
    }
    let _ = app;
    false
}

// The botdot on this computer doesn't answer: its VM is started, and given the time its front door takes to come back.
#[cfg(local)]
async fn wake_local(app: &AppHandle, address: &Url) -> bool {
    let ours = app.state::<App>().kept.lock().unwrap().local_address().as_deref() == Some(address.as_str());
    let Some(vm) = local::Vm::of(app).filter(|_| ours) else { return false };
    let address = address.clone();
    tauri::async_runtime::spawn_blocking(move || {
        vm.wake()
            && (0..WAKE_TRIES).any(|_| {
                std::thread::sleep(std::time::Duration::from_secs(1));
                handoff::reachable(&address)
            })
    })
    .await
    .unwrap_or(false)
}

// The sign-up in the browser, which ends as a sign-in does, or the sign-in when the account exists already.
#[cfg(local)]
fn local_ready(app: &AppHandle, installed: local::Installed) {
    let (Some(address), state) = (address::parse(&installed.origin), app.state::<App>()) else {
        let _ = app.emit("local-failed", Vec::<String>::new());
        return;
    };
    // The port the VM has, should the app have lost it.
    let _ = state.keep(|kept| kept.local = address.port());
    refresh_menus(app);
    match installed.sign_up.as_deref().and_then(|page| Url::parse(page).ok()) {
        Some(mut page) => {
            // The computer's user name, which the page offers as the login name (the front door makes it one).
            if let Some(user) = ["USERNAME", "USER"].iter().find_map(|k| std::env::var(k).ok()).filter(|u| !u.is_empty()) {
                page.query_pairs_mut().append_pair("name", &user);
            }
            let opened = state.waiting.lock().unwrap().start_setup(address, page, |url| open_passkey(app, url));
            let _ = app.emit("local-passkey", opened.is_ok());
        }
        None => {
            // The account exists. Leave its origin in the ordinary sign-in form for another try.
            let _ = app.emit("local-sign-in", address.as_str());
        }
    }
}

#[cfg(local)]
fn update_local(app: &AppHandle) {
    let Some(vm) = local::Vm::of(app) else { return };
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let words = menu::words();
        app.dialog().message(if vm.update() { words.updating } else { words.not_done }).show(|_| {});
    });
}

// Asked once, with what is lost. The window leaves the botdot's page first, for the app's screen, which says it is
// being removed: on Windows a window still on the page of a botdot whose VM went stayed black, even through a new start
// of the app. The VM and the launch agent go next: a botdot that didn't go stays in the app.
#[cfg(local)]
fn remove_local(app: &AppHandle) {
    let (words, asking) = (menu::words(), app.clone());
    let buttons = MessageDialogButtons::OkCancelCustom(words.remove.to_string(), words.cancel.to_string());
    asking.dialog().message(words.remove_local_asks).kind(MessageDialogKind::Warning).buttons(buttons).show({
        let app = app.clone();
        move |yes| {
            let Some(vm) = local::Vm::of(&app).filter(|_| yes) else { return };
            tauri::async_runtime::spawn_blocking(move || {
                let state = app.state::<App>();
                if state.removing.swap(true, Ordering::SeqCst) {
                    return;
                }
                screen_shown(&app);
                let address = state.kept.lock().unwrap().local_address();
                let removed = vm.remove();
                if removed {
                    let _ = state.keep(|kept| {
                        kept.local = None;
                        if let Some(address) = &address {
                            kept.remove(address);
                        }
                    });
                    follow_feeds(&app);
                    if let Some(url) = address.as_deref().and_then(address::parse) {
                        forget_cookies(&app, &url);
                    }
                }
                state.removing.store(false, Ordering::SeqCst);
                screen_shown(&app);
                if !removed {
                    app.dialog().message(words.not_done).show(|_| {});
                }
            });
        }
    });
}

// The app's screen and the menus, from a thread of the app's own, which waits until the window is on the screen.
#[cfg(local)]
fn screen_shown(app: &AppHandle) {
    let main = app.clone();
    let _ = app.run_on_main_thread(move || {
        to_screen(&main, false);
        refresh_menus(&main);
    });
    let screen = app.state::<App>().screen.lock().unwrap().clone();
    let on_screen = || main_window(app).and_then(|w| w.url().ok()).zip(screen.as_ref()).is_some_and(|(url, screen)| url.origin() == screen.origin());
    for _ in 0..50 {
        if on_screen() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

/// The button "Run botdot on this Mac" (or PC): the VM and botdot in it, from nothing or from where a setup stopped. What
/// it does comes to the screen as events, and it ends in the browser, for the passkey. A PC without WSL gets it first,
/// and carries on after the restart that follows.
#[cfg(local)]
#[tauri::command]
fn run_here(app: AppHandle) -> Result<(), &'static str> {
    let state = app.state::<App>();
    let vm = local::Vm::of(&app).ok_or("failed")?;
    let size = vm.size().ok_or("small")?;
    if state.setting_up.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    state.waiting.lock().unwrap().cancel();
    let kept = state.kept.lock().unwrap().local;
    let port = kept.unwrap_or_else(local::free_port);
    state.keep(|kept| kept.local = Some(port)).map_err(|_| "failed")?;
    refresh_menus(&app);
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let said = |line: &str| {
            let _ = app.emit("local-line", line);
        };
        let done = vm.prepare(said).map(|ready| ready.then(|| vm.set_up(&size, port, said)));
        app.state::<App>().setting_up.store(false, Ordering::SeqCst);
        match done {
            Ok(Some(Ok(installed))) => local_ready(&app, installed),
            Ok(None) => restart(&app),
            Ok(Some(Err(lines))) | Err(lines) => {
                let _ = app.emit("local-failed", lines);
            }
        }
    });
    Ok(())
}

// Said once: Windows restarts to finish WSL's install, and the app, which starts at sign-in, carries on after it.
#[cfg(local)]
fn restart(app: &AppHandle) {
    let words = menu::words();
    let _ = app.emit("local-restart", ());
    let buttons = MessageDialogButtons::OkCancelCustom(words.restart.to_string(), words.later.to_string());
    app.dialog().message(words.restart_asks).buttons(buttons).show(|now| {
        if now {
            let _ = std::process::Command::new("shutdown.exe").args(["/r", "/t", "0"]).status();
        }
    });
}

#[cfg(not(local))]
#[tauri::command]
fn run_here() -> Result<(), &'static str> {
    Err("failed")
}

/// This computer can run botdot: on Linux only with polkit and systemd (ADR 170).
#[cfg(local)]
fn can_run_here(app: &AppHandle) -> bool {
    local::Vm::of(app).is_some()
}

#[cfg(not(local))]
fn can_run_here(_: &AppHandle) -> bool {
    false
}

// WebKitGTK draws a blank window with NVIDIA's own driver unless its DMA-BUF renderer is off. Before GTK starts.
#[cfg(target_os = "linux")]
fn webkit_on_nvidia() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() && std::path::Path::new("/proc/driver/nvidia").exists() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

#[derive(Serialize, Default)]
struct Start {
    address: Option<String>,
    entering: bool,
    error: Option<&'static str>,
    /// This computer can run a botdot, and hasn't one that is set up.
    here: bool,
    /// The setup is running.
    running: bool,
    /// The botdot on this computer is being removed.
    removing: bool,
}

/// What the screen shows when it opens: the botdot shown now goes straight in with its session, unless a new address is
/// being added.
#[tauri::command]
async fn start(app: AppHandle, adding: bool) -> Start {
    let state = app.state::<App>();
    if state.removing.load(Ordering::SeqCst) {
        return Start { removing: true, ..Start::default() };
    }
    let here = can_run_here(&app) && !state.kept.lock().unwrap().has_local();
    let plain = Start { here, running: state.setting_up.load(Ordering::SeqCst), ..Start::default() };
    let current = if adding { None } else { state.kept.lock().unwrap().current().cloned() };
    let address = current.as_ref().and_then(|b| address::parse(&b.address));
    let shown = address.as_ref().map(|a| a.as_str().trim_end_matches('/').to_string());
    let (Some(address), Some(cookie)) = (address, current.and_then(|b| b.cookie)) else {
        return Start { address: shown, ..plain };
    };
    if !reachable(&app, &address).await {
        return Start { address: shown, error: Some("unreachable"), ..plain };
    }
    Start { address: shown, entering: enter(&app, &address, &cookie).is_some(), ..plain }
}

/// The button of the screen: in with the session the app has for this address, or out to the browser for a sign-in.
#[tauri::command]
async fn connect(app: AppHandle, address: String) -> Result<(), &'static str> {
    let address = address::parse(&address).ok_or("invalid")?;
    app.state::<App>().waiting.lock().unwrap().stop_waiting();
    if !reachable(&app, &address).await {
        return Err("unreachable");
    }
    let state = app.state::<App>();
    let cookie = state.kept.lock().unwrap().get(address.as_str()).and_then(|b| b.cookie.clone());
    if let Some(cookie) = cookie {
        state.waiting.lock().unwrap().cancel();
        state.keep(|kept| kept.choose(address.as_str())).map_err(|_| "failed")?;
        refresh_menus(&app);
        return enter(&app, &address, &cookie).ok_or("failed");
    }
    let mut waiting = state.waiting.lock().unwrap();
    waiting.sign_in(address, |url| open_passkey(&app, url))
}

/// From the setup screen only. The destination comes from the installer, never from the window.
#[tauri::command]
async fn retry_passkey(app: AppHandle) -> Result<(), &'static str> {
    app.state::<App>().waiting.lock().unwrap().retry(|url| open_passkey(&app, url))
}

#[tauri::command]
fn back_to_sign_in(app: AppHandle) -> Result<String, &'static str> {
    app.state::<App>().waiting.lock().unwrap().back_to_sign_in().ok_or("failed")
}

// An opener error can contain the whole sign-up URL. Only success or failure goes to the screen.
fn open_passkey(app: &AppHandle, page: &Url) -> bool {
    app.opener().open_url(page.as_str(), None::<&str>).is_ok()
}

// The browser came back with `botdot://signed-in?code=…`. A link nobody waits for is nothing. The sign-in waits on
// until a code works: a link from an older try fails without ending the newest.
fn signed_in(app: &AppHandle, link: &Url) {
    let Some(code) = handoff::code_of(link) else { return };
    let Some((address, secret)) = app.state::<App>().waiting.lock().unwrap().active() else { return };
    bring_forward(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let session = tauri::async_runtime::spawn_blocking({
            let (address, secret) = (address.clone(), secret.clone());
            move || handoff::take_session(&address, &code, &secret)
        })
        .await
        .ok()
        .flatten();
        let state = app.state::<App>();
        if !state.waiting.lock().unwrap().finish(&secret, session.is_some()) {
            return;
        }
        let Some(cookie) = session else {
            let _ = app.emit("sign-in-failed", ());
            return;
        };
        let saved = state.keep(|kept| kept.signed_in(address.as_str(), &cookie)).is_ok();
        refresh_menus(&app);
        follow_feeds(&app);
        if !saved || enter(&app, &address, &cookie).is_none() {
            let _ = app.emit("sign-in-failed", address.as_str());
        }
    });
}

// Only on a desktop: one app at a time, a start at login, the updater and the window's size and place.
fn desktop_plugins(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| bring_forward(app)))
        .plugin(tauri_plugin_autostart::Builder::new().args([HIDDEN]).build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED).with_filter(|label| label == "main").build())
}

pub fn run() {
    #[cfg(target_os = "linux")]
    webkit_on_nvidia();
    let hidden = std::env::args().any(|arg| arg == HIDDEN);
    let builder = tauri::Builder::default();
    let builder = desktop_plugins(builder);
    // A page whose process the system ended loads again.
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(gpu::process_ended);
    let app = builder
        .plugin(tauri_plugin_deep_link::init())
        // Without its script: it takes every click on a `target="_blank"` link in every page and asks the app over
        // IPC, which the front door's page may not use, so the link did nothing. Such a link goes to `on_new_window`.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![start, connect, run_here, retry_passkey, back_to_sign_in])
        .setup(move |app| {
            let handle = app.handle().clone();
            let file = app.path().app_data_dir()?.join("session.json");
            app.manage(App {
                kept: Mutex::new(keep::load(&file)),
                file,
                screen: Mutex::new(None),
                door: Mutex::new(None),
                windows: AtomicUsize::new(0),
                waiting: Mutex::new(Waiting::default()),
                catching: Mutex::new(None),
                feeds: Mutex::new(HashMap::new()),
                feed_numbers: AtomicU64::new(0),
                setting_up: AtomicBool::new(false),
                removing: AtomicBool::new(false),
                #[cfg(target_os = "macos")]
                gpu: gpu::Watch::default(),
            });
            let clicks = handle.clone();
            notify::start(&app.config().identifier, move |address, target| {
                let app = clicks.clone();
                let _ = clicks.run_on_main_thread(move || open_target(&app, &address, &target));
            }, {
                let menus = handle.clone();
                move || {
                    let app = menus.clone();
                    let _ = menus.run_on_main_thread(move || refresh_menus(&app));
                }
            });
            follow_feeds(&handle);
            #[cfg(local)]
            if app.state::<App>().kept.lock().unwrap().local.is_some() {
                if let Some(vm) = local::Vm::of(&handle) {
                    std::thread::spawn(move || vm.keep_agent());
                }
            }
            let builder = WebviewWindowBuilder::new(&handle, "main", WebviewUrl::App("index.html".into())).title("botdot").inner_size(1200.0, 800.0).min_inner_size(420.0, 500.0).visible(!hidden);
            let window = guarded(&handle, builder).build()?;
            #[cfg(target_os = "linux")]
            microphone::enable(&window);
            // Closing the window keeps the app in the tray: Quit ends it.
            let hide = window.clone();
            #[cfg(target_os = "macos")]
            let back = handle.clone();
            window.on_window_event(move |event| {
                match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = hide.hide();
                    }
                    // Back from the system's settings, perhaps: is it still off?
                    WindowEvent::Focused(true) => {
                        notify::check();
                        // A GPU process WebKit replaced meanwhile: the page would stay black.
                        #[cfg(target_os = "macos")]
                        gpu::check(&back);
                    }
                    _ => {}
                }
            });
            #[cfg(target_os = "macos")]
            {
                dialogs::add(&window);
                gpu::start(handle.clone());
            }
            *app.state::<App>().screen.lock().unwrap() = Some(window.url()?);
            update::start(handle.clone());
            // An AppImage has no package that tells the desktop it opens botdot:// links: it says so itself.
            #[cfg(target_os = "linux")]
            if std::env::var_os("APPIMAGE").is_some() {
                let _ = app.deep_link().register_all();
            }
            let links = handle.clone();
            app.deep_link().on_open_url(move |event| {
                for link in event.urls() {
                    signed_in(&links, &link);
                }
            });
            desktop_setup(app, &handle)?;
            Ok(())
        });
    let app = app.on_menu_event(|app, event| on_menu(app, event.id().as_ref()));
    let app = app
        .build(tauri::generate_context!())
        .expect("the app");
    app.run(|app, event| {
        // The Dock's icon brings back the window that was closed.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            bring_forward(app);
        }
        let _ = (app, event);
    });
}

// What only a desktop has: "Open at login", the tray and the menus, and a setup that carries on after a restart.
fn desktop_setup(app: &mut tauri::App, handle: &AppHandle) -> tauri::Result<()> {
    // "Open at login" is on from the first start of a built app, and the owner's after that.
    if cfg!(not(debug_assertions)) && !app.state::<App>().kept.lock().unwrap().login_set_up {
        let on = app.autolaunch().enable().is_ok();
        let _ = app.state::<App>().keep(|kept| kept.login_set_up = on);
    }
    let tray = TrayIconBuilder::with_id("tray").tooltip("botdot").on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
            bring_forward(tray.app_handle());
        }
    });
    let tray = match app.default_window_icon() {
        Some(icon) => tray.icon(icon.clone()),
        None => tray,
    };
    // A click shows the window on Windows, and the menu on the Mac, as the menu bar's icons do there.
    tray.show_menu_on_left_click(cfg!(target_os = "macos")).build(app)?;
    refresh_menus(handle);
    // A setup that stopped, at WSL's restart among others, carries on as the app starts at sign-in.
    #[cfg(windows)]
    if app.state::<App>().kept.lock().unwrap().setup_stopped() {
        let _ = run_here(handle.clone());
    }
    Ok(())
}
