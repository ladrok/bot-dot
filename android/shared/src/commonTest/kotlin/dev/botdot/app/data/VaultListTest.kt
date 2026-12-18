package dev.botdot.app.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The Vault's list and its login editor as both phones draw them (Vault, VaultLogin, VaultState): the entries of
 * test/fixtures/vault-search.json in their categories, the search over a list longer than eight, folding, each kind's
 * lines, and what a save sends. VaultSearchTest and VaultTypesTest hold the rules these are made of.
 */
class VaultListTest {
    private val items: List<VaultItem> = Vault.read(Json.parseToJsonElement(fixture("vaultSearch")).jsonObject["items"]!!.jsonArray.toString())

    /** The fixture's six and three more without a category: nine, one more than the list holds without a search. */
    private val long = items + (1..3).map { VaultItem(id = "x$it", name = "Extra $it", site = "x$it.example.org") }

    private fun ids(sections: List<Vault.Section>) = sections.map { Triple(it.category, it.open, it.items.map(VaultItem::id)) }

    @Test
    fun theEntriesAreInTheirCategoriesThoseWithoutOneFirst() {
        assertEquals(
            listOf(Triple("", true, listOf("d", "e")), Triple("Servers", true, listOf("b", "f")), Triple("Shopping", true, listOf("a", "c"))),
            ids(Vault.sections(items, "", emptySet())),
        )
    }

    @Test
    fun aFoldedCategoryKeepsItsHeadingAndHidesNothingElse() {
        val s = Vault.sections(items, "", setOf("Servers"))
        assertEquals(listOf(true, false, true), s.map { it.open })
        assertEquals(listOf("b", "f"), s[1].items.map { it.id }, "its entries are still counted under it")
        assertEquals(setOf("Servers", "Shopping"), Vault.toggled(setOf("Servers"), "Shopping"))
        assertEquals(emptySet(), Vault.toggled(setOf("Servers"), "Servers"))
    }

    @Test
    fun eightEntriesHaveNoSearchAndNineHaveOne() {
        assertFalse(Vault.searches(long.take(8)))
        assertTrue(Vault.searches(long))
        // Without the field a query filters nothing: the field is not there to clear it.
        assertEquals(8, Vault.shown(long.take(8), "albert").size)
        assertFalse(Vault.noMatches(long.take(8), "nothing like it"))
    }

    @Test
    fun aSearchShowsWhatItFindsAndOpensAFoldedCategoryForIt() {
        val s = Vault.sections(long, "albert", setOf("Shopping"))
        assertEquals(listOf(Triple("Shopping", true, listOf("a"))), ids(s))
        assertEquals(listOf(false), Vault.sections(long, "   ", setOf("Shopping")).filter { it.category == "Shopping" }.map { it.open }, "blank is no search")
        assertTrue(Vault.noMatches(long, "nothing like it"))
        assertFalse(Vault.noMatches(long, "albert"))
    }

    @Test
    fun eachKindReadsAsTheAndroidAppDrawsIt() {
        val features = listOf(VaultTypes.FEATURE)
        val card = VaultItem(id = "c", name = "Visa", kind = "card", brand = "Visa", last4 = "4242", expiry = "12/29")
        assertEquals(listOf("Visa •••• 4242 · expires 12/29 · you approve each payment"), Vault.lines(card, features))
        assertEquals(listOf("Alice · alice@example.com"), Vault.lines(VaultItem(id = "i", name = "Me", kind = "identity", holder = "Alice", email = "alice@example.com"), features))
        val login = VaultItem(id = "l", name = "Food", site = "food.example.org", username = "alice")
        assertEquals(VaultTypes.rows(login, features), Vault.lines(login, features))
        assertEquals(listOf("🔑", "💳", "🪪", "🗝️", "📄", "🔑"), listOf("login", "card", "identity", "ssh-key", "file", "passkey").map(Vault::icon))
    }

