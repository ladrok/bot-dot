package dev.botdot.app.ui

import android.content.Context
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import dev.botdot.app.data.AiNotice
import dev.botdot.app.data.Api
import dev.botdot.app.data.ApiException
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A file picked before the AI notice was accepted (PendingFiles.again): it goes up once it is, and the message with it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class HeldBackFileTest {
    @Test fun aFileTheNoticeHeldBackGoesUpOnceItIsAccepted() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val plan = File(context.cacheDir, "plan.txt").apply { writeText("the plan") }
        MockWebServer().use { server ->
            server.start()
            server.enqueue(MockResponse(code = 201, body = """{"name":"plan.txt","file":"uploads/plan.txt","size":8}"""))
            var accepted = false
            val api = Api(server.url("/").toString().trimEnd('/')).also { it.consent = { if (!accepted) throw ApiException(AiNotice.refused, said = true) } }
            val said = mutableListOf<String>()
            val files = PendingFiles(CoroutineScope(Dispatchers.Unconfined), context, { api }, { "chief" }) { said += it }
            suspend fun until(done: () -> Boolean) = withTimeout(20_000) { while (!done()) delay(10) }

            files.add(listOf(Uri.fromFile(plan)))
            until { files.waiting }
            assertEquals("failed", files.items.single().status)
            assertEquals(1, said.size)

            var sent = false
            files.again { sent = true }
            until { said.size == 2 }
            assertFalse("still not accepted: the message does not go without it", sent)
            assertTrue(files.waiting)
            assertEquals(0, server.requestCount)

            accepted = true
            files.again { sent = true }
            until { sent }
            assertFalse(files.waiting)
            assertEquals(listOf("uploads/plan.txt"), files.take().map { it.file })
        }
    }
}
