package dev.botdot.app.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Settings' rows the iPhone draws as Android does (#2333): Appearance, Version, Updates' When and Update now, Backups,
 * Feedback to the developers, Sign-ins, Usage's totals and custom days, and Proxy.
 */
class SettingsRowsTest {
    private fun TestScope.store(): Store = Store(backgroundScope, MutableStateFlow(null))

    @AfterTest fun advancedAsBefore() = Advanced.take(null, null)

    @Test fun appearanceIsTheDevicesUnlessChosenAndOffersThree() {
        assertEquals(listOf("system", "light", "dark"), Appearance.choices.map { it.id })
        assertEquals(listOf("System", "Light", "Dark"), Appearance.choices.map { it.label })
        assertEquals(Appearance.System, Appearance.of(null))
        assertEquals(Appearance.System, Appearance.of("sepia"))
        assertEquals(Appearance.Light, Appearance.of("light"))
        assertTrue(Appearance.System.dark(true))
        assertFalse(Appearance.System.dark(false))
        assertFalse(Appearance.Light.dark(true))
        assertTrue(Appearance.Dark.dark(false))
    }

    private fun botdot(
        features: String = "\"accounts\",\"advanced\",\"token-usage\",\"backup-download\"",
        advanced: Boolean = true,
        session: String = """{"updates":true}""",
        update: String = """{"when":"night","canUpdate":true,"busy":false,"ready":{"version":"abc1234","deadline":"2026-12-20T03:00:00Z"}}""",
        backups: String = """{"offsite":{"state":"failed","lastSuccess":"2026-11-04T02:14:00Z"},"minPassphrase":12}""",
    ) = FakeServer { r ->
        when {
            r.path == "/api/settings" -> 200 to """{"settings":{"advanced":$advanced}}"""
            r.path == "/api/setup" -> 200 to "{}"
            r.path == "/api/version" -> 200 to """{"version":"0.1.0","short":"659cb5e","features":[$features]}"""
            r.path == "/front-door/session" -> 200 to session
            r.path == "/front-door/update" && r.method == "GET" -> 200 to update
            r.path == "/front-door/update" -> 200 to """{"when":"manual","canUpdate":true}"""
            r.path == "/front-door/update/now" -> 200 to """{"when":"night","asked":true}"""
            r.path == "/front-door/update/notes" -> 404 to "{}"
            r.path == "/front-door/feedback-to-developers" -> 200 to "{}"
            r.path == "/api/backups" -> 200 to backups
            r.path == "/api/backups/download" -> 200 to """{"url":"/api/backups/download/x1","name":"botdot-backup.tar.age"}"""
            r.path == "/api/usage" && r.query.isEmpty() -> 200 to """{"from":"2026-11-14","to":"2026-11-14","today":"2026-11-14"}"""
            r.path == "/api/usage" -> 200 to """{"from":"${r.query.substringAfter("from=").substringBefore('&')}","to":"2026-11-14","today":"2026-11-14",
                "totals":{"inputTokens":1200,"outputTokens":300,"totalTokens":1500},"days":[{"day":"2026-11-13","totalTokens":500},{"day":"2026-11-14","totalTokens":1000}],"bots":[]}"""
            else -> 404 to "{}"
        }
    }

    @Test fun versionShowsOnlyWithAdvancedOn() = runTest {
        val on = AppSettingsDesk(botdot().api, store()).also { it.load() }.state.value
        assertEquals("App 1.0 (7) · Server 0.1.0 (659cb5e)", on.versionLine("1.0 (7)"))
        Advanced.take(null, null)
        val off = AppSettingsDesk(botdot(advanced = false).api, store()).also { it.load() }.state.value
        assertNull(off.versionLine("1.0 (7)"))
    }

