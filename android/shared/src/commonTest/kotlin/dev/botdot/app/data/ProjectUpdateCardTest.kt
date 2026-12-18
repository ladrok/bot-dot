package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json

/** A project update as a card of the block kit (#1755, docs/api.md "Consolidated project updates"): the data as both phones read it. */
class ProjectUpdateCardTest {
    private val quiet = """{"project":{"id":"p1","name":"Qwotz Development"},"since":"2026-11-24T09:00:00.000Z","summary":"Nothing needs you, 2 in progress",
        "pills":[{"level":"ok","text":"Nothing needs you"},{"level":"ok","text":"No blockers"},{"level":"info","text":"2 in progress"}],
        "needs":[],"blockers":[],"goals":[],"done":[],"decisions":[],
        "work":[{"botId":"infra","runId":"r1","name":"Infra Admin","text":"Plan the **database** copy","state":"working"},{"name":"Mail","text":"Decide on Brevo","state":"planned"}],
        "replies":[{"botId":"qa","runId":"r9","name":"QA Tester","text":"Three new issues","at":"2026-11-25T08:41:00.000Z"}],
        "quiet":"Nothing marked done, no goal figures, no new decisions."}"""
    private val busy = """{"project":{"id":"p1","name":"Qwotz Development"},"since":"","summary":"1 needs you, 1 blocker, 2 done, 2 in progress",
        "pills":[{"level":"warn","text":"1 needs you"},{"level":"err","text":"1 blocker"},{"level":"ok","text":"2 done"},{"level":"info","text":"2 in progress"}],
        "needs":[{"botId":"infra","cardId":"ask9","name":"Infra Admin","text":"May I sign in?"}],
        "blockers":[{"botId":"infra","runId":"r5","name":"Infra Admin","text":"No access"}],
        "goals":[{"id":"v1","name":"Version 1.0","value":"4","of":"of 6 steps","ratio":0.6667,"level":"ok"},{"id":"i","name":"Open issues","value":"19","of":"/ 10","ratio":1,"level":"warn"},{"id":"n","name":"Members","value":"12","level":"ok"}],
        "done":[{"id":"a","text":"Groq removed"},{"id":"b","text":"QA tests"}],"decisions":[{"id":"d1","text":"Mail goes through Brevo"}],
        "work":[{"chatId":"c1","name":"Chief","text":"","state":"working"},{"groupId":"g1","botId":"qa","name":"Team","text":"x","state":"asks"}],
        "replies":[]}"""
    private fun card(s: String) = ProjectUpdateCard.of(Json.parseToJsonElement(s))!!

    @Test fun aQuietUpdateReadsAsTheServerSentIt() {
        val u = card(quiet)
        assertEquals("p1", u.projectId)
        assertEquals("Qwotz Development", u.projectName)
        assertEquals("2026-11-24T09:00:00.000Z", u.since)
        assertEquals("Nothing needs you, 2 in progress", u.summary)
        assertEquals(listOf("ok" to "Nothing needs you", "ok" to "No blockers", "info" to "2 in progress"), u.pills.map { it.level to it.text })
        assertTrue(u.needs.isEmpty() && u.blockers.isEmpty() && u.goals.isEmpty() && u.done.isEmpty() && u.decisions.isEmpty())
        assertEquals(listOf("working", "planned"), u.work.map { it.state })
        assertEquals("Plan the **database** copy", u.work[0].text, "Markdown as the bot wrote it")
        assertEquals("Nothing marked done, no goal figures, no new decisions.", u.quiet)
        assertEquals("bot/qa", u.replies.single().destination)
        assertNull(u.work[1].destination, "a to-do of nobody opens nothing")
    }

    @Test fun aBusyUpdateCarriesEverySection() {
        val u = card(busy)
        assertEquals("ask9", u.needs.single().cardId)
        assertEquals("r5", u.blockers.single().runId)
        assertEquals(listOf("4", "19", "12"), u.goals.map { it.value })
        assertEquals(listOf("of 6 steps", "/ 10", ""), u.goals.map { it.of })
        assertEquals(listOf(0.6667f, 1f, null), u.goals.map { it.ratio })
        assertEquals(listOf("ok", "warn", "ok"), u.goals.map { it.level })
        assertEquals(listOf("Groq removed", "QA tests"), u.done)
        assertEquals(listOf("Mail goes through Brevo"), u.decisions)
        assertEquals("chief/c1", u.work[0].destination)
        assertEquals("group/g1", u.work[1].destination, "a team's chat before its bot's")
        assertNull(u.quiet)
        assertTrue(u.notes.isEmpty())
        assertEquals("", u.since)
    }

