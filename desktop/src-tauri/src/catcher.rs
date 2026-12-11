//! Catches the redirect of a ChatGPT plan sign-in on this computer (ADR 346). OpenAI sends the browser to
//! `http://127.0.0.1:41735/auth/callback?code=…&state=…`, and where botdot runs on another computer nothing there
//! answers: the browser shows a dead page. While a sign-in is pending the app answers it instead, sends the address on
//! to the front door's own paste call over the app's session, and shows what the server says.
//!
//! What it may do is little, on purpose: it listens on this computer's loopback address alone, only from the moment
//! the app opened the sign-in page in the browser, for at most ten minutes, and for one request. The server decides
//! everything else (the attempt, its `state`, the code, the PKCE verifier and the identity checks).

use serde::Deserialize;
use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::Url;
use ureq::tls::{RootCerts, TlsConfig};

/// The port botdot's sign-in redirects to where the browser is not on its computer (`PASTE_PORT` of the server).
pub const PORT: u16 = 41735;
/// The path OpenAI redirects to.
const CALLBACK: &str = "/auth/callback";
/// An attempt waits this long for the owner, as the server's does.
pub const ATTEMPT: Duration = Duration::from_secs(10 * 60);
/// What the server accepts of a pasted address.
const LONGEST: usize = 8192;
/// A connection that sends nothing (a browser's spare one) is let go after this.
const HEAD_WAIT: Duration = Duration::from_secs(3);

/// Whether this is the page that starts a sign-in whose redirect this app catches: OpenAI's authorize address, with
/// the loopback redirect of the paste-back flow and a `state`.
pub fn is_sign_in(url: &Url) -> bool {
    let redirect = format!("http://127.0.0.1:{PORT}{CALLBACK}");
    url.scheme() == "https"
        && url.host_str() == Some("auth.openai.com")
        && url.path() == "/api/accounts/authorize"
        && url.query_pairs().any(|(k, v)| k == "redirect_uri" && v == redirect)
        && url.query_pairs().any(|(k, v)| k == "state" && !v.is_empty())
}

/// What the page the browser is left on says.
#[derive(Debug, PartialEq)]
pub struct Reply {
    pub done: bool,
    pub message: String,
}

pub fn bind(port: u16) -> std::io::Result<TcpListener> {
    TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))
}

#[derive(Debug, PartialEq)]
pub enum Ended {
    /// One request came, and was answered.
    Answered,
    TimedOut,
    Cancelled,
}

/// Listens on `listener` until one request has come, `within` has passed or `cancelled` is set. A request to
/// `/auth/callback` is handed on as an address (`forward`); every other request, whatever it is, gets a page that
/// says it is not the answer and ends the listening all the same. The port is closed before the answer is made.
pub fn run(listener: TcpListener, within: Duration, cancelled: &AtomicBool, forward: &dyn Fn(&str) -> Reply, words: &Words) -> Ended {
    let port = match listener.local_addr() {
        Ok(address) => address.port(),
        Err(_) => return Ended::Cancelled,
    };
    if listener.set_nonblocking(true).is_err() {
        return Ended::Cancelled;
    }
    let started = Instant::now();
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Ended::Cancelled;
        }
        if started.elapsed() >= within {
            return Ended::TimedOut;
        }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(25));
                continue;
            }
            Err(_) => {
                std::thread::sleep(Duration::from_millis(25));
                continue;
            }
        };
        let Some(head) = read_head(&mut stream) else { continue };
        drop(listener);
        let reply = answer(&head, port, forward, words);
        let _ = stream.write_all(page(&reply).as_bytes());
        let _ = stream.flush();
        let _ = stream.shutdown(std::net::Shutdown::Both);
        return Ended::Answered;
    }
}

// The request's first line and its Host header, or nothing for a connection that sent no request.
struct Head {
    method: String,
    target: String,
    host: String,
}

