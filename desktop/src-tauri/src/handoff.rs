//! The front door's browser hand-off (docs/api.md): the secret, the page, and the code that comes back.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use sha2::{Digest, Sha256};
use tauri::Url;
use ureq::tls::{RootCerts, TlsConfig};

/// The app the front door makes the session for (docs/api.md).
const APP: &str = "desktop";

/// Keep the installer's one-use sign-up page in native memory. Only the origin can go to the form.
struct Setup {
    address: Url,
    page: Url,
}

#[derive(Default)]
pub struct Waiting {
    setup: Option<Setup>,
    active: Option<(Url, Secret)>,
}

impl Waiting {
    pub fn start_setup(&mut self, address: Url, page: Url, open: impl FnOnce(&Url) -> bool) -> Result<(), &'static str> {
        self.setup = Some(Setup { address, page });
        self.retry(open)
    }

    pub fn retry(&mut self, open: impl FnOnce(&Url) -> bool) -> Result<(), &'static str> {
        let setup = self.setup.as_ref().ok_or("failed")?;
        self.open(setup.address.clone(), Some(setup.page.clone()), open)
    }

    /// The browser might already have made the account. Stop waiting before showing the sign-in form.
    pub fn back_to_sign_in(&mut self) -> Option<String> {
        let origin = self.setup.as_ref()?.address.to_string();
        self.stop_waiting();
        Some(origin)
    }

    pub fn sign_in(&mut self, address: Url, open: impl FnOnce(&Url) -> bool) -> Result<(), &'static str> {
        self.open(address, None, open)
    }

    fn open(&mut self, address: Url, sign_up: Option<Url>, open: impl FnOnce(&Url) -> bool) -> Result<(), &'static str> {
        self.stop_waiting();
        let secret = Secret::new();
        let page = match sign_up {
            Some(page) => secret.on(page),
            None => secret.page(&address),
        };
        if !open(&page) {
            return Err("browser");
        }
        self.active = Some((address, secret));
        Ok(())
    }

    /// A new attempt replaces the secret but can still go back to the same setup.
    pub fn stop_waiting(&mut self) {
        self.active = None;
    }

    /// The exchange runs outside the lock. Only the same attempt may use its answer, and a session
    /// claims it before any cookie is saved or the window moves. A wrong code doesn't spend the attempt.
    pub fn finish(&mut self, secret: &Secret, success: bool) -> bool {
        if self.active.as_ref().is_none_or(|(_, current)| current.verifier != secret.verifier) {
            return false;
        }
        if success {
            self.cancel();
        }
        true
    }

    /// Leaving this screen also forgets the setup key.
    pub fn cancel(&mut self) {
        *self = Self::default();
    }

    pub fn active(&self) -> Option<(Url, Secret)> {
        self.active.clone()
    }
}

/// Forgotten once its code has brought a session.
#[derive(Clone)]
pub struct Secret {
    verifier: String,
}

impl Secret {
    pub fn new() -> Self {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).expect("the system's random numbers");
        Self { verifier: BASE64.encode(bytes) }
    }

    fn challenge(&self) -> String {
        BASE64.encode(Sha256::digest(self.verifier.as_bytes()))
    }

    pub fn page(&self, address: &Url) -> Url {
        self.on(address.join("/sign-in").expect("a path"))
    }

    /// A page of the hand-off: the sign-in, or the sign-up that makes a local botdot's one account (ADR 136).
    pub fn on(&self, mut page: Url) -> Url {
        page.query_pairs_mut().append_pair("app", APP).append_pair("handoff", &self.challenge());
        page
    }
}

/// The code of `botdot://signed-in?code=…`.
pub fn code_of(link: &Url) -> Option<String> {
    if link.scheme() != "botdot" || link.host_str() != Some("signed-in") {
        return None;
    }
    link.query_pairs().find(|(k, _)| k == "code").map(|(_, v)| v.into_owned()).filter(|c| !c.is_empty())
}

// The system's certificates: a front door with its own certificate authority (BOT_DOT_TLS=internal) is trusted as the
// window trusts it.
fn client() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(std::time::Duration::from_secs(15)))
        .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
        .build()
        .into()
}

/// Whether a front door answers at this address.
pub fn reachable(address: &Url) -> bool {
    let page = address.join("/sign-in").expect("a path");
    client().get(page.as_str()).call().is_ok_and(|answer| answer.status() == 200)
}

