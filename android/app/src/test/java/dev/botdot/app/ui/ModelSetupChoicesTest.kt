package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import dev.botdot.app.data.Api
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w320dp-h720dp")
class ModelSetupChoicesTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val server = MockWebServer()
    private val meet = "Meet your Chief of Staff"

    @After fun close() = server.close()

    private fun show(fields: String, waitFor: String = "Connect OpenAI") {
        server.start()
        server.enqueue(MockResponse.Builder().body("""{"savedTimezone":"UTC","chiefNameAsked":false,$fields}""").build())
        val api = Api(server.url("/").toString().trimEnd('/'))
        rule.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 1.5f)) {
                ModelSetupScreen(api, allowsCustomChat = true, onSettings = {}, onDone = {})
            }
        }
        rule.waitUntil(10_000) { rule.onAllNodes(hasText(waitFor)).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test fun vibeDeviceSignInKeepsTheCodeAndCancelInView() {
        show(""" "modelReady":false,"vibePlan":{"status":"disconnected","login":{"code":"ABCD","url":"https://auth.mistral.ai/activate"}} """, "ABCD")
        rule.onNodeWithText("Open the sign-in page").performScrollTo().assertIsDisplayed()
        rule.onNodeWithText("ABCD").performScrollTo().assertIsDisplayed()
        rule.onNodeWithText("Cancel").performScrollTo().assertIsDisplayed()
        rule.onNodeWithText(meet).assertIsNotEnabled()
    }

    @Test fun oneChoiceIsEnoughAndAnUnavailableSignInIsSeparate() {
        show(""" "modelReady":false,"openaiProjectKey":{},"agyGoogle":{"status":"unavailable","reason":"Ask your administrator."} """)
        rule.onNodeWithText("Choose one model connection").assertIsDisplayed()
        rule.onNodeWithText(meet).assertIsNotEnabled()
        rule.onNodeWithText("Sign in with Google").assertDoesNotExist()
        rule.onNodeWithText("Ask your administrator.").assertDoesNotExist()
        rule.onNodeWithText("Unavailable connections").performScrollTo().performClick()
        rule.onNodeWithText("Ask your administrator.").performScrollTo().assertIsDisplayed()
    }

    @Test fun oneWorkingConnectionPutsTheNameAndNextActionFirst() {
        show(""" "modelReady":true,"openaiProjectKey":{"status":"ready","key":"…1234"},"mistralApiKey":{} """, "Connected (…1234)")
        rule.onNodeWithText("Chief of Staff name (optional)").assertIsDisplayed()
        rule.onNodeWithText(meet).assertIsDisplayed().assertIsEnabled()
        rule.onNodeWithText("Connect Mistral").assertDoesNotExist()
        rule.onNodeWithText("Other connections").performScrollTo().performClick()
        rule.onNodeWithText("Connect Mistral").performScrollTo().assertIsDisplayed()
    }

    @Test fun anInconclusiveCheckDoesNotOverrideTheServerOrHideAnotherError() {
        show(""" "modelReady":false,"claude":{"error":"Could not check Claude."},"openaiProjectKey":{"status":"invalid","key":"…4321"} """, "Key rejected (…4321)")
        rule.onNodeWithText("Could not check Claude.").performScrollTo().assertIsDisplayed()
        rule.onNodeWithText(meet).assertIsNotEnabled()
    }

    @Test fun anExistingAccountCanLeaveWithoutNamingTheChiefAgain() {
        show(""" "done":true,"modelReady":true,"openaiProjectKey":{"status":"ready","key":"…1234"} """, "Connected (…1234)")
        rule.onNodeWithText("Chief of Staff name (optional)").assertDoesNotExist()
        rule.onNodeWithText("Back to your bots").assertIsDisplayed().assertIsEnabled()
    }
}