fn read_head(stream: &mut TcpStream) -> Option<Head> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(HEAD_WAIT));
    let mut seen = Vec::new();
    let mut chunk = [0u8; 2048];
    while !seen.windows(4).any(|w| w == b"\r\n\r\n") && !seen.windows(2).any(|w| w == b"\n\n") {
        if seen.len() > 16 * 1024 {
            break;
        }
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => seen.extend_from_slice(&chunk[..n]),
        }
    }
    let text = String::from_utf8_lossy(&seen);
    let mut lines = text.lines();
    let mut first = lines.next()?.split(' ');
    let (method, target) = (first.next()?.to_string(), first.next()?.to_string());
    let host = lines
        .take_while(|l| !l.is_empty())
        .find_map(|l| l.split_once(':').filter(|(name, _)| name.eq_ignore_ascii_case("host")).map(|(_, v)| v.trim().to_string()))
        .unwrap_or_default();
    (!method.is_empty()).then_some(Head { method, target, host })
}

fn answer(head: &Head, port: u16, forward: &dyn Fn(&str) -> Reply, words: &Words) -> Reply {
    let failed = |message: &str| Reply { done: false, message: message.to_string() };
    // A page of another site that was sent here by its name (DNS rebinding) is no answer of OpenAI's.
    if head.host != format!("127.0.0.1:{port}") && head.host != format!("localhost:{port}") {
        return failed(words.not_done);
    }
    let (path, query) = head.target.split_once('?').unwrap_or((head.target.as_str(), ""));
    if head.method != "GET" || path != CALLBACK || query.is_empty() || head.target.len() > LONGEST {
        return failed(words.not_the_answer);
    }
    forward(&format!("http://127.0.0.1:{PORT}{CALLBACK}?{query}"))
}

/// The words the app has of its own, for a page the server could not give: botdot was not reached, or the request was
/// not the one waited for. The server's own are in the language of the account (`Reply`).
pub struct Words {
    pub not_done: &'static str,
    pub signed_in: &'static str,
    pub not_the_answer: &'static str,
}

pub const EN: Words = Words {
    not_done: "ChatGPT sign-in did not finish. Go back to botdot and start again.",
    signed_in: "Signed in with ChatGPT. You can close this tab and go back to botdot.",
    not_the_answer: "This is not the answer of ChatGPT that botdot waits for. Go back to botdot and start again.",
};
pub const PL: Words = Words {
    not_done: "Logowanie przez ChatGPT nie zostało dokończone. Wróć do botdota i zacznij od nowa.",
    signed_in: "Zalogowano przez ChatGPT. Możesz zamknąć tę kartę i wrócić do botdota.",
    not_the_answer: "To nie jest odpowiedź ChatGPT, na którą czeka botdot. Wróć do botdota i zacznij od nowa.",
};

/// The words of the system's language, English or Polish as the app's menus are.
pub fn words() -> &'static Words {
    match sys_locale::get_locale() {
        Some(locale) if locale.to_lowercase().starts_with("pl") => &PL,
        _ => &EN,
    }
}

fn page(reply: &Reply) -> String {
    let message: String = reply.message.chars().flat_map(|c| match c {
        '&' => "&amp;".chars().collect::<Vec<_>>(),
        '<' => "&lt;".chars().collect(),
        '>' => "&gt;".chars().collect(),
        '"' => "&quot;".chars().collect(),
        c => vec![c],
    }).collect();
    let body = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>botdot</title>\
         <style>body{{font:16px system-ui,sans-serif;max-width:32em;margin:20vh auto;padding:0 1em;text-align:center}}</style></head>\
         <body><p>{message}</p></body></html>"
    );
    let status = if reply.done { "200 OK" } else { "400 Bad Request" };
    format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\
         X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

// The front door, as the window trusts it: the system's certificates.
fn client() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(60)))
        .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
        .build()
        .into()
}