/// The session's `Set-Cookie`, for the code and the secret that belongs to it.
pub fn take_session(address: &Url, code: &str, secret: &Secret) -> Option<String> {
    let url = address.join("/sign-in/handoff").expect("a path");
    let answer = client()
        .post(url.as_str())
        .header("X-Bot-Dot", "1")
        .content_type("application/json")
        .send(serde_json::json!({ "code": code, "verifier": secret.verifier }).to_string())
        .ok()?;
    if answer.status() != 200 {
        return None;
    }
    answer.headers().get("set-cookie")?.to_str().ok().map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    // A front door that answers one request, and what it was asked.
    fn door(answer: &'static str) -> (Url, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let asked = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut seen = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let n = socket.read(&mut chunk).unwrap();
                seen.extend_from_slice(&chunk[..n]);
                let text = String::from_utf8_lossy(&seen);
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let length = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ")?.parse::<usize>().ok()).unwrap_or(0);
                    if body.len() >= length {
                        break;
                    }
                }
            }
            socket.write_all(answer.as_bytes()).unwrap();
            String::from_utf8_lossy(&seen).into_owned()
        });
        (address, asked)
    }

    #[test]
    fn a_failed_browser_open_leaves_setup_available_but_no_sign_in_to_accept() {
        let address = Url::parse("http://localhost:4710/").unwrap();
        let page = address.join("/sign-up/setup-key?name=dana").unwrap();
        let mut waiting = Waiting::default();
        let failed = waiting.start_setup(address, page, |url| {
            assert_eq!(url.path(), "/sign-up/setup-key");
            false
        });
        assert_eq!(failed, Err("browser"));
        assert!(waiting.active().is_none());
        assert_eq!(waiting.retry(|url| {
            assert!(url.query_pairs().any(|(key, value)| key == "name" && value == "dana"));
            true
        }), Ok(()));
        assert!(waiting.active().is_some());
    }

    #[test]
    fn only_the_current_browser_can_finish_and_only_once() {
        let address = Url::parse("http://localhost:4720/").unwrap();
        let mut waiting = Waiting::default();
        let page = address.join("/sign-up/setup-key?name=dana").unwrap();
        waiting.start_setup(address.clone(), page, |_| true).unwrap();
        let (_, first) = waiting.active().unwrap();

        // A tab closed before the passkey was made. Retry the same setup with a fresh challenge.
        waiting.retry(|url| {
            assert_eq!(url.path(), "/sign-up/setup-key");
            let mut hashes = url.query_pairs().filter(|(key, _)| key == "handoff");
            assert!(hashes.next().unwrap().1 != first.challenge());
            assert!(hashes.next().is_none());
            true
        }).unwrap();
        let (_, second) = waiting.active().unwrap();
        assert!(!waiting.finish(&first, true), "the first exchange completed after a retry");

        // A tab closed after the passkey was made. Sign in, without the setup key.
        let origin = waiting.back_to_sign_in().unwrap();
        assert_eq!(origin, address.as_str());
        assert!(!waiting.finish(&second, true), "going back ended the hand-off");
        waiting.sign_in(Url::parse(&origin).unwrap(), |url| {
            assert_eq!(url.origin(), address.origin());
            assert_eq!(url.path(), "/sign-in");
            assert!(!url.as_str().contains("setup-key"));
            true
        }).unwrap();
        let (_, current) = waiting.active().unwrap();
        assert!(!waiting.finish(&second, false), "a late failure can't interrupt sign-in");
        assert!(waiting.finish(&current, false), "a refused code leaves the current attempt open");
        assert!(waiting.finish(&current, true));
        assert!(!waiting.finish(&current, true), "two callbacks raced");
        assert!(waiting.active().is_none());
        assert!(waiting.retry(|_| panic!("setup is over")).is_err());
    }

    #[test]
    fn leaving_setup_ends_the_old_hand_off_even_if_the_next_browser_fails() {
        let local = Url::parse("http://localhost:4720/").unwrap();
        let other = Url::parse("https://elsewhere.example/").unwrap();
        let mut waiting = Waiting::default();
        let page = local.join("/sign-up/setup-key").unwrap();
        waiting.start_setup(local, page, |_| true).unwrap();
        let (_, first) = waiting.active().unwrap();
        waiting.cancel();
        assert!(!waiting.finish(&first, true));
        assert!(waiting.retry(|_| panic!("setup was left")).is_err());
        waiting.sign_in(other.clone(), |_| true).unwrap();
        let (_, second) = waiting.active().unwrap();
        assert_eq!(waiting.sign_in(other, |_| false), Err("browser"));
        assert!(!waiting.finish(&second, true));
    }

    #[test]
    fn the_page_carries_the_secrets_hash_and_never_the_secret() {
        let secret = Secret::new();
        assert_eq!(secret.verifier.len(), 43);
        let page = secret.page(&Url::parse("https://botdot.example.com").unwrap());
        assert_eq!(page.path(), "/sign-in");
        let asked: Vec<_> = page.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
        assert_eq!(asked[0], ("app".to_string(), "desktop".to_string()));
        assert_eq!(asked[1].0, "handoff");
        assert_eq!(asked[1].1.len(), 43);
        assert!(!page.as_str().contains(&secret.verifier));
    }

    #[test]
    fn the_challenge_is_the_base64url_sha256_the_front_door_checks() {
        let secret = Secret { verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into() };
        assert_eq!(secret.challenge(), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn only_the_signed_in_link_gives_a_code() {
        let code = |text: &str| code_of(&Url::parse(text).unwrap());
        assert_eq!(code("botdot://signed-in?code=abc"), Some("abc".into()));
        assert_eq!(code("botdot://signed-in?code="), None);
        assert_eq!(code("botdot://signed-in"), None);
        assert_eq!(code("botdot://other?code=abc"), None);
        assert_eq!(code("https://signed-in/?code=abc"), None);
    }

    #[test]
    fn a_code_and_its_secret_bring_the_sessions_cookie() {
        let (address, asked) = door("HTTP/1.1 200 OK\r\nSet-Cookie: botdot_session=s3; Path=/; HttpOnly\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        let cookie = take_session(&address, "the-code", &Secret { verifier: "the-secret".into() });
        assert_eq!(cookie.as_deref(), Some("botdot_session=s3; Path=/; HttpOnly"));
        let asked = asked.join().unwrap().to_lowercase();
        assert!(asked.starts_with("post /sign-in/handoff "));
        assert!(asked.contains("x-bot-dot: 1"));
        assert!(asked.contains(r#""code":"the-code""#) && asked.contains(r#""verifier":"the-secret""#));
    }

    #[test]
    fn a_refused_hand_off_brings_nothing() {
        let (address, asked) = door("HTTP/1.1 401 Unauthorized\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        assert_eq!(take_session(&address, "c", &Secret::new()), None);
        asked.join().unwrap();
    }

    #[test]
    fn an_address_with_no_front_door_is_not_reachable() {
        let (address, asked) = door("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        assert!(!reachable(&address));
        asked.join().unwrap();
        let (address, asked) = door("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        assert!(reachable(&address));
        asked.join().unwrap();
    }
}
