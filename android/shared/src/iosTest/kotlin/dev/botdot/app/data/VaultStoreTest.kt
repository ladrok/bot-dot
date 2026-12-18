package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import kotlinx.io.files.Path
import kotlinx.io.files.SystemFileSystem
import kotlinx.io.files.SystemTemporaryDirectory
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import platform.Foundation.NSMutableData
import platform.Foundation.create
import platform.Foundation.dataWithLength
import platform.Foundation.NSString
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.dataUsingEncoding

/**
 * What the iPhone's Passwords sends (VaultStore), as Android's VaultScreen sends it: Bitwarden's setup, Sync and Lock, a
 * new SSH key or file, who may use an entry, and "Remove the file"; each reads the Vault again after it.
 */
class VaultStoreTest {
    private val features = """{"version":"1","features":["vault-types","vault-categories","vault-files","vault-ssh-key-add"]}"""

    private fun server(answer: (Took) -> Pair<Int, String>? = { null }) = FakeServer { t ->
        answer(t) ?: when (t.path) {
            "/api/version" -> 200 to features
            "/api/vault/bitwarden" -> 200 to """{"configured":true,"unlocked":true}"""
            else -> 200 to "[]"
        }
    }

    private fun store(s: FakeServer): VaultStore {
        val dir = Path(SystemTemporaryDirectory, "vault-store-" + newMessageKey()).toString()
        SystemFileSystem.createDirectories(Path(dir))
        return VaultStore(s.api, settingsIn(dir))
    }

    private fun body(t: Took) = Json.parseToJsonElement(t.body).jsonObject

    private suspend fun readAgainAfter(s: FakeServer, path: String) {
        val sent = s.sent()
        val at = sent.indexOfFirst { it.path == path }
        assertTrue(at >= 0, "sent $path: ${sent.map { it.method + " " + it.path }}")
        assertTrue(sent.drop(at + 1).any { it.method == "GET" && it.path == "/api/vault" }, "the Vault is read again")
    }

    @Test fun bitwardenIsSetUpWithItsKeyAndARefusalIsSaid() = runTest {
        val s = server()
        val vault = store(s)
        assertNull(vault.setUp("custom", "https://vault.example.com", "user.1", "s3cret"))
        val sent = body(s.posts().single())
        assertEquals(listOf("custom", "https://vault.example.com", "user.1", "s3cret"), listOf("server", "serverUrl", "clientId", "clientSecret").map { sent[it]!!.jsonPrimitive.content })
        readAgainAfter(s, "/api/vault/bitwarden/setup")
        val refused = server { t -> if (t.path == "/api/vault/bitwarden/setup") 400 to """{"error":"That API key was not accepted"}""" else null }
        assertEquals("That API key was not accepted", store(refused).setUp("us", "", "user.1", "wrong"))
        vault.close()
    }

    @Test fun syncAndLockAreSentAndSaidDone() = runTest {
        val s = server()
        val vault = store(s)
        assertEquals("Synced", vault.sync())
        assertEquals("Locked", vault.lock())
        assertEquals(listOf("/api/vault/bitwarden/sync", "/api/vault/bitwarden/lock"), s.posts().map { it.path })
        readAgainAfter(s, "/api/vault/bitwarden/lock")
        vault.close()
    }

    @Test fun anSshKeyIsPastedOrMadeAndItsPublicKeyComesBack() = runTest {
        val s = server { t -> if (t.path == "/api/vault/ssh-keys") 200 to """{"id":"k1","name":"Home","kind":"ssh-key","publicKey":"ssh-ed25519 AAAA","fingerprint":"SHA256:x"}""" else null }
        val vault = store(s)
        val made = vault.addSshKey(" Home ", "", listOf("b1"))
        assertEquals("ssh-ed25519 AAAA", made.publicKey)
        val sent = body(s.posts().single())
        assertEquals("Home", sent["name"]!!.jsonPrimitive.content)
        assertEquals("true", sent["generate"]!!.jsonPrimitive.content, "no key given: botdot makes one")
        assertFalse("privateKey" in sent)
        assertEquals(listOf("b1"), sent["allowedBots"]!!.jsonArray.map { it.jsonPrimitive.content })
        vault.addSshKey("Work", "  not-a-real-key\nfor-this-test\n  ", emptyList())
        assertEquals("not-a-real-key\nfor-this-test", body(s.posts().last())["privateKey"]!!.jsonPrimitive.content, "pasted: sent trimmed, its line breaks kept")
        readAgainAfter(s, "/api/vault/ssh-keys")
        vault.close()
    }

    @Test fun aFileIsSentOnceAsBase64AndOneOver64KBIsNot() = runTest {
        val s = server { t -> if (t.path == "/api/vault/files") 200 to """{"id":"f1","name":"App key","kind":"file","fileName":"app.pem","size":5}""" else null }
        val vault = store(s)
        val data = NSString.create(string = "hello").dataUsingEncoding(NSUTF8StringEncoding)!!
        vault.addFile(" App key ", "app.pem", data, listOf("b1"))
        val sent = body(s.posts().single())
        assertEquals(listOf("App key", "app.pem", "aGVsbG8="), listOf("name", "fileName", "content").map { sent[it]!!.jsonPrimitive.content })
        readAgainAfter(s, "/api/vault/files")
        val big = NSMutableData.dataWithLength((64 * 1024 + 1).toULong())!!
        val refused = runCatching { vault.addFile("", "big.bin", big, emptyList()) }.exceptionOrNull()
        assertEquals("That file is bigger than 64 KB, the most a file in Passwords can be.", refused?.message)
        assertEquals(1, s.posts().size, "the big one is never sent")
        vault.close()
    }

    @Test fun whoMayUseAnEntryIsSavedWithItsCategoryOnlyWhereTheServerKeepsThem() = runTest {
        val s = server()
        val vault = store(s)
        vault.refresh()
        val card = VaultItem(id = "c 1", name = "Visa", kind = "card")
        vault.setBots(card, listOf("b1"), " Shopping ")
        val sent = s.posts().single()
        assertEquals("PUT /api/vault/c%201", sent.method + " " + sent.path)
        assertEquals("Shopping", body(sent)["category"]!!.jsonPrimitive.content)
        readAgainAfter(s, "/api/vault/c%201")
        val old = server { t -> if (t.path == "/api/version") 200 to """{"version":"1","features":[]}""" else null }
        val before = store(old)
        before.refresh()
        before.setBots(card, emptyList(), "Shopping")
        assertFalse("category" in body(old.posts().single()), "a server from before categories gets none")
        vault.close(); before.close()
    }

    @Test fun removingAPlacedFileSaysWhatBotdotSays() = runTest {
        val s = server { t -> if (t.path == "/api/vault/secret-files/p1") 200 to """{"say":"Delete ~/.netrc by hand"}""" else null }
        val vault = store(s)
        assertEquals("Delete ~/.netrc by hand", vault.removeFile(SecretFilePlace("p1", "~/.netrc")))
        readAgainAfter(s, "/api/vault/secret-files/p1")
        val plain = server { t -> if (t.method == "DELETE") 200 to """{"ok":true}""" else null }
        assertEquals("Removed", store(plain).removeFile(SecretFilePlace("p2", "~/.pgpass")))
        vault.close()
    }
}