    @Test fun updatesOfferWhenAndUpdateNowWarnsOnlyABusyAccount() = runTest {
        val server = botdot()
        val desk = AppSettingsDesk(server.api, store())
        desk.load()
        val s = desk.state.value
        assertEquals(listOf("ready", "night", "manual"), s.updateWhens.map { it.id })
        assertEquals("night", s.update?.updateWhen)
        assertTrue(s.update?.canUpdate == true)
        assertEquals("Your account moves to the new version.", s.updateNowWarning)
        desk.setUpdateWhen("manual")
        assertEquals("manual", desk.state.value.update?.updateWhen)
        assertEquals("manual", Api.JSON.parseToJsonElement(server.posts().last().body).jsonObject["when"]?.jsonPrimitive?.content)
        desk.updateNow()
        assertEquals("/front-door/update/now", server.posts().last().path)
        assertTrue(desk.state.value.update?.moving == true)
    }

    @Test fun anAnswerThatDoesNotSayBusyKeepsTheWarning() = runTest {
        val desk = AppSettingsDesk(botdot(update = """{"when":"night","canUpdate":true}""").api, store())
        desk.load()
        assertEquals("Your account moves to the new version: your bots restart, and work still running stops.", desk.state.value.updateNowWarning)
    }

    @Test fun backupsSayTheStateWhenTheLastGoodOneWasAndDownloadOnlyWithTwoMatchingPassphrases() = runTest {
        val server = botdot()
        val desk = AppSettingsDesk(server.api, store())
        desk.load()
        val s = desk.state.value
        assertEquals("Failed", s.backupValue)
        assertEquals("Last backup " + chatClock("2026-11-04T02:14:00Z"), s.backupLastGood)
        assertTrue(s.showsBackupDownload)
        assertFalse(s.canDownloadBackup("short"))
        assertTrue(s.canDownloadBackup("a long passphrase"))
        assertNull(desk.downloadBackup("a long passphrase", "another one"))
        assertEquals("The two don't match", desk.state.value.error)
        assertTrue(server.posts().none { it.path == "/api/backups/download" })
        val asked = desk.downloadBackup("a long passphrase", "a long passphrase")
        assertEquals("botdot-backup.tar.age", asked?.name)
        assertNull(desk.state.value.error)
        assertFalse(desk.state.value.preparing)
        assertEquals("a long passphrase", Api.JSON.parseToJsonElement(server.posts().last().body).jsonObject["passphrase"]?.jsonPrimitive?.content)
    }

    @Test fun noDownloadFromAServerWithoutIt() = runTest {
        val desk = AppSettingsDesk(botdot(features = "\"accounts\"", backups = """{"offsite":{"state":"off"}}""").api, store())
        desk.load()
        assertEquals("Off", desk.state.value.backupValue)
        assertNull(desk.state.value.backupLastGood)
        assertFalse(desk.state.value.showsBackupDownload)
    }

    @Test fun feedbackToTheDevelopersIsASwitchOnlyWhereTheFrontDoorAsks() = runTest {
        val asks = botdot(session = """{"feedbackAsk":true,"feedbackTo":"developers"}""")
        val desk = AppSettingsDesk(asks.api, store())
        desk.load()
        assertEquals(true, desk.state.value.feedbackToDevelopers)
        assertTrue(desk.state.value.showsSignIns)
        desk.setFeedbackToDevelopers(false)
        val sent = asks.posts().single { it.path == "/front-door/feedback-to-developers" }
        assertEquals("false", Api.JSON.parseToJsonElement(sent.body).jsonObject["on"]?.jsonPrimitive?.content)
        assertEquals(1, desk.state.value.savedAt)
        assertNull(AppSettingsDesk(botdot(session = "{}").api, store()).also { it.load() }.state.value.feedbackToDevelopers)
        assertFalse(AppSettingsDesk(botdot(features = "\"advanced\"").api, store()).also { it.load() }.state.value.showsSignIns)
    }

