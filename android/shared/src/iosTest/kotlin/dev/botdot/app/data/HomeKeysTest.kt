package dev.botdot.app.data

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.io.files.Path
import kotlinx.io.files.SystemFileSystem
import kotlinx.io.files.SystemTemporaryDirectory

/** What Home's keys keep on the iPhone (#2345); what they say and where they lead is HomeStateTest's. */
class HomeKeysTest {
    @Test fun waitingOnMeIsKeptOnThePhone() = runTest {
        val dir = Path(SystemTemporaryDirectory, "home-keys-" + newMessageKey()).toString()
        SystemFileSystem.createDirectories(Path(dir))
        val settings = settingsIn(dir)
        val store = HomeStore(Api("https://127.0.0.1:9"))
        store.keep(settings)
        store.setWaiting(true)
        assertTrue(settings.listWaiting.first())
        store.setWaiting(false)
        assertFalse(settings.listWaiting.first())
        store.close()
    }
}
