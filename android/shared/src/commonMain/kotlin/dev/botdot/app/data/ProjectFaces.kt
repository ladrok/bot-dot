package dev.botdot.app.data

import kotlin.time.Clock
import kotlinx.datetime.TimeZone
import kotlinx.datetime.atStartOfDayIn

/**
 * The words and the shape of a project's dispatch plan card (`project-dispatch`) and of a goal's card (#690), for a
 * phone that draws them from the shared layer (ADR 242): the iPhone. Android's CompanyHome.kt DispatchPlan and
 * CompanyGoals.kt GoalCard say the same.
 */
object ProjectFaces {
    const val DISPATCH = "project-dispatch"

    // ---------- the dispatch plan ----------

    /** One step of the plan as its card lists it: who gets it ("Team · Bot" or the bot), its task, its lines in grey. */
    data class DispatchRow(
        val recipient: String,
        val task: String,
        val tools: String,
        /** "Needs you: …", or null when it needs no OK. */
        val approvals: String?,
        /** What this bot may use: allowed tools, connected apps, its computer; empty without `available`. */
        val available: List<String>,
        /** Planned, Working, Needs you, Done, Failed, Stopped; null for a status botdot doesn't name. */
        val status: String?,
    )

    /** The plan's card: who manages it, its steps, its result, and which of Approve and Stop it offers. */
    data class Dispatch(val id: String, val manager: String, val rows: List<DispatchRow>, val result: String?, val approve: Boolean, val stop: Boolean)

    fun dispatch(plan: ProjectDispatch, bots: List<Bot>, teams: List<CompanyTeam>): Dispatch {
        fun name(id: String) = bots.find { it.id == id }?.name ?: id
        val rows = plan.steps.map { step ->
            val recipient = step.team?.let { id -> teams.find { it.id == id }?.name }?.let { "$it · ${name(step.bot)}" } ?: name(step.bot)
            DispatchRow(
                recipient = recipient,
                task = step.task,
                tools = tr("Tools it uses: {tools}", "tools" to step.tools.joinToString(", ").ifEmpty { tr("None") }),
                approvals = if (step.approvals.isNotEmpty()) "${tr("Needs you")}: ${step.approvals.joinToString(", ")}" else null,
                available = step.available?.let { a ->
                    listOf(
                        "${tr("Allowed tools")}: ${a.tools.joinToString(", ").ifEmpty { tr("None") }}",
                        "${tr("Connected apps")}: ${a.connections.joinToString(", ").ifEmpty { tr("None") }}",
                        "${tr("Computer")}: ${if (a.computer) tr("Yes") else tr("No")}",
                    )
                }.orEmpty(),
                status = statusWords(step.status),
            )
        }
        val active = plan.approved && plan.steps.any { it.status in OPEN } && plan.steps.none { it.status in ENDED }
        return Dispatch(plan.id, plan.manager?.let(::name) ?: tr("Chief of Staff"), rows, plan.result, !plan.approved, active)
    }

    private val OPEN = setOf("queued", "running", "needs-approval")
    private val ENDED = setOf("failed", "stopped")

    fun statusWords(status: String?): String? = when (status) {
        "queued" -> tr("Planned")
        "running" -> tr("Working")
        "needs-approval" -> tr("Needs you")
        "done" -> tr("Done")
        "failed" -> tr("Failed")
        "stopped" -> tr("Stopped")
        else -> null
    }

    // ---------- a goal's card ----------

    /** What a goal's card draws under its head, as Android's GoalCard picks it. */
    enum class GoalBody { STEPS, STATUS, START, BAR, CHART }

    fun bodyOf(c: Company, o: Objective): GoalBody {
        val show = CompanyFloor.displayOf(o)
        val numeric = o.target > 0
        return when {
            show == "status" && !numeric -> GoalBody.STEPS
            show == "status" -> GoalBody.STATUS
            !numeric -> GoalBody.STEPS
            CompanyFloor.firstDay(c) -> GoalBody.START
            show == "bar" -> GoalBody.BAR
            else -> GoalBody.CHART
        }
    }

    /** "Show as"'s choices' names. */
    fun displayName(k: String): String = when (k) { "pace" -> tr("Pace chart"); "bar" -> tr("Bar"); else -> tr("Status") }

    fun paceWords(p: CompanyFloor.Pace): String = when (p) {
        CompanyFloor.Pace.AHEAD -> tr("Ahead")
        CompanyFloor.Pace.ON -> tr("On track")
        CompanyFloor.Pace.BEHIND -> tr("Behind")
    }

    /** The status pill's pace: On track when there is no day to measure it on, as Android's. */
    fun statusPace(c: Company, o: Objective): CompanyFloor.Pace = CompanyFloor.pace(o, c.day) ?: CompanyFloor.Pace.ON

    /** "x/y" of a goal's steps; null without steps. */
    fun stepsLine(o: Objective): String? = if (o.steps.isEmpty()) null else "${CompanyFloor.stepsDone(o)}/${o.steps.size}"

    /** Where its number comes from (#699), now ([CompanyFloor.sourceLine] without its clock, for Swift). */
    fun sourceLine(o: Objective): String? = CompanyFloor.sourceLine(o, Clock.System.now())

    /** Day 1's facts in place of a chart: the day, and the date of the first check-in. */
    fun startFacts(c: Company): List<String> = listOfNotNull(
        tr("Day {n} of 90", "n" to (c.day ?: 1)),
        CompanyFloor.checkinDate(c.startedAt)?.let { d ->
            val zone = TimeZone.currentSystemDefault()
            tr("Check-in {date}", "date" to formatDate(d.atStartOfDayIn(zone), I18n.shortDay, I18n.language, zone))
        },
    )

    // ---------- Project updates in the settings (Android's ProjectUpdateRows) ----------

    /** The notes above the report times: where the update goes, and that existing times stay combined until a rhythm is picked. */
    fun updateNotes(c: Company): List<String> = listOfNotNull(
        tr("One update in the primary conversation. Questions and approvals stay in Needs you."),
        if ((c.updates?.every ?: "existing") == "existing") tr("Existing report times stay combined until you choose a new rhythm.") else null,
    )

    /** Under the report times, in red: the last update did not reach its chat; null when it did. */
    fun updateFailed(c: Company): String? = if (c.lastUpdate?.error != null) tr("The last project update could not be delivered.") else null

    // ---------- the 90 days (#673) ----------

    /** How a day's dot on the days line looks: answered Keep going, Stop, another answer, the one that waits, passed, ahead. */
    enum class Tone { OK, ERR, WARN, PASSED, AHEAD }

    /** Day 30, 60 or 90 on the line: where it sits (0 to 1), its dot, whether its check-in waits. */
    data class DayMark(val day: Int, val x: Float, val tone: Tone, val due: Boolean)

    fun dayMarks(c: Company, day: Int): List<DayMark> = CompanyFloor.DAYS.map { d ->
        val k = c.checkins.firstOrNull { it.day == d }
        val due = c.checkin?.day == d
        val tone = when {
            k?.decision == "keep" -> Tone.OK
            k?.decision == "stop" -> Tone.ERR
            k != null || due -> Tone.WARN
            d <= day -> Tone.PASSED
            else -> Tone.AHEAD
        }
        DayMark(d, d.toFloat() / CompanyFloor.DAYS_ALL, tone, due)
    }
}