    @Test fun theTeamsWhoseReportIsMissingAreTheNotes() {
        val u = card(quiet.replace("\"quiet\":", "\"notes\":[\"No new recorded team report: Ops.\",\"Saved report unavailable for this update: Sales.\"],\"quiet\":"))
        assertEquals(listOf("No new recorded team report: Ops.", "Saved report unavailable for this update: Sales."), u.notes)
    }

    @Test fun whatIsNotAnUpdateIsNone() {
        assertNull(ProjectUpdateCard.of(null))
        assertNull(ProjectUpdateCard.of(Json.parseToJsonElement("\"x\"")))
        assertNull(ProjectUpdateCard.of(Json.parseToJsonElement("""{"summary":"x"}""")), "no project: not an update")
        val odd = ProjectUpdateCard.of(Json.parseToJsonElement("""{"project":{"name":"X"},"pills":"no","needs":[1,{"name":"A"}],"goals":[{"name":"G","ratio":9,"level":"zzz"}],"work":[{"state":"zzz","name":"W"}]}"""))!!
        assertEquals(0, odd.pills.size)
        assertEquals(1, odd.needs.size, "a row that is no object is dropped")
        assertEquals(1f, odd.goals.single().ratio, "a ratio is held to 0..1")
        assertEquals("ok", odd.goals.single().level, "a level to the kit's")
        assertEquals("working", odd.work.single().state)
    }

    @Test fun theListSaysTheOutcomeOfAnUpdateAndNothingElse() {
        val bot = Bot(id = "m", name = "Manager", description = "")
        val update = Json.parseToJsonElement(quiet)
        val run = Run(id = "r", botId = "m", kind = "project-update", status = "success", result = "Project update: Qwotz\n\nMarked done", updateValue = update)
        assertEquals("Nothing needs you, 2 in progress", botSub(bot, run, null))
        assertEquals("Project update: Qwotz Marked done", botSub(bot, run.copy(updateValue = null), null), "an older record keeps its text")
        assertEquals("Hello", botSub(bot, run.copy(kind = null, result = "Hello"), null), "a reply is no update")
        val message = ChiefMessage(role = "chief", projectUpdate = "k", updateValue = update)
        assertEquals("Qwotz Development", message.update?.projectName)
    }

    // A Needs you row follows its card (#1810; web: test/project-update-card-web.test.js): the cards that wait now, with where each opens.
    @Test fun theCardsThatWaitAreTheAsksAndTheRequestsTheAppHolds() {
        val group = kotlinx.serialization.json.JsonPrimitive("g1")
        val held = Needs(
            requests = listOf(LoginRequest(id = "req1", bot = BotRef("infra")), LoginRequest(id = "pay1", kind = "card")),
            asks = listOf(Ask(id = "ask1", bot = BotRef("qa")), Ask(id = "ask2", bot = BotRef("qa"), groupIdValue = group), Ask(id = "ask3")),
        )
        assertEquals(
            mapOf("req1" to "bot/infra", "pay1" to "needs", "ask1" to "bot/qa", "ask2" to "group/g1", "ask3" to "needs"),
            ProjectUpdateCard.waiting(held), "a team's chat before its bot's, the Chief's and nobody's cards in Needs you",
        )
        assertEquals(emptyMap(), ProjectUpdateCard.waiting(Needs()), "nothing waits: every card is gone")
        assertNull(ProjectUpdateCard.waiting(null), "not read yet: the rows stay as recorded")
        assertNull(ProjectUpdateCard.waiting(Needs(cardsRead = false)), "a list that failed to load is empty, not a list of nothing waiting: the rows stay as recorded")
    }

