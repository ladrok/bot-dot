package dev.botdot.app.data

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Spaces (#840): which projects are spaces, their counts, the space a device opens again (a gone project is Home,
 * the old "company" place is the project it showed), and the chat a space opens with.
 */
class SpacesTest {
    private val features = listOf(CompanySetup.FEATURE, CompanySetup.MANY, Groups.TEAM_CHATS)
    private val growth = CompanyTeam(id = "t1", name = "Growth", bots = listOf("b1", "b2"), lead = "b2")
    private val shop = Company(id = "p1", name = "Shop", color = "#34c759", teams = listOf(growth))
    private val gym = Company(id = "p2", name = "Gym")
    private val old = Company(id = "p3", name = "Old", archived = true)
    private val asking = JsonObject(mapOf("text" to JsonPrimitive("Which day?")))
    private val bots = listOf(
        Bot(id = "b1", name = "Scout", asksValue = asking),
        Bot(id = "b2", name = "Writer"),
        Bot(id = "home", name = "Cook", asksValue = asking),
    )

    @Test fun theOpenProjectsAreSpacesInTheirOrder() {
        assertEquals(listOf("p1", "p2"), Spaces.projects(features, listOf(shop, gym, old), null).map { it.id })
        assertEquals(emptyList<Company>(), Spaces.projects(listOf("other"), listOf(shop), null))
        // An older botdot with one company: that one.
        assertEquals(listOf("p1"), Spaces.projects(listOf(CompanySetup.FEATURE), emptyList(), shop).map { it.id })
        assertEquals(emptyList<Company>(), Spaces.projects(listOf(CompanySetup.FEATURE), emptyList(), null))
    }

    @Test fun aSpaceCountsWhatItsBotsAsk() {
        val waiting = listOf(Waiting("#fff", "Allow?", bot = "b2"), Waiting("#fff", "Allow?", bot = "home"), Waiting(null, "Chief's"))
        val list = Spaces.list(listOf(shop, gym), bots, waiting)
        assertEquals(listOf(Spaces.Space("p1", "Shop", "#34c759", 2), Spaces.Space("p2", "Gym", ManyProjects.DEFAULT_COLOR, 0)), list)
    }

    // ---------- what waits in a project: the square's count (ADR 132, #1826) ----------

    private val teamChat = Group(id = "g-growth", team = "t1")
    private fun card(id: String, bot: String? = null, group: String? = null, chat: String? = null) = Ask(
        id = id, kind = "bot-change", bot = bot?.let { BotRef(id = it) },
        groupIdValue = group?.let { JsonPrimitive(it) }, chatIdValue = chat?.let { JsonPrimitive(it) },
    )

    @Test fun aMembersQuestionInATeamChatLightsTheSquare() {
        assertEquals(0, Spaces.projectWaits(gym, bots, emptyList(), listOf(teamChat)))
        val asked = teamChat.copy(asksValue = JsonObject(mapOf("botId" to JsonPrimitive("b2"), "text" to JsonPrimitive("Which?"))))
        val list = Spaces.list(listOf(shop, gym), emptyList(), emptyList(), listOf(asked))
        assertEquals(listOf(1, 0), list.map { it.asks })
        // A card asked in that chat is its one wait: the question is not counted over it.
        val needs = Needs(asks = listOf(card("a1", group = "g-growth")))
        assertEquals(1, Spaces.projectWaits(shop, emptyList(), emptyList(), listOf(asked), needs))
    }

    @Test fun aCardInTheProjectsChiefChatLightsTheSquare() {
        val chiefs = shop.copy(chiefChat = "cc1")
        assertEquals(0, Spaces.projectWaits(chiefs, emptyList(), emptyList(), emptyList(), Needs(asks = listOf(card("a1", chat = "cc-other")))))
        val list = Spaces.list(listOf(chiefs, gym), emptyList(), emptyList(), emptyList(), Needs(asks = listOf(card("a1", chat = "cc1"), card("a2", bot = "b9", chat = "cc1"))))
        assertEquals(listOf(2, 0), list.map { it.asks })
    }