    @Test fun usageShowsTotalsWithAdvancedBarsForSeveralDaysAndCustomDays() = runTest {
        val server = botdot()
        val desk = AppSettingsDesk(server.api, store())
        desk.load()
        val s = desk.state.value
        assertEquals(Usage.Preset.entries, s.presets)
        assertEquals(listOf("Input tokens", "Output tokens", "Cache read", "Cache write", "All tokens"), s.usageTotals.map { it.label })
        assertEquals("1,200", s.usageTotals.first().value)
        assertEquals(listOf(0.5f, 1f), s.usageBars)
        assertEquals("13 Nov", s.usageFirstDay)
        desk.pickUsage(Usage.Preset.CUSTOM)
        assertEquals(Usage.Preset.CUSTOM, desk.state.value.usage.preset)
        val asked = server.sent().size
        desk.showUsage("2026-11-01", "bad", "from")
        assertEquals(asked, server.sent().size, "no range: nothing asked")
        desk.showUsage("2026-11-01", "2026-11-14", "from")
        assertEquals("2026-11-01", desk.state.value.usageFrom)
        assertEquals(Usage.Preset.CUSTOM, desk.state.value.usage.preset)
        Advanced.take(null, null)
        val off = AppSettingsDesk(botdot(advanced = false).api, store()).also { it.load() }.state.value
        assertTrue(off.usageTotals.isEmpty(), "no tokens without Advanced")
    }

    private fun proxies() = FakeServer { r ->
        when {
            r.path == "/api/proxies" && r.method == "GET" -> 200 to """{"proxies":[{"id":"p1","name":"Home","host":"1.2.3.4","port":1080,"lastTest":{"ok":false,"error":"timed out"}}],"default":""}"""
            r.path == "/api/proxies/default" -> 200 to """{"proxies":[{"id":"p1","name":"Home","host":"1.2.3.4","port":1080}],"default":"p1"}"""
            r.path == "/api/proxies/test" -> 400 to """{"error":"Can't reach it."}"""
            r.path.endsWith("/test") -> 200 to """{"ok":true}"""
            r.path == "/api/proxies" -> 200 to """{"proxy":{"id":"p2","name":"Work"}}"""
            r.method == "DELETE" -> 200 to """{"proxies":[],"default":""}"""
            else -> 404 to "{}"
        }
    }

    @Test fun proxyShowsWhatTheBotsUseAndEachProxysLastTest() = runTest {
        val server = proxies()
        val desk = ProxiesDesk(server.api)
        desk.load()
        val s = desk.state.value
        assertEquals("None", s.value)
        assertEquals(listOf("", "p1"), s.choices.map { it.id })
        assertEquals("Timed out", ProxiesDesk.line(s.list!!.proxies.single()))
        desk.setDefault("p1")
        assertEquals("Home", desk.state.value.value)
        assertEquals(1, desk.state.value.savedAt)
        desk.test("p1")
        assertFalse(desk.state.value.isTesting("p1"))
        assertTrue(server.posts().any { it.path == "/api/proxies/p1/test" })
    }

    @Test fun theProxyFormFillsFromAPastedAddressTestsSavesAndRemoves() = runTest {
        val server = proxies()
        val desk = ProxiesDesk(server.api)
        val pasted = ProxiesDesk.typedHost(ProxiesDesk.form(null), "socks5://me:secret@5.6.7.8:1081")
        assertEquals("5.6.7.8", pasted.host)
        assertEquals("1081", pasted.port)
        assertEquals("me", pasted.username)
        assertTrue(ProxiesDesk.ready(pasted))
        assertFalse(ProxiesDesk.ready(ProxiesDesk.typedPort(pasted, "x")))
        val failed = desk.testForm(pasted, null)
        assertFalse(failed.ok)
        assertEquals("Can't reach it.", ProxiesDesk.testLine(failed))
        assertTrue(desk.save(pasted, null))
        assertTrue(server.posts().any { it.path == "/api/proxies/p2/test" }, "tested as it is saved")
        assertTrue(desk.remove("p1"))
        assertEquals("None", desk.state.value.value)
    }
}
