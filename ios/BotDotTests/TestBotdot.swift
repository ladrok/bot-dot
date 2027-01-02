import BotdotShared

/// A botdot that answers nothing, for the tests: a local port nothing listens on, so a request is refused as soon as it
/// is sent. One that waits for no answer at all (a call kept busy) uses a TEST-NET address instead.
let unreachable = "https://127.0.0.1:9"

/// The app has one URLSession, which tries one connection at a time to an address that refuses: a request to
/// [unreachable] waits behind all that earlier tests left for it, seconds of work on a busy machine. A test that waits
/// for the refusal itself gives a [port] no other test asks, and has nobody ahead of it.
func unreachableApi(session: Session? = nil, port: Int = 9) -> Api {
    Api(baseUrl: "https://127.0.0.1:\(port)", session: session, quietMs: 1_000)
}