    @Test fun aTeamChatCardOfABotThatIsCountedAlreadyIsNotCountedTwice() {
        val waiting = listOf(Waiting("#fff", "Allow?", bot = "b2", group = "g-growth"))
        val needs = Needs(asks = listOf(card("a1", bot = "b2", group = "g-growth"), card("a2", group = "g-growth"), card("a3", bot = "outsider", group = "g-growth")))
        // b2's own ask (once), and the two cards of the chat from the Chief and from a bot of no team here.
        assertEquals(3, Spaces.projectWaits(shop, listOf(Bot(id = "b2", name = "Writer")), waiting, listOf(teamChat), needs))
        // A bot of the project itself, outside its teams.
        assertEquals(1, Spaces.projectWaits(shop.copy(bots = listOf("home")), listOf(Bot(id = "home", name = "Cook")), listOf(Waiting("#fff", "Allow?", bot = "home")), emptyList(), null))
    }

    @Test fun aBoardCardWhoseNextQuestionWaitsLightsTheSquare() {
        val open = ProjectCard(id = "k1", state = "asking", questions = listOf(CardQuestion("Which?")))
        val answered = ProjectCard(id = "k2", state = "asking", questions = listOf(CardQuestion("Which?")), answers = listOf(CardAnswer("Which?", "x")))
        val unasked = ProjectCard(id = "k3", state = "asking")
        val ready = ProjectCard(id = "k4", state = "ready")
        assertEquals(1, Spaces.projectWaits(shop.copy(cards = listOf(open, answered, unasked, ready)), emptyList(), emptyList()))
        assertEquals(0, Spaces.projectWaits(shop, emptyList(), emptyList()))
    }

    @Test fun aWorkingBotsQuestionIsNotCountedYet() {
        val working = listOf(Bot(id = "b1", name = "Scout", running = true, asksValue = asking))
        assertEquals(0, Spaces.asksOf(working, emptyList())("b1"))
    }

    @Test fun theDeviceOpensTheSpaceItWasIn() {
        val ids = listOf("p1", "p2")
        assertEquals("p2", Spaces.remembered("p2", ids, null))
        assertEquals(Spaces.HOME, Spaces.remembered("gone", ids, "p2"))
        assertEquals(Spaces.HOME, Spaces.remembered(null, ids, "p2"))
        // The switch was on Projects before spaces: the project it showed, else the first, else Home.
        assertEquals("p2", Spaces.remembered(Spaces.LEGACY_PROJECTS, ids, "p2"))
        assertEquals("p1", Spaces.remembered(Spaces.LEGACY_PROJECTS, ids, "gone"))
        assertEquals(Spaces.HOME, Spaces.remembered(Spaces.LEGACY_PROJECTS, emptyList(), null))
    }

    @Test fun aGoneProjectFallsBackToHome() {
        assertEquals("p1", Spaces.still("p1", listOf("p1")))
        assertEquals(Spaces.HOME, Spaces.still("p1", listOf("p2")))
        assertEquals(Spaces.HOME, Spaces.still(Spaces.HOME, emptyList()))
    }

