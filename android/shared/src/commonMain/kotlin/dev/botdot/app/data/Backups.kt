package dev.botdot.app.data

/**
 * Settings → Backups (ADR 158): the off-site backup's state as the row's value, when the last good one was while it
 * fails, and a download of the account made now with a passphrase chosen for it. Drawn by Android's SettingsScreen and
 * the iPhone's SettingsView (#2333).
 */
object Backups {
    /** A server that makes a download of the account (its features). */
    const val DOWNLOAD = "backup-download"

    fun downloads(features: List<String>?): Boolean = DOWNLOAD in features.orEmpty()

    /** The row's value: the off-site backup's state, or when the account's data last went off-site. */
    fun value(b: BackupInfo, preparing: Boolean): String {
        val o = b.offsite
        return when {
            preparing || b.preparing -> tr("Preparing…")
            o == null || o.state == "off" -> tr("Off")
            o.state == "backing-up" -> tr("Backing up…")
            o.state == "failed" -> tr("Failed")
            else -> o.lastSuccess?.let(::chatClock) ?: tr("No backup yet")
        }
    }

    /** While the off-site backup fails: when the last good one was. Null otherwise. */
    fun lastGood(b: BackupInfo): String? {
        val o = b.offsite ?: return null
        val at = o.lastSuccess ?: return null
        return if (o.state == "failed") tr("Last backup {ago}", "ago" to chatClock(at)) else null
    }

    /** Whether Download can be pressed: a passphrase long enough, and nothing being prepared. */
    fun canDownload(b: BackupInfo, passphrase: String, preparing: Boolean): Boolean =
        !preparing && !b.preparing && passphrase.length >= b.minPassphrase

    /** Why the passphrase can't be used, or null: the two typed differ. */
    fun refusal(passphrase: String, again: String): String? = if (passphrase != again) tr("The two don't match") else null
}
