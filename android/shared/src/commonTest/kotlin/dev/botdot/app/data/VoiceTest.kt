package dev.botdot.app.data

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The voice conversation's rules that are not its timing (ADR 328, #2092): what botdot offers, the socket's address and messages, and the calls to botdot. */
class VoiceTest {
    @Test fun theButtonNeedsTheFeatureAndASavedKey() {
        assertFalse(Voice.offered(null), "features not known yet")
        assertFalse(Voice.offered(listOf("language")))
        assertTrue(Voice.offered(listOf("language", "voice-conversation")))
        assertFalse(Voice.available(listOf("voice-conversation"), VoiceInfo(key = null)))
        assertFalse(Voice.available(listOf("voice-conversation"), null))
        assertFalse(Voice.available(listOf("language"), VoiceInfo(key = "…wxyz")))
        assertTrue(Voice.available(listOf("voice-conversation"), VoiceInfo(key = "…wxyz")))
        assertEquals("voice-conversation", Voice.FEATURE)
    }

    @Test fun theSocketHasTheTurnSettingsTheTokenAndTheLanguageHint() {
        val en = Voice.socketUrl("tok en/+", "en")
        assertTrue(en.startsWith("wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v3_live&audio_format=pcm_16000&commit_strategy=turn_prediction&vad_silence_threshold_secs=0.8"), en)
        assertFalse("language_code" in en, "English needs no hint")
        assertTrue(en.endsWith("&token=${formEncode("tok en/+")}"), "the token is encoded, and last")
        val pl = Voice.socketUrl("t", "pl")
        assertTrue("&language_code=pl&secondary_languages=en&token=t" in pl, pl)
        assertTrue("language_code=pt&" in Voice.socketUrl("t", "pt-BR"), "a region is dropped")
        assertTrue("language_code=zh&" in Voice.socketUrl("t", "zh-Hans"))
    }

    @Test fun aPieceOfTheMicrophoneIsAnInputAudioChunk() {
        val o = Json.parseToJsonElement(Voice.audioChunk(byteArrayOf(1, 2, 3, 4))).jsonObject
        assertEquals("input_audio_chunk", o.getValue("message_type").jsonPrimitive.content)
        assertEquals("AQIDBA==", o.getValue("audio_base_64").jsonPrimitive.content)
        assertFalse(o.getValue("commit").jsonPrimitive.boolean)
        assertEquals(16000, o.getValue("sample_rate").jsonPrimitive.content.toInt())
    }

    @Test fun whatTheSocketSaysIsReadAsTranscriptsAndFailures() {
        assertEquals(Voice.Heard.Partial("hello wor"), Voice.heard("""{"message_type":"partial_transcript","text":" hello wor "}"""))
        assertEquals(Voice.Heard.Committed("Hello world."), Voice.heard("""{"message_type":"committed_transcript","text":"Hello world."}"""))
        assertEquals(Voice.Heard.Committed(""), Voice.heard("""{"message_type":"committed_transcript"}"""))
        val auth = Voice.heard("""{"message_type":"auth_error","error":"bad token"}""") as Voice.Heard.Failed
        assertEquals("bad token", auth.message)
        assertTrue(Voice.endsConversation(auth))
        assertTrue(Voice.endsConversation(Voice.heard("""{"message_type":"quota_exceeded"}""") as Voice.Heard.Failed))
        assertFalse(Voice.endsConversation(Voice.heard("""{"message_type":"input_error","message":"x"}""") as Voice.Heard.Failed))
        assertNull(Voice.heard("""{"message_type":"session_started"}"""))
        assertNull(Voice.heard("not json"))
    }

    @Test fun theBarSaysItsModeInTheInterfacesWords() {
        assertEquals("Listening", VoiceBar().label)
        assertEquals("Working", VoiceBar(VoiceMode.THINKING).label)
        assertEquals("Speaking", VoiceBar(VoiceMode.SPEAKING).label)
        assertEquals("Muted", VoiceBar(VoiceMode.SPEAKING, muted = true).label)
    }

