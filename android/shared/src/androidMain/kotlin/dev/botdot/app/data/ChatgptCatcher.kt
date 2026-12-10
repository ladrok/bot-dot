package dev.botdot.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException

/**
 * Catches the redirect of a ChatGPT plan sign-in on this phone (ADR 346). Where botdot runs on another computer, OpenAI
 * sends the phone's browser to `http://127.0.0.1:41735/auth/callback?code=…&state=…`, which nothing answers, and the
 * browser shows a dead page. While a sign-in is pending the app answers it instead, sends the address on to botdot's
 * own paste call ([Api.chatgptPaste], over the app's session) and shows what the server says.
 *
 * It listens on this phone's loopback address alone, only while the sign-in is pending and for at most ten minutes,
 * and it answers one request and stops. The server does every OAuth check.
 */
object ChatgptCatcher {
    /** The port botdot's sign-in redirects to where the browser is not on its computer. */
    const val PORT = 41735
    private const val CALLBACK = "/auth/callback"
    /** An attempt waits this long for the owner, as the server's does. */
    const val ATTEMPT_MS = 10 * 60_000L
    private const val LONGEST = 8192
    private const val HEAD_WAIT_MS = 3_000
    private const val TICK_MS = 100

    /** What the page the browser is left on says: [done] when the server finished the sign-in. */
    data class Reply(val done: Boolean, val message: String)

    /** The words the app has when the server cannot give the page's. */
    class Words(val notDone: String, val notTheAnswer: String, val back: String)

    enum class Ended { ANSWERED, TIMED_OUT }

    /**
     * Whether a pasted-back sign-in still waits on the server. Once it does not (pasted by hand, cancelled, expired or
     * finished elsewhere) the listener has nothing to catch and gives its port back, so that it never tells a newer
     * attempt that nothing listens.
     */
    fun pending(plan: ChatgptPlan): Boolean = plan.signingIn && plan.pasteBack

    /**
     * What the browser is told once the server has answered the paste call: [Reply.done] only where the sign-in
     * succeeded. A `200` also answers a denied, failed or consent-needing sign-in, whose page has no way back to botdot.
     */
    fun reply(result: ChatgptPlan, signedIn: String, notDone: String): Reply {
        val done = !result.signingIn && result.signInResult == "ready"
        return Reply(done, result.message.ifBlank { if (done) signedIn else notDone })
    }

    /** Whether this address is the page that starts a sign-in this app catches: OpenAI's, with the loopback redirect. */
    fun isSignIn(address: String): Boolean {
        val uri = parsed(address) ?: return false
        val redirect = "http://127.0.0.1:$PORT$CALLBACK"
        val query = uri.rawQuery?.split('&').orEmpty().map { it.split('=', limit = 2) }.filter { it.size == 2 }
        return uri.scheme == "https" && uri.host == "auth.openai.com" && uri.path == "/api/accounts/authorize" &&
            query.any { it[0] == "redirect_uri" && percentDecoded(it[1]) == redirect } && query.any { it[0] == "state" && it[1].isNotEmpty() }
    }

