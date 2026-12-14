package dev.botdot.app.ui

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import dev.botdot.app.data.AppSettings
import dev.botdot.app.data.Bot
import dev.botdot.app.data.EffortChoice
import dev.botdot.app.data.ModelChoice
import dev.botdot.app.data.SettingsInfo
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, qualifiers = "w320dp-h720dp")
class SettingsModelsTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val info = SettingsInfo(
        settings = AppSettings(defaultModel = "provider:local:m1", defaultEffort = "high"),
        models = (1..12).map { ModelChoice("provider:local:m$it", "Model $it", "Local", provider = "local") } +
            listOf(ModelChoice("v4.5", "Model 4.5"), ModelChoice("v5.4", "Model 5.4")),
        efforts = listOf(EffortChoice("high", "High"), EffortChoice("low", "Low")),
        providers = emptyList(),
    )
    private var saved: AppSettings? = null
    private var opened: String? = null
    private var refreshed = 0

    private fun show(features: List<String>) {
        rule.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 1.5f)) {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    ModelSelections(info, features, listOf(Bot("b", "Research", effort = "low")),
                        refreshing = false, status = "", onRefresh = { refreshed++ },
                        onSave = { saved = it }, onBotSettings = { opened = it })
                }
            }
        }
    }

    @Test fun searchChangesOnlyTheChosenFieldAndTheBotOpensItsSettings() {
        show(listOf("provider-model-catalog", "background-model"))
        rule.onNodeWithText("Selected models").assertIsDisplayed()
        rule.onNodeWithText("Refresh model list").performClick()
        assertEquals(1, refreshed)
        rule.onNodeWithText("Local · Model 1").assertIsDisplayed()
        rule.onNodeWithText("Search models").assertDoesNotExist()
        rule.onNodeWithText("Background model").performScrollTo().performClick()
        rule.onNodeWithText("Search models").performScrollTo().performTextInput("5.4")
        rule.onNodeWithText("Model 4.5").assertDoesNotExist()
        rule.onNodeWithText("Model 5.4").performScrollTo().performClick()
        assertEquals(info.settings.copy(backgroundModel = "v5.4"), saved)
        rule.onNodeWithText("Bots with their own model or level").performScrollTo().performClick()
        rule.onNodeWithText("Local · Model 1 · Low").performScrollTo().performClick()
        assertEquals("b", opened)
        rule.onNodeWithText("Accounts and keys").performScrollTo().assertIsDisplayed()
    }

    @Test fun anOlderServerShowsNeitherBackgroundNorCatalogRefresh() {
        show(emptyList())
        rule.onNodeWithText("Default model").assertIsDisplayed()
        rule.onNodeWithText("Background model").assertDoesNotExist()
        rule.onNodeWithText("Refresh model list").assertDoesNotExist()
    }
}