    @Test
    fun theListShowsTheLinesOfTheSharedTypesTable() {
        val shown = Json.parseToJsonElement(fixture("vaultTypes")).jsonObject["items"]!!.jsonArray
        for (s in shown) {
            val item = Vault.read("[${s.jsonObject["item"]}]").single()
            val rows = s.jsonObject["rows"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(rows, Vault.lines(item, listOf(VaultTypes.FEATURE)), item.name)
        }
        assertTrue(shown.isNotEmpty())
    }

    @Test
    fun anUnknownKindHasTheMarkTheCallerGives() {
        assertEquals("🔑", Vault.icon("passkey"))
        assertEquals("", Vault.icon("passkey", unknown = ""))
        assertEquals("💳", Vault.icon("card", unknown = ""))
    }

    @Test
    fun aSecretFileIsAtMost64KBAndACategory40Characters() {
        assertNull(Vault.secretFileError(64L * 1024))
        assertEquals("That file is too big for Passwords (64 KB at most).", Vault.secretFileError(64L * 1024 + 1))
        assertEquals(40, VaultLogin().categorized("x".repeat(50)).category.length)
        assertEquals("Servers", VaultLogin().categorized("Servers").category)
    }

    @Test
    fun aLoginSaysNothingOfItsBotsUntilOneHasItAndACardSaysSo() {
        val bots = listOf(Bot(id = "b1", name = "Ops"))
        assertNull(Vault.botsLine(VaultItem(id = "l", name = "Food"), bots))
        assertEquals("Can be used by Ops, gone", Vault.botsLine(VaultItem(id = "l", name = "Food", allowedBots = listOf("b1", "gone")), bots))
        assertEquals("No bot may use it yet", Vault.botsLine(VaultItem(id = "c", name = "Visa", kind = "card"), bots))
    }

    @Test
    fun theEditorOpensOnTheSavedLoginAndAsksForTheSecretOfANewOne() {
        val saved = VaultItem(id = "l", name = "Proxmox", type = "api-token", site = "pve.example.ts.net", username = "root", allowedHosts = listOf("a.example.com", "b.example.com"), category = "Servers")
        val form = VaultLogin.of(saved)
        assertEquals(VaultLogin("Proxmox", "pve.example.ts.net", "api-token", "root", "", "a.example.com, b.example.com", "Servers"), form)
        assertTrue(form.canSave(isNew = false), "an empty secret keeps the saved one")
        assertFalse(form.canSave(isNew = true))
        assertFalse(form.copy(site = " ").canSave(isNew = false))
        assertEquals(VaultLogin(), VaultLogin.of(null))
        assertEquals("login", VaultLogin.of(VaultItem(id = "o", name = "Odd", type = "passkey")).type, "an unknown type opens as a login")
    }

    @Test
    fun aGitHubAppFillsAnEmptyAddressOnly() {
        assertEquals("api.github.com", VaultLogin().typed(VaultTypes.GITHUB_APP).site)
        assertEquals("ghe.example.com", VaultLogin(site = "ghe.example.com").typed(VaultTypes.GITHUB_APP).site)
        assertEquals("", VaultLogin().typed(VaultTypes.API_TOKEN).site)
    }

    @Test
    fun theAdditionalHostsAreReadAsTyped() {
        assertEquals(listOf("a.example.com", "b.example.com"), Vault.hosts(" a.example.com, ,b.example.com ,"))
        assertEquals(emptyList(), Vault.hosts(""))
    }

    @Test
    fun theStateOfTheScreenFollowsTheServer() {
        val s = VaultState(long, BitwardenStatus(configured = true, unlocked = false), listOf(VaultTypes.FEATURE, VaultTypes.CATEGORIES_FEATURE), emptyList(), setOf("Servers"), null)
        assertTrue(s.locked)
        assertFalse(s.showsSearch, "locked: no search over what it can't show")
        assertTrue(s.inBitwarden)
        assertTrue(s.searches)
        assertTrue(s.categories)
        assertTrue(s.showsType)
        assertEquals(listOf("login", "api-token", "other"), s.typeIds(null))
        assertEquals(listOf("Servers", "Shopping"), s.suggestions(""))
        assertEquals(false, s.sections("").first { it.category == "Servers" }.open)
        val before = VaultState(items, BitwardenStatus(), emptyList(), emptyList(), emptySet(), null)
        assertFalse(before.locked)
        assertFalse(before.categories)
        assertFalse(before.showsType)
        assertTrue(before.edits(items.first()))
        assertFalse(before.edits(VaultItem(id = "c", name = "Visa", kind = "card")))
    }

    @Test
    fun aWrongMasterPasswordIsSaidInTheAppsWords() {
        assertEquals("Wrong master password", Vault.unlockError(ApiException("The master password is not right")))
        assertEquals("Bitwarden is busy", Vault.unlockError(ApiException("Bitwarden is busy")))
    }

    @Test
    fun bitwardenNotInstalledNotSetUpLockedOrOpenIsWhatTheTopOfTheListSays() {
        fun at(b: BitwardenStatus?, features: List<String> = listOf(VaultTypes.FILES_FEATURE, VaultTypes.SSH_KEY_ADD_FEATURE), list: List<VaultItem> = items) =
            VaultState(list, b, features, emptyList(), emptySet(), null)
        val missing = at(BitwardenStatus(installed = false))
        assertTrue(missing.needsInstall)
        assertFalse(missing.needsSetup)
        assertEquals("Saved logins your bots can use without ever seeing the password.", missing.intro)
        val setup = at(BitwardenStatus())
        assertTrue(setup.needsSetup)
        assertFalse(setup.needsInstall)
        assertFalse(setup.addsFiles, "a file and a key go to Bitwarden: not without it")
        assertNull(setup.bitwardenLine)
        val locked = at(BitwardenStatus(configured = true, error = "Bitwarden is busy"))
        assertFalse(locked.needsSetup)
        assertFalse(locked.addsSshKeys)
        assertEquals("Bitwarden is busy", locked.bitwardenError)
        assertNull(at(BitwardenStatus(error = "never set up")).bitwardenError, "said only of a Bitwarden that is set up")
        val open = at(BitwardenStatus(configured = true, unlocked = true, email = "me@example.com", items = 3))
        assertEquals("🛡 me@example.com · 3 items", open.bitwardenLine)
        assertEquals("Your Bitwarden's bot-dot folder: logins, cards and identities your bots can use without ever seeing them.", open.intro)
        assertTrue(open.addsFiles)
        assertTrue(open.addsSshKeys)
        assertFalse(at(open.bitwarden, features = emptyList()).addsFiles, "a server from before files")
        assertNull(open.empty)
        assertEquals("No saved logins yet. Add one so a bot can sign in to a site for you.", at(BitwardenStatus(), list = emptyList()).empty)
        assertTrue(at(open.bitwarden, list = emptyList()).empty!!.startsWith("Nothing in the bot-dot folder yet."))
        assertEquals("🛡 eu · 1 item", Vault.bitwardenLine(BitwardenStatus(configured = true, unlocked = true, server = "eu", items = 1)))
    }

    @Test
    fun bitwardenConnectsWithItsKeyAndASelfHostedOneWithItsAddress() {
        assertEquals(listOf("us", "eu", "custom"), Vault.bitwardenServers().map { it.first })
        assertTrue(Vault.canConnect("us", "", "user.1", "s3cret"))
        assertFalse(Vault.canConnect("us", "", "user.1", " "))
        assertFalse(Vault.canConnect("us", "", "", "s3cret"))
        assertFalse(Vault.canConnect("custom", "", "user.1", "s3cret"))
        assertTrue(Vault.canConnect("custom", "https://vault.example.com", "user.1", "s3cret"))
    }

    @Test
    fun aCardAnIdentityAKeyOrAFileOpensWhoMayUseItAndWhereItIsPlacedIsSaid() {
        val bots = listOf(Bot(id = "b1", name = "Ops"))
        val s = VaultState(items, BitwardenStatus(configured = true, unlocked = true), emptyList(), bots, emptySet(), null)
        assertTrue(s.picksBots(VaultItem(id = "k", name = "Key", kind = VaultTypes.SSH_KEY)))
        assertFalse(s.picksBots(items.first()), "a login opens its editor")
        assertEquals(VaultTypes.FILE_SHARE_NOTE + " Change the details themselves in Bitwarden.", s.botsHint(VaultItem(id = "f", name = "F", kind = VaultTypes.FILE)))
        val placed = VaultItem(id = "l", name = "Food", placedIn = listOf(SecretFilePlace("p1", "~/.netrc", "b1"), SecretFilePlace("p2", "~/.pgpass", "gone", written = false)))
        assertEquals(listOf("📍 Placed in ~/.netrc (Ops)", "📍 Allowed, not written yet: ~/.pgpass (gone)"), s.placed(placed))
        assertEquals("botdot deletes ~/.netrc. The bot can't write it again without asking you on a card.", Vault.removeFileWords(placed.placedIn.first()))
        assertNull(Vault.sshKeyFileError(64L * 1024))
        assertEquals("That file is too big for an SSH private key.", Vault.sshKeyFileError(64L * 1024 + 1))
        assertNull(Vault.addedFileError(64L * 1024))
        assertEquals("That file is bigger than 64 KB, the most a file in Passwords can be.", Vault.addedFileError(64L * 1024 + 1))
    }
}