#[derive(Deserialize, Default)]
struct Said {
    #[serde(default)]
    message: String,
    #[serde(default)]
    error: String,
    #[serde(default, rename = "signingIn")]
    signing_in: bool,
    #[serde(default, rename = "pasteBack")]
    paste_back: bool,
    /// How the attempt that just ended came out (`ready`, `denied`, `failed`, `consent_required`, `ineligible`), or
    /// nothing while it is pending. The server clears `signingIn` whatever the outcome, so only this says success.
    #[serde(default, rename = "signInResult")]
    sign_in_result: Option<String>,
}

/// Whether the server waits for a pasted-back address now: a sign-in that a page of another site, or an attempt that
/// ended, started nothing here.
/// `None` when the server could not be asked: a lost connection ends nothing.
pub fn pending(door: &Url, cookie: &str) -> Option<bool> {
    let url = door.join("/api/setup/chatgpt").ok()?;
    let Ok(mut answer) = client().get(url.as_str()).header("Cookie", cookie).header("X-Bot-Dot", "1").call() else { return None };
    if answer.status() != 200 {
        return None;
    }
    let said = said_in(&mut answer)?;
    Some(said.signing_in && said.paste_back)
}

fn said_in(answer: &mut ureq::http::Response<ureq::Body>) -> Option<Said> {
    serde_json::from_str(&answer.body_mut().read_to_string().ok()?).ok()
}

/// The listener's part in the web page: `true` once it listens, `false` when it cannot (the port is busy), so that the
/// page asks for the pasted address instead of waiting. An older server answers `404`, which changes nothing.
pub fn tell(door: &Url, cookie: &str, catching: bool) {
    let Ok(url) = door.join("/api/setup/chatgpt/login/catch") else { return };
    let _ = client().put(url.as_str()).header("Cookie", cookie).header("X-Bot-Dot", "1").content_type("application/json")
        .send(serde_json::json!({ "catching": catching }).to_string());
}