    @Test fun aProjectOpensItsManagerOrItsOwnChiefNeverItsFirstTeam() {
        val supported = features + listOf(ManyProjects.MANAGER_BOT, ManyProjects.CHIEF)
        val running = shop.copy(phase = "running", lead = "b2", chiefChat = "c-shop")
        assertEquals("bot/b2", Spaces.defaultChat(running, bots, supported))
        assertEquals("chief/c-shop", Spaces.defaultChat(running.copy(lead = null), bots, supported))
        assertEquals("chief/c-shop", Spaces.defaultChat(running.copy(lead = "gone"), bots, supported))
        assertEquals("chief/c-gym", Spaces.defaultChat(gym.copy(phase = "running", chiefChat = "c-gym"), bots, supported))
        assertEquals("project-chief/p1", Spaces.defaultChat(running.copy(lead = null, chiefChat = null), bots, supported))
        assertEquals("project-chief/p1", Spaces.defaultChat(running.copy(chiefChat = null), bots, listOf(ManyProjects.CHIEF))) // one-company server
        assertEquals("chief/c-shop", Spaces.defaultChat(running, bots, listOf(ManyProjects.CHIEF)))
        assertEquals(Spaces.CHIEF, Spaces.defaultChat(running, bots, features)) // older server
        assertEquals(Spaces.CHIEF, Spaces.defaultChat(null, bots, supported)) // Home
        assertEquals(null, Spaces.defaultChat(shop, bots, supported)) // setup
        assertEquals(null, Spaces.defaultChat(running, null, supported)) // bots still loading
        assertEquals("chief/c-shop", Spaces.defaultChat(running.copy(lead = null), null, supported)) // no need for bots
    }

    @Test fun homesNeedsYouListsAllAndAProjectOnlyItsOwn() {
        val waiting = listOf(Waiting("#fff", "Allow?", bot = "b2"), Waiting("#fff", "Allow?", bot = "home"), Waiting(null, "Chief's"))
        assertEquals(listOf("b2"), Spaces.needsIn(shop, waiting).map { it.bot })
        assertEquals(emptyList<Waiting>(), Spaces.needsIn(gym, waiting))
        val marks = Spaces.spaceOfBot(listOf(shop, gym))
        assertEquals("Shop", marks["b2"]?.name)
        assertEquals(null, marks["home"])
    }

    @Test fun aProjectAlsoListsWhatWasAskedInItsTeamChatsAndNothingOfOtherBots() {
        val chats = listOf(Group(id = "g1", team = "t1"), Group(id = "g2"))
        val waiting = listOf(
            Waiting(null, "Chief in the team chat", group = "g1"),
            Waiting("#fff", "Cook in the team chat", bot = "home", group = "g1"),
            Waiting(null, "Chief's own chat"),
            Waiting("#fff", "Cook in a group of no team", bot = "home", group = "g2"),
            Waiting("#fff", "Writer", bot = "b2"),
        )
        assertEquals(listOf("Chief in the team chat", "Cook in the team chat", "Writer"), Spaces.needsIn(shop, waiting, chats).map { it.text })
        assertEquals(emptyList<Waiting>(), Spaces.needsIn(gym, waiting, chats))
        assertEquals(5, waiting.size) // Home lists all of it
    }

    @Test fun aProjectsQuestionsAreItsTeamBotsOnly() {
        assertEquals(listOf("b1"), Spaces.askingIn(shop, bots) { it.asks != null }.map { it.id })
        assertEquals(emptyList<Bot>(), Spaces.askingIn(gym, bots) { it.asks != null })
    }

    @Test fun aMembersAskIsDrawnUnderItsLeadInTheProject() {
        assertEquals("b2", Spaces.leadOf(shop, "b1"))
        assertEquals(null, Spaces.leadOf(shop, "b2"))
        assertEquals(null, Spaces.leadOf(shop, "home"))
        assertEquals(null, Spaces.leadOf(shop, null))
        val team = listOf(Bot(id = "b1", name = "Scout", color = "#111111"), Bot(id = "b2", name = "Writer", color = "#ff9500"))
        val shown = Spaces.underLeads(shop, listOf(Waiting("#111111", "Scout asks to browse the web", bot = "b1", permission = "a1"), Waiting("#222222", "Lead's own", bot = "b2")), team)
        assertEquals("#ff9500", shown[0].color)
        assertEquals("b1", shown[0].bot) // its chat and its card stay the member's
        assertEquals("a1", shown[0].permission)
        assertEquals("Scout asks to browse the web", shown[0].text)
        assertEquals("#222222", shown[1].color)
    }