    /** This phone's loopback address only, or null when the port is taken (the owner pastes the address instead). */
    fun bind(port: Int = PORT): ServerSocket? = try {
        ServerSocket(port, 1, InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)))
    } catch (_: IOException) {
        null
    } catch (_: SecurityException) {
        null
    }

    /**
     * Listens on [server] until one request has come or [withinMs] has passed. A request to `/auth/callback` is handed
     * to [forward] as an address; any other request gets a page that says it is not the answer, and ends the listening
     * all the same. The port is closed before the answer is made. A cancelled coroutine closes it too.
     */
    suspend fun run(server: ServerSocket, withinMs: Long, words: Words, forward: suspend (String) -> Reply): Ended =
        withContext(Dispatchers.IO) {
            val port = server.localPort
            val started = System.nanoTime()
            try {
                server.soTimeout = TICK_MS
                while (true) {
                    currentCoroutineContext().ensureActive()
                    if ((System.nanoTime() - started) / 1_000_000 >= withinMs) return@withContext Ended.TIMED_OUT
                    val socket = try { server.accept() } catch (_: SocketTimeoutException) { continue } catch (_: IOException) { continue }
                    socket.use {
                        val head = readHead(it) ?: return@use
                        server.close()
                        val reply = answer(head, port, words, forward)
                        it.getOutputStream().apply { write(page(reply, words.back).toByteArray(Charsets.UTF_8)); flush() }
                        return@withContext Ended.ANSWERED
                    }
                }
                @Suppress("UNREACHABLE_CODE")
                Ended.TIMED_OUT
            } finally {
                runCatching { server.close() }
            }
        }

    private class Head(val method: String, val target: String, val host: String)

    // The request's first line and Host header, or null for a connection that sent no request.
    private fun readHead(socket: Socket): Head? {
        socket.soTimeout = HEAD_WAIT_MS
        val seen = java.io.ByteArrayOutputStream()
        val chunk = ByteArray(2048)
        try {
            while (true) {
                val text = seen.toString(Charsets.ISO_8859_1)
                if (text.contains("\r\n\r\n") || text.contains("\n\n") || seen.size() > 16 * 1024) break
                val n = socket.getInputStream().read(chunk)
                if (n <= 0) break
                seen.write(chunk, 0, n)
            }
        } catch (_: IOException) { /* a timeout: what came is all there is */ }
        val lines = seen.toString(Charsets.ISO_8859_1).split("\r\n", "\n")
        val first = lines.firstOrNull()?.split(' ') ?: return null
        if (first.size < 2 || first[0].isEmpty()) return null
        val host = lines.drop(1).takeWhile { it.isNotEmpty() }
            .firstNotNullOfOrNull { l -> l.split(':', limit = 2).takeIf { it.size == 2 && it[0].equals("host", ignoreCase = true) }?.get(1)?.trim() }.orEmpty()
        return Head(first[0], first[1], host)
    }

    private suspend fun answer(head: Head, port: Int, words: Words, forward: suspend (String) -> Reply): Reply {
        // A page of another site that was sent here by its name (DNS rebinding) is no answer of OpenAI's.
        if (head.host != "127.0.0.1:$port" && head.host != "localhost:$port") return Reply(false, words.notDone)
        val path = head.target.substringBefore('?')
        val query = head.target.substringAfter('?', "")
        if (head.method != "GET" || path != CALLBACK || query.isEmpty() || head.target.length > LONGEST) return Reply(false, words.notTheAnswer)
        return forward("http://127.0.0.1:$PORT$CALLBACK?$query")
    }

    private fun escaped(text: String) = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    private fun page(reply: Reply, back: String): String {
        // The link brings botdot back in front of the browser (the app's `botdot://chatgpt`).
        val link = if (reply.done) "<p><a href=\"botdot://chatgpt\">${escaped(back)}</a></p>" else ""
        val body = "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>botdot</title>" +
            "<style>body{font:16px system-ui,sans-serif;max-width:32em;margin:20vh auto;padding:0 1em;text-align:center}</style></head>" +
            "<body><p>${escaped(reply.message)}</p>$link</body></html>"
        val bytes = body.toByteArray(Charsets.UTF_8).size
        return "HTTP/1.1 ${if (reply.done) "200 OK" else "400 Bad Request"}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: $bytes\r\n" +
            "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n" +
            "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n$body"
    }

    private fun percentDecoded(text: String): String = java.net.URLDecoder.decode(text, "UTF-8")

    private class Parsed(val scheme: String?, val host: String?, val path: String, val rawQuery: String?)

    private fun parsed(address: String): Parsed? = try {
        val uri = java.net.URI(address)
        Parsed(uri.scheme, uri.host, uri.path.orEmpty(), uri.rawQuery)
    } catch (_: java.net.URISyntaxException) {
        null
    }
}
