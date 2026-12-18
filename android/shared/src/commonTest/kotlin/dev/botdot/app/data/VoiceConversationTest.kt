package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A voice conversation (ADR 328, #2092) on a virtual clock, with a microphone, a socket and a speaker that do nothing
 * but remember: what is said and in which pieces, what is not made when the owner speaks over it, the fillers, "still on
 * it", and what ends the conversation.
 */
class VoiceConversationTest {
    private class Out : VoiceOut {
        val played = mutableListOf<String>()
        var stops = 0
        var pauses = 0
        var resumes = 0
        private var done: (() -> Unit)? = null
        override fun play(audio: ByteArray, started: () -> Unit, done: () -> Unit) { played += audio.decodeToString(); this.done = done; started() }
        override fun pause() { pauses++ }
        override fun resume() { resumes++ }
        override fun stop() { stops++; done = null }
        /** The piece playing ends. */
        fun finish() { val d = done; done = null; d?.invoke() }
    }

    private open class Mic(var fails: Throwable? = null) : VoiceMic {
        var onPcm: ((ByteArray) -> Unit)? = null
        var stopped = false
        override fun start(onPcm: (ByteArray) -> Unit) { fails?.let { throw it }; this.onPcm = onPcm }
        override fun stop() { stopped = true }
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

    private val fillers = Voice.fillerTexts().let { it.ack + it.still }

    private inner class Rig(val test: TestScope, val replyChat: VoiceChat = VoiceChat(loaded = true), val mic: Mic = Mic()) {
        val out = Out()
        val sockets = Sockets()
        val asked = mutableListOf<String>() // every text botdot was asked to speak, fillers too
        val cancelled = mutableListOf<String>()
        val gates = HashMap<String, CompletableDeferred<Unit>>() // a text's speech waits for its gate
        val cannotSpeak = mutableSetOf<String>() // texts botdot can't make
        val sent = mutableListOf<String>()
        val unsaid = mutableListOf<String>() // what the voice had not said when the owner's words cut it off, one per message sent
        var refuse: String? = null
        var holdSend: CompletableDeferred<Unit>? = null // a send waits for it, as one on its way to botdot does
        var tokens = 0
        val logs = mutableListOf<String>()
        val chat = MutableStateFlow(replyChat)
        val drafts = MutableSharedFlow<VoiceDraft>(extraBufferCapacity = 64)
        val lines = MutableSharedFlow<VoiceLine>(extraBufferCapacity = 64)
        val notices = mutableListOf<String>()
        val conversation = VoiceConversation(
            test.backgroundScope,
            VoiceConversation.Ports(
                speech = { text ->
                    asked += text
                    try { gates[text]?.await(); if (text in cannotSpeak) error("no speech"); text.encodeToByteArray() } catch (e: CancellationException) { cancelled += text; throw e }
                },
                token = { "tok${++tokens}" }, mic = mic, sockets = sockets, out = out,
                send = { text, left -> sent += text; unsaid += left; holdSend?.await(); refuse }, voice = { "v1" }, language = { "en" }, log = { logs += it },
            ),
            chat, drafts, lines, { test.testScheduler.currentTime },
        )
        init { test.backgroundScope.launch { conversation.notices.collect { notices += it } } }

        /** The replies, not the fillers. */
        val spoken get() = asked.filterNot { it in fillers }
        fun go() { test.runCurrent() }
        fun time(ms: Long) { test.advanceTimeBy(ms); test.runCurrent() }
        suspend fun start() { conversation.start(); go(); sockets.opened.single().listener.onOpen(); go() }
        fun said(text: String) { sockets.opened.last().listener.onMessage("""{"message_type":"committed_transcript","text":"$text"}"""); go() }
        fun hear(text: String) { sockets.opened.last().listener.onMessage("""{"message_type":"partial_transcript","text":"$text"}"""); go() }
        fun draft(id: String, text: String) { drafts.tryEmit(VoiceDraft(id, text)); go() }
        fun line(id: String, text: String, spoken: String?) { lines.tryEmit(VoiceLine(id, text, spoken)); go() }
        fun reply(vararg r: VoiceReply, waiting: Boolean = false) { chat.value = VoiceChat(loaded = true, replies = r.toList(), waiting = waiting); go() }
    }

    private fun working(id: String, at: Long = 2_000) = VoiceReply(id, at, working = true)
    private fun done(id: String, text: String, at: Long = 2_000) = VoiceReply(id, at, working = false, text = text)

    @Test fun theReplyIsSpokenASentenceAtATimeAsItsDraftGrows() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("what's the news"); r.time(10) // the owner's words: a turn begins
        assertEquals(listOf("what's the news"), r.sent)
        r.reply(working("run1"))
        r.draft("run1", "First thing here. Second thing")
        assertEquals(listOf("First thing here."), r.spoken, "a sentence is spoken once more text follows it")
        assertEquals(listOf("First thing here."), r.out.played)
        r.draft("run1", "First thing here. Second thing here! Third")
        assertEquals(listOf("First thing here.", "Second thing here!"), r.spoken.take(2), "the next is fetched while one plays")
        r.out.finish(); r.go()
        assertEquals(listOf("First thing here.", "Second thing here!"), r.out.played)
        r.out.finish(); r.go()
        r.reply(done("run1", "First thing here. Second thing here! Third part ends."))
        assertEquals(listOf("First thing here.", "Second thing here!", "Third part ends."), r.out.played.let { r.out.finish(); r.go(); r.out.played }, "what remains is said at the end")
    }

    @Test fun onlyThePieceThatPlaysAndTheNextAreFetched() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("go"); r.time(10)
        r.reply(working("run1"))
        r.gates["One."] = CompletableDeferred()
        r.draft("run1", "One. Two. Three. Four. Five")
        assertEquals(listOf("One.", "Two."), r.spoken, "the third waits: speech talked over is not paid for")
        r.gates.getValue("One.").complete(Unit); r.go()
        r.out.finish(); r.go()
        assertEquals(listOf("One.", "Two.", "Three."), r.spoken)
    }

    @Test fun theOwnerSpeakingOverTheVoiceStopsItAbortsWhatIsFetchedAndDropsTheRestOfThatMessage() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("tell me"); r.time(10)
        r.reply(working("run1"))
        r.gates["Two."] = CompletableDeferred()
        r.draft("run1", "One. Two. Three. Four")
        assertEquals(listOf("One."), r.out.played)
        r.hear("one"); assertEquals(0, r.out.pauses, "the voice heard again is no interruption")
        r.hear("wait a moment")
        assertEquals(1, r.out.pauses, "paused")
        assertEquals(0, r.out.stops, "a partial transcript only pauses")
        assertTrue("Two." !in r.cancelled, "and nothing is aborted yet")
        r.said("wait a moment please")
        assertEquals(1, r.out.stops, "stopped: the committed words are the owner's")
        assertTrue("Two." in r.cancelled, "the request for the next piece is aborted: ${r.cancelled}")
        r.draft("run1", "One. Two. Three. Four. Five. Si")
        r.reply(done("run1", "One. Two. Three. Four. Five. Six."))
        assertEquals(listOf("One."), r.out.played, "the rest of that message is not said")
    }

    @Test fun whatTheMicrophoneHearsOfTheVoiceItselfIsNotTheOwnersMessage() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("go"); r.time(10)
        r.reply(working("run1"))
        r.draft("run1", "Your next meeting is at nine. Then")
        r.said("meeting is at nine")
        assertEquals(listOf("go"), r.sent, "not sent: the voice heard again")
        r.said("no thanks stop")
        assertEquals(listOf("go", "no thanks stop"), r.sent, "the owner's words are sent, speaking over it")
        assertEquals(1, r.out.stops)
    }

    @Test fun aReplyThatWasGoingWhenTheConversationBeganIsNotSaid() = runTest {
        val r = Rig(this, VoiceChat(loaded = true, replies = listOf(working("old", 1_000)))).also { it.start() }
        r.draft("old", "Old text. More old text")
        r.reply(done("old", "Old text. More old text."))
        assertTrue(r.out.played.isEmpty(), "nobody asked for it in this conversation")
        r.said("hello"); r.time(10)
        r.reply(done("old", "Old text. More old text."), working("run2", 5_000))
        r.draft("run2", "New answer. Yes")
        assertEquals(listOf("New answer."), r.out.played)
    }

    @Test fun olderRepliesBroughtInByAChatReadAgainAreNeverSaid() = runTest {
        val r = Rig(this, VoiceChat(loaded = true, replies = listOf(done("r5", "Five.", 5_000)))).also { it.start() }
        r.reply(done("r5", "Five.", 5_000), done("r3", "Three.", 3_000))
        r.said("hello"); r.time(10)
        r.reply(done("r5", "Five.", 5_000), done("r3", "Three.", 3_000), done("r6", "Six answers.", 6_000))
        assertEquals(listOf("Six answers."), r.out.played, "only what came after")
    }

    @Test fun aReplyThatCameWholeAfterTheOwnersWordsIsSaid() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("quick one"); r.time(10)
        r.reply(done("run1", "Short answer. Two parts."))
        assertEquals(listOf("Short answer."), r.out.played)
        r.out.finish(); r.go()
        assertEquals(listOf("Short answer.", "Two parts."), r.out.played)
    }

    @Test fun aJobsRunThatStartsDuringATurnIsNotSaidAndDoesNotTakeTheOwnersTurn() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("what's the news"); r.time(10)
        // A scheduled job starts before the owner's own run: the chat does not show it as a reply, its stream still speaks.
        r.draft("job1", "Job report. More of it")
        r.line("job1", "Reading the mail", "Reading the mail.")
        r.time(100)
        assertTrue(r.spoken.isEmpty(), "a job's report is not said: ${r.spoken}")
        r.reply(working("run1"))
        r.draft("run1", "My answer. Then the rest")
        assertEquals(listOf("My answer."), r.spoken, "the owner's run still gets the turn")
        r.reply(done("run1", "My answer. Then the rest follows."))
        assertEquals(listOf("My answer.", "Then the rest follows."), r.spoken, "what remains is said at the end")
        r.out.finish(); r.go()
        assertEquals(listOf("My answer.", "Then the rest follows."), r.out.played.filterNot { it in fillers })
    }

    @Test fun aReplyThatFailedSaysNothing() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("go"); r.time(10)
        r.reply(working("run1"))
        r.reply(VoiceReply("run1", 2_000, working = false, text = "", failed = true))
        assertTrue(r.out.played.none { it !in fillers })
    }

    @Test fun theChiefsReplyNobodySawBeingWrittenIsANoticeAndIsNotSaid() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("hello"); r.time(10)
        r.chat.value = VoiceChat(loaded = true, replies = listOf(done("chief:2026-12-08T10:00:00Z", "A notice. Of something.")), unseen = false); r.go()
        assertTrue(r.out.played.none { it !in fillers })
    }

    @Test fun aNewChiefChatIsLoadedAndEmptyBeforeItExistsSoItsFirstReplyIsSaid() = runTest {
        val r = Rig(this, VoiceChat.EMPTY).also { it.start() } // the chat is not known yet: nothing is held back for good
        r.chat.value = (null as ChiefChat?).voiceChat(isNew = true); r.go() // no id and none to pick: loaded, empty
        r.said("hello chief"); r.time(10)
        // The answer to the first message holds the Chief's pending reply already: it is new, not what was there before.
        val id = chiefReplyId("2026-12-08T10:00:01Z")
        r.chat.value = VoiceChat(loaded = true, replies = listOf(working(id)), unseen = false); r.go()
        assertEquals(VoiceMode.THINKING, r.conversation.bar.value.mode)
        r.draft(id, "Hello there. How can")
        assertEquals(listOf("Hello there."), r.out.played, "its drafts are spoken")
        r.chat.value = VoiceChat(loaded = true, replies = listOf(done(id, "Hello there. How can I help.")), unseen = false); r.go()
        r.out.finish(); r.go()
        assertEquals(listOf("Hello there.", "How can I help."), r.out.played)
    }

    @Test fun aChiefChatNotYetPickedHoldsItsBaselineBackAndOneThatDoesNotExistDoesNot() {
        assertEquals(VoiceChat.EMPTY, (null as ChiefChat?).voiceChat())
        assertEquals(VoiceChat(loaded = true, unseen = false), (null as ChiefChat?).voiceChat(isNew = true))
    }

    @Test fun aShortFillerIsSaidWhenNoSentenceIsReadyAndNeverTwiceInARow() = runTest {
        val r = Rig(this).also { it.start() }
        assertEquals(6, r.asked.size, "the six lines are made when the conversation starts: ${r.asked}")
        r.said("one"); r.time(599)
        assertTrue(r.out.played.isEmpty(), "not yet")
        r.time(2)
        assertEquals(1, r.out.played.size)
        val first = r.out.played.single()
        assertTrue(first in Voice.fillerTexts().ack, first)
        r.out.finish(); r.go()
        r.said("two"); r.time(700)
        assertEquals(2, r.out.played.size)
        assertTrue(r.out.played[1] != first, "never the same twice in a row")
        assertEquals(6, r.asked.size, "a filler costs nothing per turn")
    }

    @Test fun noFillerWhenTheReplysFirstSentenceIsReadyFirst() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("one"); r.time(100)
        r.reply(working("run1"))
        r.draft("run1", "Right away. And")
        r.out.finish(); r.go()
        r.time(2_000)
        assertEquals(listOf("Right away."), r.out.played, "the reply wins")
    }

    @Test fun noFillerWhileTheOwnerIsStillSpeaking() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("one"); r.time(100)
        r.hear("and another thing")
        r.time(1_000)
        assertTrue(r.out.played.isEmpty())
    }

    @Test fun stillOnItIsSaidAfterEightSecondsOfSilenceWhileTheRunGoesOnAndNotMoreOftenThanEveryFifteen() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("slow one"); r.time(10)
        r.reply(working("run1"))
        r.time(700)
        r.out.finish(); r.go() // the acknowledgement ended
        r.time(7_000)
        assertEquals(1, r.out.played.size, "not yet: eight seconds from the last word")
        r.time(2_000)
        assertEquals(2, r.out.played.size)
        assertTrue(r.out.played[1] in Voice.fillerTexts().still, r.out.played[1])
        r.out.finish(); r.go()
        r.time(9_000)
        assertEquals(2, r.out.played.size, "not more often than every 15 seconds")
        r.time(7_000)
        assertEquals(3, r.out.played.size)
    }

    private fun silentTurn(r: Rig) { r.said("slow one"); r.time(10); r.reply(working("run1")); r.time(700); r.out.finish(); r.go() }

    @Test fun whatTheBotIsDoingIsSaidInPlaceOfStillOnItOnceAndTheNextAfterThat() = runTest {
        val r = Rig(this).also { it.start() }
        silentTurn(r)
        r.line("run1", "Saving a file on its computer", "Saving a file on my computer.")
        r.time(9_000)
        assertEquals(listOf("Saving a file on my computer."), r.out.played.drop(1), "its working line, in its spoken form")
        assertEquals(1, r.asked.count { it == "Saving a file on my computer." })
        r.out.finish(); r.go()
        r.time(15_000)
        assertTrue(r.out.played[2] in Voice.fillerTexts().still, "the same line is not said twice in a turn: ${r.out.played}")
        r.line("run1", "Searching the web", "Searching the web.")
        r.out.finish(); r.go()
        r.time(15_000)
        assertEquals("Searching the web.", r.out.played[3], "a new line is said at the next time")
    }

    @Test fun aLineWithNoSpokenFormIsStillOnItAndNoNameIsAskedOfTheVoice() = runTest {
        val r = Rig(this).also { it.start() }
        silentTurn(r)
        r.line("run1", "Reading nytimes.com", null)
        r.time(9_000)
        assertTrue(r.out.played[1] in Voice.fillerTexts().still, r.out.played[1])
        assertTrue(r.asked.none { "nytimes" in it })
    }

    @Test fun aLineIsNotSaidOnceTheRepliesFirstSentenceIsReady() = runTest {
        val r = Rig(this).also { it.start() }
        silentTurn(r)
        r.line("run1", "Searching the web", "Searching the web.")
        r.draft("run1", "Here it is. And")
        r.out.finish(); r.go()
        r.out.finish(); r.go()
        r.time(9_000)
        assertTrue("Searching the web." !in r.out.played, r.out.played.toString())
    }

    @Test fun aLineWhoseAudioCannotBeMadeIsStillOnItWithoutAnError() = runTest {
        val r = Rig(this).also { it.start() }
        silentTurn(r)
        r.line("run1", "Searching the web", "Searching the web.")
        r.cannotSpeak += "Searching the web."
        r.time(9_000)
        assertTrue(r.out.played[1] in Voice.fillerTexts().still, r.out.played.toString())
        assertTrue(r.notices.isEmpty())
    }

    @Test fun theBarSaysListeningThenWorkingThenSpeaking() = runTest {
        val r = Rig(this).also { it.start() }
        assertEquals(VoiceMode.LISTENING, r.conversation.bar.value.mode)
        r.said("go"); r.time(10)
        r.reply(working("run1"))
        assertEquals(VoiceMode.THINKING, r.conversation.bar.value.mode)
        r.hear("and so on")
        assertEquals("and so on", r.conversation.bar.value.caption)
        r.draft("run1", "Here. Next")
        assertEquals(VoiceMode.SPEAKING, r.conversation.bar.value.mode)
        r.out.finish(); r.go()
        r.reply(done("run1", "Here. Next."))
        r.out.finish(); r.go()
        assertEquals(VoiceMode.LISTENING, r.conversation.bar.value.mode)
    }

    @Test fun aMessageThatWaitsMakesTheBarWorking() = runTest {
        val r = Rig(this).also { it.start() }
        r.reply(waiting = true)
        assertEquals(VoiceMode.THINKING, r.conversation.bar.value.mode)
    }

    @Test fun mutedTheMicrophoneSendsSilenceAndWhatIsHeardIsNobodysMessage() = runTest {
        val r = Rig(this).also { it.start() }
        r.mic.onPcm!!(byteArrayOf(5, 6, 7, 8))
        assertTrue("AQID" !in r.sockets.opened.single().sent.single() && "BQYHCA==" in r.sockets.opened.single().sent.single(), "the audio goes as it is")
        r.conversation.mute()
        assertTrue(r.conversation.bar.value.muted)
        assertEquals("Muted", r.conversation.bar.value.label)
        r.mic.onPcm!!(byteArrayOf(5, 6, 7, 8))
        assertTrue("AAAAAA==" in r.sockets.opened.single().sent.last(), "silence of the same length")
        r.said("while muted")
        assertTrue(r.sent.isEmpty())
        r.conversation.mute()
        r.said("unmuted")
        assertEquals(listOf("unmuted"), r.sent)
    }

    @Test fun aMessageThatDidNotGoIsToldAndTheTurnIsDropped() = runTest {
        val r = Rig(this).also { it.start() }
        r.refuse = "Not sent: can't reach botdot."
        r.said("hello"); r.time(2_000)
        assertEquals(listOf("Not sent: can't reach botdot."), r.notices)
        assertTrue(r.out.played.isEmpty(), "no filler for a message that did not go")
    }

    @Test fun theTurnLogsWhereItsTimeWent() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("go"); r.time(50)
        r.reply(working("run1"))
        r.draft("run1", "Hello there. More")
        r.time(5)
        r.out.finish(); r.go()
        r.reply(done("run1", "Hello there. More."))
        r.conversation.hangUp()
        val line = r.logs.single()
        assertTrue(line.startsWith("[voice] turn: sent +"), line)
        assertTrue("first sentence +" in line && "playing +" in line && "first text +" in line, line)
    }

    @Test fun aConnectionThatEndedIsOpenedAgainWithANewTokenAFewTimesThenTheConversationEnds() = runTest {
        val r = Rig(this).also { it.start() }
        assertTrue(r.sockets.opened.single().url.endsWith("token=tok1"))
        r.sockets.opened.last().listener.onClosed(); r.go(); r.time(1_000)
        assertEquals(2, r.sockets.opened.size)
        assertTrue(r.sockets.opened.last().url.endsWith("token=tok2"), "one token is used up by one connection")
        r.sockets.opened.last().listener.onClosed(); r.go(); r.time(2_000)
        r.sockets.opened.last().listener.onClosed(); r.go(); r.time(3_000)
        assertEquals(4, r.sockets.opened.size)
        assertTrue(r.conversation.bar.value.open)
        r.sockets.opened.last().listener.onClosed(); r.go()
        assertFalse(r.conversation.bar.value.open, "ended")
        assertEquals(listOf("The voice conversation ended: botdot lost the connection to ElevenLabs."), r.notices)
    }

    @Test fun aConnectionClosedTwiceByTheSocketIsOpenedAgainOnce() = runTest {
        val r = Rig(this).also { it.start() }
        val old = r.sockets.opened.single().listener
        old.onClosed(); old.onClosed(); r.go() // onClosing and then onClosed of the same connection (OkHttp)
        r.time(1_000)
        assertEquals(2, r.sockets.opened.size, "one reconnect, not two")
        old.onClosed(); r.go(); r.time(5_000) // late, from the connection that was left
        assertEquals(2, r.sockets.opened.size)
        assertTrue(r.conversation.bar.value.open)
    }

    @Test fun aSecondTurnSpokenWhileTheFirstIsSendingWaitsForItAndIsSentAfterIt() = runTest {
        val r = Rig(this).also { it.start() }
        r.holdSend = CompletableDeferred()
        r.said("first thing"); r.time(10)
        r.said("second thing"); r.time(10)
        assertEquals(listOf("first thing"), r.sent, "the second waits: it is not sent beside the first")
        r.holdSend!!.complete(Unit); r.go()
        assertEquals(listOf("first thing", "second thing"), r.sent, "both went, in the order they were said")
        assertTrue(r.notices.isEmpty(), "no line says one was not sent: ${r.notices}")
    }

    @Test fun aConnectionThatOpenedGivesBackItsFailures() = runTest {
        val r = Rig(this).also { it.start() }
        repeat(3) { r.sockets.opened.last().listener.onClosed(); r.go(); r.time(4_000); r.sockets.opened.last().listener.onOpen(); r.go() }
        r.sockets.opened.last().listener.onClosed(); r.go(); r.time(2_000)
        assertTrue(r.conversation.bar.value.open)
    }

    @Test fun aKeyElevenLabsRefusesEndsTheConversation() = runTest {
        val r = Rig(this).also { it.start() }
        r.sockets.opened.last().listener.onMessage("""{"message_type":"auth_error","error":"bad"}""")
        r.go()
        assertFalse(r.conversation.bar.value.open)
        assertEquals(listOf("ElevenLabs refused the voice conversation. Check the key and the plan in ElevenLabs."), r.notices)
        assertTrue(r.mic.stopped)
    }

    @Test fun aMicrophoneThatCantBeUsedIsToldAndEndsTheConversation() = runTest {
        val r = Rig(this)
        r.mic.fails = VoiceMic.Unavailable()
        r.conversation.start(); r.go()
        assertFalse(r.conversation.bar.value.open)
        assertEquals(listOf("Can't use the microphone. Allow it for botdot in Android's settings."), r.notices)
        assertTrue(r.sockets.opened.isEmpty())
    }

    @Test fun aMicrophoneThatCantBeUsedSaysWhereThisPhoneAllowsIt() = runTest {
        val r = Rig(this, mic = object : Mic(VoiceMic.Unavailable()) { override val refused = "Allow it in the iPhone's Settings." })
        r.conversation.start(); r.go()
        assertEquals(listOf("Allow it in the iPhone's Settings."), r.notices)
    }

    @Test fun hangingUpStopsTheVoiceAndClosesTheMicrophoneAndTheConnection() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("go"); r.time(10)
        r.reply(working("run1"))
        r.draft("run1", "One. Two. Three")
        r.conversation.hangUp()
        assertTrue(r.sockets.opened.single().closed)
        assertTrue(r.mic.stopped)
        assertFalse(r.conversation.bar.value.open)
        val stops = r.out.stops
        r.conversation.hangUp()
        assertEquals(stops, r.out.stops, "once")
        r.draft("run1", "One. Two. Three. Four. Five")
        r.reply(done("run1", "One. Two. Three. Four. Five."))
        assertEquals(listOf("One."), r.out.played, "nothing more is said")
        assertNull(r.sockets.opened.single().sent.singleOrNull { it.contains("committed") })
    }

    @Test fun aSendStillOnItsWayWhenTheOwnerHangsUpCanStillSayItWasNotSent() = runTest {
        val r = Rig(this).also { it.start() }
        r.holdSend = CompletableDeferred()
        r.said("go"); r.time(10)
        r.conversation.hangUp(); r.go()
        r.refuse = "Not sent: can't reach botdot."
        r.holdSend!!.complete(Unit); r.go()
        assertEquals(listOf("Not sent: can't reach botdot."), r.notices)
    }

    @Test fun theNoticesEndOnceTheConversationIsOverAndItsLastSendIs() = runTest {
        val r = Rig(this).also { it.start() }
        var ended = false
        backgroundScope.launch { r.conversation.notices.collect { }; ended = true }
        r.holdSend = CompletableDeferred()
        r.said("go"); r.time(10)
        r.conversation.hangUp(); r.go()
        assertFalse(ended, "a send is still on its way")
        r.holdSend!!.complete(Unit); r.go()
        assertTrue(ended)
    }

    @Test fun theNoticesEndAtOnceWhenNothingIsOnItsWay() = runTest {
        val r = Rig(this).also { it.start() }
        var ended = false
        backgroundScope.launch { r.conversation.notices.collect { }; ended = true }
        r.go()
        assertFalse(ended, "the conversation goes on")
        r.conversation.hangUp(); r.go()
        assertTrue(ended)
    }

    // ---------- a partial transcript pauses; the committed words stop (#2116) ----------

    private val reply = "Your next meeting is at nine with Anna. Then lunch with Bob at noon. After that you are free until four. And the last thing"

    private suspend fun speakingReply(test: TestScope, text: String = reply): Rig {
        val r = Rig(test).also { it.start() }
        r.said("what is on today"); r.time(10)
        r.reply(working("run1"))
        r.draft("run1", text)
        return r
    }

    @Test fun aPartialTranscriptThatLooksLikeTheOwnerOnlyPausesTheVoiceAndNothingIsAbortedOrLost() = runTest {
        val r = speakingReply(this)
        assertEquals(listOf("Your next meeting is at nine with Anna."), r.out.played)
        r.hear("hang on a second")
        assertEquals(1, r.out.pauses)
        assertEquals(0, r.out.stops)
        assertEquals(emptyList(), r.cancelled)
        r.draft("run1", "$reply, is at five. Then we are done")
        assertEquals(1, r.out.played.size, "nothing new starts while paused")
        assertEquals(listOf("what is on today"), r.sent, "a partial is no message")
    }

    @Test fun aPieceThatIsReadyWhilePausedStartsOnlyWhenTheVoiceCarriesOn() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("go"); r.time(10)
        r.reply(working("run1"))
        r.gates["One."] = CompletableDeferred()
        r.draft("run1", "One. Two. Three")
        r.hear("hang on a second")
        r.gates.getValue("One.").complete(Unit); r.go()
        assertEquals(emptyList(), r.out.played, "ready, but the voice is paused")
        r.said("")
        assertEquals(listOf("One."), r.out.played, "it starts when the voice carries on")
        assertEquals(0, r.out.resumes, "nothing was playing to resume: the piece starts")
    }

    @Test fun anEmptyCommittedTranscriptLetsTheVoiceCarryOnFromWhereItPaused() = runTest {
        val r = speakingReply(this)
        r.hear("mhm okay")
        r.draft("run1", "$reply, is at five. Then we are done.")
        r.said("")
        assertEquals(1, r.out.resumes)
        assertEquals(1, r.out.played.size, "the same piece plays on: it was not started again")
        assertEquals(listOf("what is on today"), r.sent)
        r.out.finish(); r.go()
        assertEquals(2, r.out.played.size, "and the next sentence follows")
    }

    @Test fun theVoiceHeardAgainIsNoInterruptionAndAPauseItCausedEndsWithIt() = runTest {
        val r = speakingReply(this)
        r.hear("Anna lunch noon")
        assertEquals(1, r.out.pauses)
        r.said("your next meeting is at nine with Anna")
        assertEquals(listOf("what is on today"), r.sent, "the voice heard again is no message")
        assertEquals(1, r.out.resumes)
        assertEquals(0, r.out.stops)
    }

    @Test fun withNoCommittedTranscriptWithinTwoSecondsOfTheLastPartialOneTheVoiceCarriesOnAndMoreWordsStartTheWaitAgain() = runTest {
        val r = speakingReply(this)
        r.hear("ahem")
        r.time(1500)
        assertEquals(0, r.out.resumes, "still paused")
        r.hear("ahem what about")
        r.time(1500)
        assertEquals(0, r.out.resumes, "the wait began again: 3 s after the first partial")
        r.time(600)
        assertEquals(1, r.out.resumes, "2 s after the last words it carries on")
        assertEquals(0, r.out.stops)
        assertEquals(listOf("what is on today"), r.sent)
    }

    @Test fun aCommittedTranscriptOfTheOwnerStopsTheVoiceForGoodAndSendsWhatWasLeftUnsaid() = runTest {
        val r = speakingReply(this)
        r.hear("wait wait")
        r.said("wait, repeat that"); r.time(10)
        assertEquals(1, r.out.stops)
        assertEquals(listOf("what is on today", "wait, repeat that"), r.sent)
        // What was playing (heard in part), what waited, and the sentence still growing.
        assertEquals("", r.unsaid[0])
        assertEquals(reply, r.unsaid[1])
        val before = r.spoken.size
        r.draft("run1", "$reply goes on. And on")
        assertEquals(before, r.spoken.size, "the rest of the reply is not said")
        r.time(3000)
        assertEquals(0, r.out.resumes, "and the voice does not carry on later")
    }

    @Test fun aSentenceAlreadySaidIsNotInWhatWasLeftUnsaid() = runTest {
        val r = speakingReply(this)
        r.out.finish(); r.go() // the first sentence is said
        r.hear("wait wait")
        r.said("no, stop")
        assertEquals("Then lunch with Bob at noon. After that you are free until four. And the last thing", r.unsaid.last())
    }

    @Test fun aFillerIsNoPartOfWhatWasLeftUnsaidAndNothingSaidMeansNothingCutOff() = runTest {
        val r = Rig(this).also { it.start() }
        r.said("what is on today"); r.time(10)
        r.time(600) // the filler plays
        assertTrue(r.out.played.isNotEmpty())
        r.said("never mind that please")
        assertEquals(listOf("", ""), r.unsaid)
    }

    @Test fun hangingUpWhilePausedStopsEverythingAndThePausesTimerDoesNotOutliveTheConversation() = runTest {
        val r = speakingReply(this)
        r.hear("wait wait")
        r.conversation.hangUp()
        r.time(3000)
        assertEquals(0, r.out.resumes)
        assertTrue(r.out.stops >= 1)
    }
}