/// The address the browser was left on, sent on as a pasted one, over the app's session.
pub fn paste(door: &Url, cookie: &str, address: &str, words: &Words) -> Reply {
    let Ok(url) = door.join("/api/setup/chatgpt/login/paste") else { return Reply { done: false, message: words.not_done.into() } };
    let Ok(mut answer) = client().post(url.as_str()).header("Cookie", cookie).header("X-Bot-Dot", "1").content_type("application/json")
        .send(serde_json::json!({ "address": address }).to_string()) else {
        return Reply { done: false, message: words.not_done.into() };
    };
    let ok = answer.status() == 200;
    let said = said_in(&mut answer).unwrap_or_default();
    // A `200` answers a denied, failed or consent-needing sign-in too: only a connection that is ready is done.
    let done = ok && !said.signing_in && said.sign_in_result.as_deref() == Some("ready");
    let message = if ok { said.message } else { said.error };
    // A server from before the page's words says none: the outcome decides which of the app's own words fit.
    let message = if message.is_empty() { (if done { words.signed_in } else { words.not_done }).to_string() } else { message };
    Reply { done, message }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn only_openais_sign_in_with_the_pasted_back_redirect_starts_listening() {
        let ok = "https://auth.openai.com/api/accounts/authorize?client_id=c&redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback&state=s";
        assert!(is_sign_in(&url(ok)));
        for other in [
            "https://auth.openai.com/api/accounts/authorize?client_id=c&redirect_uri=http%3A%2F%2F127.0.0.1%3A4700%2Fauth%2Fcallback&state=s",
            "https://auth.openai.com/api/accounts/authorize?client_id=c&redirect_uri=http%3A%2F%2Flocalhost%3A41735%2Fauth%2Fcallback&state=s",
            "https://auth.openai.com/api/accounts/authorize?client_id=c&redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback",
            "https://auth.openai.com/other?redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback&state=s",
            "https://example.com/api/accounts/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback&state=s",
            "http://auth.openai.com/api/accounts/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A41735%2Fauth%2Fcallback&state=s",
            "https://chatgpt.com/",
        ] {
            assert!(!is_sign_in(&url(other)), "{other}");
        }
    }

    #[test]
    fn the_listener_is_on_this_computers_loopback_address_alone() {
        let listener = bind(0).unwrap();
        assert_eq!(listener.local_addr().unwrap().ip(), std::net::IpAddr::V4(Ipv4Addr::LOCALHOST));
    }

    #[test]
    fn a_busy_port_is_an_error_and_nothing_listens_instead() {
        let first = bind(0).unwrap();
        let port = first.local_addr().unwrap().port();
        assert!(bind(port).is_err());
    }

    // What the browser got, for a request sent to a listener that `forward` answers, and what was forwarded.
    fn ask(request: impl FnOnce(u16) -> String, forward: impl Fn(&str) -> Reply + Send + 'static) -> (String, Vec<String>, Ended) {
        let listener = bind(0).unwrap();
        let port = listener.local_addr().unwrap().port();
        let forwarded = Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen = forwarded.clone();
        let server = std::thread::spawn(move || {
            let cancelled = AtomicBool::new(false);
            run(listener, Duration::from_secs(10), &cancelled, &|a| { seen.lock().unwrap().push(a.to_string()); forward(a) }, &EN)
        });
        let mut socket = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        socket.write_all(request(port).as_bytes()).unwrap();
        let mut answer = String::new();
        socket.read_to_string(&mut answer).unwrap();
        let ended = server.join().unwrap();
        let forwarded = forwarded.lock().unwrap().clone();
        (answer, forwarded, ended)
    }

    fn get(target: &str) -> impl FnOnce(u16) -> String + '_ {
        move |port| format!("GET {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")
    }

    fn signed_in(_: &str) -> Reply {
        Reply { done: true, message: "Signed in. You can close this tab and go back to botdot.".into() }
    }

    #[test]
    fn the_callback_is_sent_on_whole_and_the_page_says_what_the_server_said() {
        let (answer, forwarded, ended) = ask(get("/auth/callback?code=c&state=s&client_id=oaiapp_x"), signed_in);
        assert_eq!(ended, Ended::Answered);
        assert_eq!(forwarded, vec![format!("http://127.0.0.1:{PORT}/auth/callback?code=c&state=s&client_id=oaiapp_x")]);
        assert!(answer.starts_with("HTTP/1.1 200 OK"), "{answer}");
        assert!(answer.contains("Signed in. You can close this tab and go back to botdot."));
        assert!(answer.to_lowercase().contains("cache-control: no-store"));
        assert!(answer.to_lowercase().contains("referrer-policy: no-referrer"));
    }

    #[test]
    fn what_the_server_refuses_is_shown_escaped_and_the_state_is_the_servers_to_check() {
        let (answer, forwarded, ended) = ask(get("/auth/callback?code=c&state=someone-else"), |_| Reply { done: false, message: "Unknown <b>or</b> expired sign-in".into() });
        assert_eq!(ended, Ended::Answered);
        assert_eq!(forwarded.len(), 1, "the app does no OAuth check of its own");
        assert!(answer.starts_with("HTTP/1.1 400"), "{answer}");
        assert!(answer.contains("Unknown &lt;b&gt;or&lt;/b&gt; expired sign-in"));
    }

    #[test]
    fn another_path_a_bare_callback_or_another_method_is_not_sent_on_and_ends_the_listening() {
        for request in [
            "GET /favicon.ico HTTP/1.1".to_string(),
            "GET /auth/callback HTTP/1.1".to_string(),
            "GET /auth/callback/../x?code=c HTTP/1.1".to_string(),
            "POST /auth/callback?code=c&state=s HTTP/1.1".to_string(),
        ] {
            let (answer, forwarded, ended) = ask(|port| format!("{request}\r\nHost: 127.0.0.1:{port}\r\n\r\n"), signed_in);
            assert_eq!(ended, Ended::Answered, "{request}");
            assert!(forwarded.is_empty(), "{request}");
            assert!(answer.starts_with("HTTP/1.1 400"), "{request}: {answer}");
            assert!(answer.contains(EN.not_the_answer), "{request}");
        }
    }

    #[test]
    fn a_request_for_another_host_is_a_page_of_another_site_and_is_not_sent_on() {
        let (answer, forwarded, _) = ask(|_| "GET /auth/callback?code=c&state=s HTTP/1.1\r\nHost: evil.example:41735\r\n\r\n".to_string(), signed_in);
        assert!(forwarded.is_empty());
        assert!(answer.starts_with("HTTP/1.1 400"));
        let (_, forwarded, _) = ask(|port| format!("GET /auth/callback?code=c&state=s HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n"), signed_in);
        assert_eq!(forwarded.len(), 1, "localhost is this computer too");
    }

    #[test]
    fn after_one_request_nothing_listens_and_a_second_is_refused() {
        let listener = bind(0).unwrap();
        let port = listener.local_addr().unwrap().port();
        let calls = Arc::new(AtomicUsize::new(0));
        let counted = calls.clone();
        let server = std::thread::spawn(move || {
            let cancelled = AtomicBool::new(false);
            run(listener, Duration::from_secs(10), &cancelled, &|_| { counted.fetch_add(1, Ordering::SeqCst); signed_in("") }, &EN)
        });
        let mut first = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        first.write_all(get("/auth/callback?code=c&state=s")(port).as_bytes()).unwrap();
        let mut answer = String::new();
        first.read_to_string(&mut answer).unwrap();
        assert_eq!(server.join().unwrap(), Ended::Answered);
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err(), "the port is closed");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_connection_that_sends_nothing_is_not_a_request_and_the_real_one_still_comes() {
        let listener = bind(0).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let cancelled = AtomicBool::new(false);
            run(listener, Duration::from_secs(20), &cancelled, &signed_in, &EN)
        });
        let idle = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        drop(idle);
        let mut real = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        real.write_all(get("/auth/callback?code=c&state=s")(port).as_bytes()).unwrap();
        let mut answer = String::new();
        real.read_to_string(&mut answer).unwrap();
        assert!(answer.contains("Signed in."));
        assert_eq!(server.join().unwrap(), Ended::Answered);
    }

    #[test]
    fn with_no_request_it_stops_at_its_time_and_when_cancelled() {
        let cancelled = AtomicBool::new(false);
        let started = Instant::now();
        assert_eq!(run(bind(0).unwrap(), Duration::from_millis(150), &cancelled, &signed_in, &EN), Ended::TimedOut);
        assert!(started.elapsed() < Duration::from_secs(3));
        let listener = bind(0).unwrap();
        let port = listener.local_addr().unwrap().port();
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        let server = std::thread::spawn(move || run(listener, Duration::from_secs(60), &flag, &signed_in, &EN));
        std::thread::sleep(Duration::from_millis(100));
        stop.store(true, Ordering::SeqCst);
        assert_eq!(server.join().unwrap(), Ended::Cancelled);
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err(), "the listener went with the attempt");
    }

    // A front door that answers one request with `answer`, and what it was asked.
    fn door(status: &str, body: &str) -> (Url, std::thread::JoinHandle<String>) {
        let answer = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = url(&format!("http://{}", listener.local_addr().unwrap()));
        let asked = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut seen = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let n = socket.read(&mut chunk).unwrap();
                seen.extend_from_slice(&chunk[..n]);
                let text = String::from_utf8_lossy(&seen).into_owned();
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let length = head.to_lowercase().split("content-length:").nth(1).and_then(|l| l.split("\r\n").next()).and_then(|l| l.trim().parse::<usize>().ok()).unwrap_or(0);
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
    fn the_address_goes_to_the_front_door_as_a_pasted_one_with_the_apps_session() {
        let (door, asked) = door("200 OK", "{\"signingIn\":false,\"signInResult\":\"ready\",\"message\":\"Signed in. You can close this tab. OK.\"}");
        let address = format!("http://127.0.0.1:{PORT}/auth/callback?code=c&state=s");
        let reply = paste(&door, "botdot_session=s3", &address, &EN);
        assert_eq!(reply, Reply { done: true, message: "Signed in. You can close this tab. OK.".into() });
        let asked = asked.join().unwrap();
        assert!(asked.starts_with("POST /api/setup/chatgpt/login/paste HTTP"), "{asked}");
        assert!(asked.to_lowercase().contains("cookie: botdot_session=s3"));
        assert!(asked.contains(&format!("{{\"address\":\"{address}\"}}")));
    }

    #[test]
    fn the_servers_refusal_is_the_pages_and_a_door_that_does_not_answer_is_said_in_the_apps_words() {
        let (door, _) = door("400 Bad Request", "{\"error\":\"Unknown or expired.\"}");
        let reply = paste(&door, "c=1", "http://127.0.0.1:41735/auth/callback?code=c&state=s", &EN);
        assert_eq!(reply, Reply { done: false, message: "Unknown or expired.".into() });
        let nothing = TcpListener::bind("127.0.0.1:0").unwrap();
        let gone = url(&format!("http://{}", nothing.local_addr().unwrap()));
        drop(nothing);
        assert_eq!(paste(&gone, "c=1", "x", &PL), Reply { done: false, message: PL.not_done.into() });
        assert_eq!(pending(&gone, "c=1"), None, "a connection that fails ends nothing");
    }

    #[test]
    fn only_a_ready_sign_in_is_done_whatever_else_the_server_answers_with_a_200() {
        for (outcome, done) in [("ready", true), ("denied", false), ("failed", false), ("consent_required", false), ("ineligible", false)] {
            let body = format!("{{\"signingIn\":false,\"signInResult\":\"{outcome}\",\"message\":\"said {outcome}\"}}");
            let (front, _) = door("200 OK", &body);
            let reply = paste(&front, "c=1", "http://127.0.0.1:41735/auth/callback?code=c&state=s", &EN);
            assert_eq!(reply, Reply { done, message: format!("said {outcome}") }, "{outcome}");
        }
        // No outcome (an older server, or an attempt still pending) is not a success either.
        let (front, _) = door("200 OK", "{\"signingIn\":false,\"message\":\"hm\"}");
        assert!(!paste(&front, "c=1", "x", &EN).done);
        let (front, _) = door("200 OK", "{\"signingIn\":true,\"signInResult\":null,\"message\":\"hm\"}");
        assert!(!paste(&front, "c=1", "x", &EN).done);
    }

    #[test]
    fn a_ready_sign_in_without_a_message_is_done_and_said_in_the_apps_signed_in_words() {
        let (front, _) = door("200 OK", "{\"signingIn\":false,\"signInResult\":\"ready\"}");
        let reply = paste(&front, "c=1", "http://127.0.0.1:41735/auth/callback?code=c&state=s", &EN);
        assert_eq!(reply, Reply { done: true, message: EN.signed_in.into() });
        let (front, _) = door("200 OK", "{\"signingIn\":false,\"signInResult\":\"denied\"}");
        assert_eq!(paste(&front, "c=1", "x", &PL), Reply { done: false, message: PL.not_done.into() });
    }

    #[test]
    fn a_sign_in_that_waits_for_a_pasted_address_is_pending_and_no_other_is() {
        let (door_a, asked) = door("200 OK", "{\"connections\":[],\"signingIn\":true,\"pasteBack\":true,\"signInResult\":null}");
        assert_eq!(pending(&door_a, "c=1"), Some(true));
        assert!(asked.join().unwrap().to_lowercase().contains("cookie: c=1"));
        let (door_b, _) = door("200 OK", "{\"connections\":[],\"signingIn\":false,\"signInResult\":null}");
        assert_eq!(pending(&door_b, "c=1"), Some(false));
    }
}