    // A question row follows whether its bot or group still asks it (#2068;  web: test/project-update-card-web.test.js).
    @Test fun aQuestionRowWaitsWhileItsBotOrGroupStillAsksIt() {
        fun row(bot: String? = null, group: String? = null, run: String? = null, card: String? = null, chat: String? = null) =
            ProjectUpdateCard.Row(bot, group, chat, run, card, "X", "Q?", "working", null)
        fun asks(run: String, vararg open: String) = Json.parseToJsonElement("""{"text":"Q?","runId":"$run","open":[${open.joinToString(",") { "{\"runId\":\"$it\"}" }}]}""")
        val asking = Bot(id = "mk", name = "Launch Marketer", description = "", asksValue = asks("r7"))
        val quiet = Bot(id = "mk", name = "Launch Marketer", description = "")
        val q = row(bot = "mk", run = "r7")
        assertEquals(true, ProjectUpdateCard.stillAsks(q, listOf(asking), emptyList()))
        assertEquals(false, ProjectUpdateCard.stillAsks(q, listOf(quiet), emptyList()), "answered: no longer asked")
        assertEquals(false, ProjectUpdateCard.stillAsks(q, listOf(asking.copy(asksValue = asks("r9"))), emptyList()), "a newer question is not this one")
        assertEquals(true, ProjectUpdateCard.stillAsks(q, listOf(asking.copy(asksValue = asks("r9", "r9", "r7"))), emptyList()), "one of its open questions")
        assertEquals(false, ProjectUpdateCard.stillAsks(q, emptyList(), emptyList()), "a bot that is gone asks nothing")
        assertEquals(true, ProjectUpdateCard.stillAsks(q, null, null), "bots not read yet: as recorded")
        val g = row(bot = "infra", group = "g1", run = "r8")
        val group = Group(id = "g1", name = "Team", asksValue = Json.parseToJsonElement("""{"botId":"infra","runId":"r8"}"""))
        assertEquals(true, ProjectUpdateCard.stillAsks(g, emptyList(), listOf(group)))
        assertEquals(false, ProjectUpdateCard.stillAsks(g, listOf(asking), listOf(group.copy(asksValue = null))), "the group's question ended")
        assertEquals(true, ProjectUpdateCard.stillAsks(g, emptyList(), null), "groups not read yet: as recorded")
        assertEquals(true, ProjectUpdateCard.stillAsks(row(bot = "mk", run = "r7", card = "c1"), emptyList(), emptyList()), "a row with a card follows its card")
        assertEquals(true, ProjectUpdateCard.stillAsks(row(chat = "c1", run = "r7"), emptyList(), emptyList()), "a question of the Chief's is drawn as recorded")
        assertEquals(true, ProjectUpdateCard.stillAsks(row(bot = "mk"), emptyList(), emptyList()), "no run: as recorded")
    }

    // What a row does when tapped (Android's ProjectUpdateCardUi, iOS's ProjectUpdateCardView), for the chat it is drawn in.
    @Test fun aNeedsYouRowWithACardOpensItWhileItWaits() {
        val x = ProjectUpdateCard.Row("infra", null, null, null, "ask9", "Infra Admin", "May I?", "working", null)
        assertEquals(ProjectUpdateCard.Act("Open card", "bot/infra", reply = false, gone = null), ProjectUpdateCard.need(x, mapOf("ask9" to "bot/infra"), null, null, "bot/infra"),
            "a card opens where it waits, also from its own chat")
        assertEquals(ProjectUpdateCard.Act("Open card", "needs", reply = false, gone = null), ProjectUpdateCard.need(x, null, null, null, null), "cards not read yet: Needs you")
        val gone = ProjectUpdateCard.need(x, emptyMap(), null, null, null)
        assertEquals("This no longer waits for your OK.", gone.gone)
        assertEquals(false, gone.acts, "a card that no longer waits has no button")
    }

    @Test fun aNeedsYouQuestionOpensItsChatOrRepliesInIt() {
        val asking = Bot(id = "mk", name = "M", description = "", asksValue = Json.parseToJsonElement("""{"text":"Q?","runId":"r7"}"""))
        val x = ProjectUpdateCard.Row("mk", null, null, "r7", null, "M", "Q?", "working", null)
        assertEquals(ProjectUpdateCard.Act("Open chat", "bot/mk", reply = false, gone = null), ProjectUpdateCard.need(x, emptyMap(), listOf(asking), null, "chief/c1"))
        assertEquals(ProjectUpdateCard.Act("Reply", null, reply = true, gone = null), ProjectUpdateCard.need(x, emptyMap(), listOf(asking), null, "bot/mk"), "in its own chat: Reply")
        val answered = ProjectUpdateCard.need(x, emptyMap(), listOf(asking.copy(asksValue = null)), null, "chief/c1")
        assertEquals("This no longer waits for you.", answered.gone)
        assertEquals(false, answered.acts)
        assertEquals(false, ProjectUpdateCard.need(x.copy(botId = null), emptyMap(), null, null, null).acts, "nowhere to go: no button")
    }