    @Test fun aBotsChatOffersItsOwnRunsAndNotAJobsOrAScheduleOnes() {
        fun run(id: String, status: String, trigger: String? = null, job: String? = null) = Api.JSON.decodeFromString(Run.serializer(),
            """{"id":"$id","botId":"b","status":"$status","startedAt":"2026-12-08T10:00:00Z","result":"Done."${trigger?.let { ",\"trigger\":\"$it\"" } ?: ""}${job?.let { ",\"jobName\":\"$it\"" } ?: ""}}""")
        val state = BotChatState(
            bot = null, shown = listOf(run("a", "running"), run("b", "success", "manual"), run("c", "success", "schedule"), run("d", "success", job = "Morning mail"), run("e", "error")),
            views = { emptyList() }, queued = emptyList(), started = emptyList(), loaded = true, running = true, boxStops = false, sent = null, sending = false,
            note = null, back = null, files = emptyList(), uploading = false, notice = null, noticeCount = 0,
        )
        val chat = state.voiceChat()
        assertEquals(listOf("a", "b", "e"), chat.replies.map { it.id })
        assertEquals(listOf(true, false, false), chat.replies.map { it.working })
        assertEquals(listOf(false, false, true), chat.replies.map { it.failed })
        assertEquals("Done.", chat.replies[1].text)
        assertTrue(chat.loaded)
    }

    @Test fun theCallsToBotdot() = runTest {
        val s = FakeServer { t ->
            when {
                t.path == "/api/voice" -> 200 to """{"key":"…wxyz","voice":{"id":"v1","name":"Rachel"}}"""
                t.path == "/api/voice/key" && t.method == "PUT" -> 200 to """{"key":"…1234","voice":null}"""
                t.path == "/api/voice/key" -> 200 to """{"key":null,"voice":null}"""
                t.path == "/api/voice/voices" && t.method == "GET" -> 200 to """{"voices":[{"id":"v1","name":"Rachel","premade":true},{"id":"v2","name":"Mine"}],"voice":{"id":"v1","name":"Rachel"}}"""
                t.path == "/api/voice/voices" -> 200 to """{"key":"…wxyz","voice":{"id":"v2","name":"Mine"}}"""
                t.path == "/api/voice/token" -> 200 to """{"token":"sutkn_1"}"""
                t.path == "/api/voice/speak" -> 200 to "AUDIO"
                t.path == "/api/bots/b1/run" -> 200 to """{"id":"r1","status":"running"}"""
                t.path == "/api/chief/chats/c1/messages" -> 200 to """{"id":"c1","messages":[]}"""
                else -> 404 to "{}"
            }
        }
        val api = s.api
        assertEquals(VoiceInfo("…wxyz", VoiceChoice("v1", "Rachel")), api.voice())
        assertEquals("…1234", api.saveVoiceKey("sk_abc").key)
        assertNull(api.removeVoiceKey().key)
        val list = api.voices()
        assertEquals(listOf("v1", "v2"), list.voices.map { it.id })
        assertEquals("v1", list.voice?.id)
        assertEquals("v2", api.chooseVoice("v2").voice?.id)
        assertEquals("sutkn_1", api.voiceToken())
        assertEquals("AUDIO", api.speak("Hello there.").decodeToString())
        api.runBot("b1", "hi", emptyList(), key = "k", voice = true)
        api.runBot("b1", "typed", emptyList(), key = "k2")
        api.sendToChief("c1", "hello", emptyList(), key = "k3", voice = true)
        api.sendToChief("c1", "typed", emptyList(), key = "k4")
        val bodies = s.posts().associate { it.path + (Json.parseToJsonElement(it.body.ifEmpty { "{}" }).jsonObject["key"]?.jsonPrimitive?.content?.let { k -> "#$k" } ?: "") to it.body }
        assertTrue("/api/voice/key#sk_abc" in bodies, "the key goes to botdot")
        assertTrue("\"voice\":\"v2\"" in bodies.getValue("/api/voice/voices"))
        assertEquals("""{"text":"Hello there."}""", bodies.getValue("/api/voice/speak"))
        assertTrue("\"voice\":true" in bodies.getValue("/api/bots/b1/run#k"), "a spoken message is marked")
        assertFalse("voice" in bodies.getValue("/api/bots/b1/run#k2"), "a typed one is not")
        assertTrue("\"voice\":true" in bodies.getValue("/api/chief/chats/c1/messages#k3"))
        assertFalse("voice" in bodies.getValue("/api/chief/chats/c1/messages#k4"))
    }

    @Test fun whyBotdotRefusedSpeechIsSaid() = runTest {
        val s = FakeServer { 409 to """{"error":"Add your ElevenLabs key in Settings first."}""" }
        val e = try { s.api.speak("Hi."); null } catch (e: ApiException) { e }
        assertEquals("Add your ElevenLabs key in Settings first.", e?.message)
        assertEquals(409, e?.status)
    }
}
