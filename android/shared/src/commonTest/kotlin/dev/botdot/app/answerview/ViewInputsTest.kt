package dev.botdot.app.answerview

import dev.botdot.app.data.fixture
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull

/** What an answer view's inputs keep from a tap or a drag (#1628, ADR 265), as both phones make it, and what the form then sends. */
class ViewInputsTest {
    private val views = assertNotNull(AnswerViews.of(fixture("uiCatalog")))

    private fun view(root: String): ViewNode = (views.validate("""{"alt":"A","root":$root}""") as ViewResult.Drawn).root

    private val form = view("""{"type":"stack","children":[
        {"type":"text-input","label":"Name"},
        {"type":"number","label":"Budget","unit":"EUR"},
        {"type":"range","label":"Nights","min":1,"max":14},
        {"type":"multi-select","label":"Food","options":["Pasta","Pizza","Salad"]},
        {"type":"slider","label":"Pace","min":0,"max":10,"step":2}]}""")

    private val name = form.children!![0]
    private val budget = form.children!![1]
    private val nights = form.children!![2]
    private val food = form.children!![3]
    private val pace = form.children!![4]

    @Test fun whatTheControlsGiveIsWhatTheFormSends() {
        val values = mapOf(
            "0.0" to ViewInputs.typed(name, "Ada"),
            "0.1" to ViewInputs.numberTyped("500"),
            "0.2" to ViewInputs.spanFrom(ViewForm.start(nights, null) as Held.Span, 3.0),
            "0.3" to ViewInputs.toggled(food, listOf("Salad"), "Pasta", true),
            "0.4" to ViewInputs.number(ViewInputs.snap(4.7, 0.0, 10.0, ViewInputs.step(pace))),
        )
        assertEquals("Name: Ada\nBudget: 500 EUR\nNights: 3 to 14\nFood: Pasta, Salad\nPace: 4", ViewForm.form(form, values))
    }

    @Test fun aTextIsCutToWhatItsInputTakes() {
        assertEquals(200, ViewForm.valueOf(name, ViewInputs.typed(name, "x".repeat(300))).length)
        assertEquals(24, ViewInputs.numberBox(budget, ViewInputs.numberTyped("1".repeat(30))).length)
        assertEquals("", ViewInputs.numberBox(budget, null), "an empty box: no number")
        assertEquals("1.", ViewInputs.numberBox(budget, ViewInputs.numberTyped("1.")), "a number box shows what is typed, as typed")
    }

    @Test fun aRangesEndPushesTheOtherAlong() {
        val span = Held.Span(3.0, 5.0)
        assertEquals(Held.Span(7.0, 7.0), ViewForm.start(nights, ViewInputs.spanFrom(span, 7.0)))
        assertEquals(Held.Span(2.0, 2.0), ViewForm.start(nights, ViewInputs.spanTo(span, 2.0)))
    }

    @Test fun aSliderStopsAtItsStepsAndASmoothOneHasNone() {
        assertEquals(6.0, ViewInputs.snap(5.1, 0.0, 10.0, 2.0))
        assertEquals(10.0, ViewInputs.snap(12.0, 0.0, 10.0, 2.0))
        assertEquals(4, ViewInputs.stops(0.0, 10.0, 2.0))
        assertEquals(0, ViewInputs.stops(0.0, 10.0, null))
        assertEquals(0, ViewInputs.stops(0.0, 1000.0, 1.0), "too many to tell apart")
    }

    @Test fun aViewOfSeveralQuestionsSendsTheChoiceMadeInEach() {
        val quiz = view("""{"type":"stack","children":[
            {"type":"poll","question":"Where?","options":["Rome","Oslo"]},
            {"type":"poll","question":"When?","options":["May","June"]}]}""")
        val chosen = ViewInputs.chosen(quiz, mapOf("0.0" to ViewInputs.text("Oslo")))
        assertEquals(mapOf("0.0" to "Oslo"), chosen)
        assertEquals("Where? Oslo\nWhen? –", ViewForm.picks(quiz, chosen))
    }
}