    @Test fun aBlockerAndARowOpenTheirChat() {
        val x = ProjectUpdateCard.Row("infra", null, null, "r5", null, "Infra Admin", "No access", "working", null)
        assertEquals(ProjectUpdateCard.Act("Open chat", "bot/infra", reply = false, gone = null), ProjectUpdateCard.blocker(x, null))
        assertEquals(ProjectUpdateCard.Act("Reply", null, reply = true, gone = null), ProjectUpdateCard.blocker(x, "bot/infra"))
        assertEquals(ProjectUpdateCard.Act("", "bot/infra", reply = false, gone = null), ProjectUpdateCard.row(x, "group/g1"))
        assertEquals(true, ProjectUpdateCard.row(x, "bot/infra").reply)
        assertEquals(false, ProjectUpdateCard.row(x.copy(botId = null), null).acts)
    }

    @Test fun aRowsHeadIsItsBotsTheChiefsOrNone() {
        val bot = Bot(id = "qa", name = "QA", description = "")
        val u = card(busy)
        assertEquals(Overviews.Head.Chief, ProjectUpdateCard.head(u.work[0], listOf(bot)))
        assertEquals(Overviews.Head.Of(bot), ProjectUpdateCard.head(card(quiet).replies.single(), listOf(bot)))
        assertNull(ProjectUpdateCard.head(card(quiet).work[1], listOf(bot)), "nowhere to go: no head")
    }

    @Test fun aRouteIsAPlace() {
        assertEquals(ProjectUpdateCard.Place.Bot("b1"), ProjectUpdateCard.place("bot/b1"))
        assertEquals(ProjectUpdateCard.Place.Group("g1"), ProjectUpdateCard.place("group/g1"))
        assertEquals(ProjectUpdateCard.Place.Chief("c1"), ProjectUpdateCard.place("chief/c1"))
        assertEquals(ProjectUpdateCard.Place.Chief(null), ProjectUpdateCard.place("chief/"))
        assertEquals(ProjectUpdateCard.Place.Needs, ProjectUpdateCard.place("needs"))
        assertNull(ProjectUpdateCard.place("bot/"))
        assertNull(ProjectUpdateCard.place("room/r1"))
    }

    @Test fun aGoalsBarIsOkUnlessItWarnsOrFails() {
        assertEquals(listOf("ok", "warn", "err", "ok", "ok"), listOf("ok", "warn", "err", "info", "plan").map { ProjectUpdateCard.barLevel(it) })
    }

    @Test fun aRunShowsItsCardOnceItFinished() {
        val run = Run(id = "r", botId = "m", kind = "project-update", status = "success", projectUpdate = "k", updateValue = Json.parseToJsonElement(quiet))
        assertEquals("Qwotz Development", run.updateCard?.projectName)
        assertEquals("k", run.updateKey)
        assertEquals("r", run.copy(projectUpdate = null).updateKey)
        assertNull(run.copy(status = "error").updateCard, "one that failed shows why")
    }

    @Test fun aRowInProgressSaysItsStateInAPill() {
        assertEquals(ProjectUpdateCard.Pill("info", "Working"), ProjectUpdateCard.statePill("working"))
        assertEquals(ProjectUpdateCard.Pill("plan", "To-do"), ProjectUpdateCard.statePill("planned"))
        assertEquals(ProjectUpdateCard.Pill("warn", "Asks"), ProjectUpdateCard.statePill("asks"))
    }

    @Test fun aCardWithNothingButItsPillsDoesNotUnfold() {
        assertEquals(true, card(quiet).hasBody)
        val bare = ProjectUpdateCard.of(Json.parseToJsonElement("""{"project":{"id":"p","name":"P"},"pills":[{"level":"ok","text":"Nothing needs you"}]}"""))!!
        assertEquals(false, bare.hasBody)
        assertEquals("Project update", bare.subtitle, "no period: what it is")
        assertTrue(card(quiet).subtitle.startsWith("Update since "))
    }

    @Test fun theChiefsLineCarriesTheUpdateForItsCard() {
        val m = ChiefMessage(role = "chief", text = "Project update: Qwotz", projectUpdate = "k1", updateValue = Json.parseToJsonElement(quiet))
        val line = chiefLine(m, 0, "", emptySet())
        assertEquals("Qwotz Development", line.update?.projectName)
        assertEquals("k1", line.updateKey)
        assertNull(chiefLine(m.copy(pending = true), 0, "", emptySet()).update, "a reply being written has no card")
        assertNull(chiefLine(m.copy(updateValue = null), 0, "", emptySet()).update, "an older server's: its text")
    }
}
