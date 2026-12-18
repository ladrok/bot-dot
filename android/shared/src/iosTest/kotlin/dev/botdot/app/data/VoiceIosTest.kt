package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import platform.Foundation.NSData

/**
 * The voice conversation on the iPhone (#2334): the owner's setup read and changed through [VoiceSetup], and a chat's
 * conversation ([VoiceCallDesk]) on the phone's microphone, connection and speaker, as the app gives them.
 */
class VoiceIosTest {
    private class Mic(val works: Boolean = true) : PhoneMic {
        var onPcm: ((NSData) -> Unit)? = null
        var stopped = false
        override fun start(onPcm: (NSData) -> Unit): Boolean { if (works) this.onPcm = onPcm; return works }
        override fun stop() { stopped = true }
    }

    private class Speaker : PhoneSpeaker {
        val played = mutableListOf<String>()
        override fun play(audio: NSData, started: () -> Unit, done: () -> Unit) { played += bytesOf(audio).decodeToString(); started(); done() }
        override fun pause() {}
        override fun resume() {}
        override fun stop() {}
    }

    private class Sockets : VoiceSockets {
        class Sock(val url: String, val listener: VoiceSockets.Listener) : VoiceSocket {
            val sent = mutableListOf<String>()
            var closed = false
            override fun send(text: String) { sent += text }
            override fun close() { closed = true }
        }
        val opened = mutableListOf<Sock>()
        override fun open(url: String, listener: VoiceSockets.Listener): VoiceSocket = Sock(url, listener).also { opened += it }
    }

    private fun server(key: String? = "1234") = FakeServer { t ->
        when {
            t.path == "/api/voice" && t.method == "GET" -> 200 to (if (key == null) "{}" else """{"key":"$key","voice":{"id":"v1","name":"Rachel"}}""")
            t.path == "/api/voice/key" && t.method == "DELETE" -> 200 to "{}"
            t.path == "/api/voice/key" -> 200 to """{"key":"5678"}"""
            t.path == "/api/voice/token" -> 200 to """{"token":"tok"}"""
            t.path == "/api/voice/speak" -> 200 to "mp3"
            else -> 200 to "{}"
        }
    }

    private fun HomeStore.offering() = apply { store.version.set(VersionInfo(features = listOf(Voice.FEATURE))) }

    private suspend fun eventually(what: String, check: () -> Boolean) {
        try { withTimeout(5_000) { while (!check()) delay(10) } } catch (e: Exception) { throw AssertionError("never: $what") }
    }

    @Test fun theVoiceButtonComesWithTheKeyOfABotdotThatOffersIt() = runBlocking {
        val home = HomeStore(server().api)
        home.voice.refresh()
        assertNull(home.voice.info.value, "a botdot without voice conversations: nothing is asked")
        assertFalse(home.voice.offered())
        home.offering()
        home.voice.refresh()
        assertTrue(home.voice.offered())
        assertTrue(home.voice.available())
        assertEquals("v1", home.voice.info.value?.voice?.id)
        home.voice.removeKey()
        assertFalse(home.voice.available(), "Remove the key: the button goes")
        assertEquals("5678", home.voice.saveKey(" sk_new ").key)
        assertTrue(home.voice.available(), "Save: it comes back")
        assertFalse(HomeStore(server(key = null).api).offering().voice.also { it.refresh() }.available(), "no key saved")
    }

    @Test fun phoneAudioGoesBothWaysAsTheSharedLayerTakesIt() {
        val bytes = byteArrayOf(0, 1, -1, 127, -128)
        assertContentEquals(bytes, bytesOf(dataOf(bytes)))
        assertContentEquals(ByteArray(0), bytesOf(dataOf(ByteArray(0))))
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private class Call(home: HomeStore, val mic: Mic = Mic()) {
        // The desk is used on its scope's one thread, as the app uses it on the main one.
        val thread = Dispatchers.Default.limitedParallelism(1)
        val scope = CoroutineScope(SupervisorJob() + thread)
        suspend fun on(block: VoiceCallDesk.() -> Unit) = withContext(thread) { desk.block() }
        val sockets = Sockets()
        val speaker = Speaker()
        val sent = mutableListOf<String>()
        val notices = mutableListOf<String>()
        var bar: VoiceBar? = null
        var ended = 0
        val desk = VoiceCallDesk(scope, home.voice, MutableStateFlow(VoiceChat(loaded = true)), MutableSharedFlow(), MutableSharedFlow()) { text, _ -> sent += text; null }
        init {
            desk.watch { bar = it }
            desk.notices { notices += it }
            desk.ended { ended++ }
        }
    }

    @Test fun aConversationHearsThePhonesMicrophoneAndSendsWhatWasSaid() = runBlocking {
        val home = HomeStore(server().api).offering().also { it.voice.refresh() }
        val c = Call(home)
        c.on { start(c.mic, c.sockets, c.speaker) }
        eventually("the connection opens") { c.sockets.opened.isNotEmpty() }
        val socket = c.sockets.opened.single()
        assertTrue("token=tok" in socket.url, socket.url)
        socket.listener.onOpen()
        eventually("the bar shows") { c.bar?.mode == VoiceMode.LISTENING }
        c.mic.onPcm!!(dataOf(ByteArray(3200)))
        assertTrue(socket.sent.single().contains("input_audio_chunk"), "the microphone's piece goes to ElevenLabs")
        socket.listener.onMessage("""{"message_type":"committed_transcript","text":"Plan my week"}""")
        eventually("the words go as the owner's message") { c.sent == listOf("Plan my week") }
        c.on { hangUp() }
        eventually("hung up: no bar") { c.bar == null && !c.desk.on && c.ended == 1 }
        assertTrue(c.mic.stopped)
        assertTrue(socket.closed)
        c.scope.cancel()
    }

    @Test fun aMicrophoneTheIPhoneRefusesSaysWhereToAllowIt() = runBlocking {
        val home = HomeStore(server().api).offering().also { it.voice.refresh() }
        val c = Call(home, Mic(works = false))
        c.on { start(c.mic, c.sockets, c.speaker) }
        eventually("the owner is told") { c.notices.isNotEmpty() }
        assertEquals(listOf("Can't use the microphone. Allow it for botdot in the iPhone's Settings."), c.notices)
        eventually("the conversation ended, and says so: the phone's sound is given back") { !c.desk.on && c.bar == null && c.ended == 1 }
        assertTrue(c.sockets.opened.isEmpty())
        c.scope.cancel()
    }
}