    @Test fun aTeamsWaitsNameItsBotsAndItsChatAndABotOnItsHomeTeamOnly() {
        val dev = CompanyTeam(id = "dev", name = "Dev", bots = listOf("coder", "qa", "mgr"), lead = "mgr")
        val test = CompanyTeam(id = "test", name = "Testing", bots = listOf("load", "qa"), lead = "qa")
        val project = Company(id = "p", name = "Qwotz", teams = listOf(dev, test))
        val groups = listOf(Group(id = "g-dev", team = "dev"), Group(id = "g-test", team = "test"), Group(id = "g-other"))
        val waiting = listOf(
            Waiting(null, "", bot = "coder"),
            Waiting(null, "", bot = "load", group = "g-test"), // asked in the team chat
            Waiting(null, "", bot = "qa"),
            Waiting(null, "", bot = "outsider"),
        )
        assertEquals(
            mapOf("dev" to Spaces.TeamWait(listOf("coder", "mgr"), 0), "test" to Spaces.TeamWait(listOf("qa"), 1)),
            Spaces.teamWaits(project, waiting, groups, asking = listOf("mgr")),
        )
        assertEquals("test", Spaces.homeTeam(project, "qa")) // it leads Testing
        assertEquals(null, Spaces.homeTeam(project, "outsider"))
    }

    @Test fun aTeamChatsKeyWaitsWhenItsTeamsChipWouldACardOrQuestionOfAMemberIncluded() {
        val dev = CompanyTeam(id = "dev", name = "Dev", bots = listOf("coder", "qa"), lead = "coder")
        val ops = CompanyTeam(id = "ops", name = "Ops", bots = listOf("ops1"), lead = "ops1")
        val one = Company(id = "p1", name = "One", teams = listOf(dev, ops))
        val two = Company(id = "p2", name = "Two", teams = listOf(CompanyTeam(id = "bot", name = "Bot", bots = listOf("b1"), lead = "b1")))
        val groups = listOf(Group(id = "g-dev", team = "dev"), Group(id = "g-ops", team = "ops"), Group(id = "g-bot", team = "bot"), Group(id = "g-adhoc"), Group(id = "g-gone", team = "gone"))
        val projects = listOf(one, two)
        // A member's card waits: its home team's key says Needs you, the others do not.
        assertEquals(setOf("g-dev"), Spaces.teamKeysWaiting(projects, listOf(Waiting(null, "", bot = "qa")), groups))
        // A member's question in its own chat counts too.
        assertEquals(setOf("g-ops"), Spaces.teamKeysWaiting(projects, emptyList(), groups, asking = listOf("ops1")))
        // A card asked in the team's chat, a question a member put there.
        assertEquals(setOf("g-ops"), Spaces.teamKeysWaiting(projects, listOf(Waiting(null, "", bot = "x", group = "g-ops")), groups))
        // Nothing waits, a bot in no team, no projects: no key lights; a group that is no team's chat never does.
        assertEquals(emptySet<String>(), Spaces.teamKeysWaiting(projects, emptyList(), groups))
        assertEquals(emptySet<String>(), Spaces.teamKeysWaiting(projects, listOf(Waiting(null, "", bot = "loner")), groups))
        assertEquals(emptySet<String>(), Spaces.teamKeysWaiting(emptyList(), listOf(Waiting(null, "", bot = "qa")), groups))
        // The same answer as the chip: a team the chip lights is a key that waits.
        val waiting = listOf(Waiting(null, "", bot = "coder"))
        assertEquals(true, Spaces.teamWaits(one, waiting, groups)["dev"]?.bots?.isNotEmpty() == true && "g-dev" in Spaces.teamKeysWaiting(projects, waiting, groups))
        // Working still comes before Needs you on the key.
        assertEquals(Keypad.StatusKind.WORKING, Keypad.groupStatus(Group(id = "g-dev", team = "dev"), working = true, asks = true).kind)
        assertEquals(Keypad.StatusKind.NEEDS, Keypad.groupStatus(Group(id = "g-dev", team = "dev"), asks = "g-dev" in Spaces.teamKeysWaiting(projects, waiting, groups)).kind)
    }
}
