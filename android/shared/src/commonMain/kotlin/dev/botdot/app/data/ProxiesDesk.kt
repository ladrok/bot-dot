package dev.botdot.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Settings → Proxy at one moment (ADR 171): the account's proxies, the ones being tested, and what last went wrong. */
class ProxiesState(
    val list: ProxyList? = null,
    val testing: Set<String> = emptySet(),
    val savedAt: Int = 0,
    val error: String? = null,
) {
    /** The row's value: the proxy the bots use, or None. */
    val value: String get() = list?.let { l -> l.proxies.firstOrNull { it.id == l.default }?.name } ?: tr("None")
    /** "Bots use": No proxy, then each proxy. Shown once there is a proxy. */
    val choices: List<Option> get() = listOf(Option("", tr("No proxy"), null)) + list?.proxies.orEmpty().map { Option(it.id, it.name, null) }
    fun isTesting(id: String): Boolean = id in testing

    internal fun copy(list: ProxyList? = this.list, testing: Set<String> = this.testing, savedAt: Int = this.savedAt, error: String? = this.error) =
        ProxiesState(list, testing, savedAt, error)
}

/**
 * Settings → Proxy (ADR 171), as Android's ProxySection: the one the bots use, each proxy with its test, and a form to add,
 * change or remove one. Shown with Advanced on, from a server whose features have `proxies` ([Proxies.shows]).
 */
class ProxiesDesk(private val api: Api) {
    private val _state = MutableStateFlow(ProxiesState())
    val state: StateFlow<ProxiesState> = _state.asStateFlow()

    private fun said(e: Exception, otherwise: String) { _state.value = _state.value.copy(error = e.message ?: otherwise) }

    suspend fun load() {
        try {
            _state.value = _state.value.copy(list = api.proxies())
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Android leaves the section out until it reads; so does the iPhone.
        }
    }

    /** "Bots use": "" for no proxy. */
    suspend fun setDefault(id: String) {
        if (id == _state.value.list?.default) return
        try {
            _state.value = _state.value.copy(list = api.setDefaultProxy(id), savedAt = _state.value.savedAt + 1, error = null)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't save"))
        }
    }

    /** Test one proxy: its dot and its line come from the list read again. */
    suspend fun test(id: String) {
        _state.value = _state.value.copy(testing = _state.value.testing + id)
        try {
            api.testProxy(id)
        } catch (e: CancellationException) {
            _state.value = _state.value.copy(testing = _state.value.testing - id)
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't test"))
        }
        load()
        _state.value = _state.value.copy(testing = _state.value.testing - id)
    }

    /** The form's Test: what came out, a failure as a test that didn't work. [id]: the proxy being changed, null for a new one. */
    suspend fun testForm(form: ProxyForm, id: String?): ProxyTest = try {
        api.testProxyForm(form, id)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        ProxyTest(ok = false, ip = null, country = null, city = null, ms = null, error = e.message)
    }

    /** The form saved, as a new proxy ([id] null) or a change; tested as it is saved. False when refused (the state says why). */
    suspend fun save(form: ProxyForm, id: String?): Boolean {
        val saved = try {
            if (id == null) api.addProxy(form) else api.saveProxy(id, form)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            said(e, tr("Couldn't save"))
            return false
        }
        runCatching { api.testProxy(saved.id) }.onFailure { if (it is CancellationException) throw it }
        load()
        _state.value = _state.value.copy(savedAt = _state.value.savedAt + 1, error = null)
        return true
    }

    /** Remove, once the owner said yes. False when refused. */
    suspend fun remove(id: String): Boolean = try {
        _state.value = _state.value.copy(list = api.removeProxy(id), error = null)
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        said(e, tr("Couldn't remove it"))
        false
    }

    companion object {
        /** A form for a new proxy ([x] null) or for changing [x]: never its password, which botdot never hands out. */
        fun form(x: Proxy?): ProxyForm = ProxyForm(name = x?.name.orEmpty(), type = x?.type ?: "socks5", host = x?.host.orEmpty(),
            port = x?.port?.takeIf { it > 0 }?.toString().orEmpty(), username = x?.username.orEmpty(), password = "")

        /** Whether the form can be tested or saved: a host and a port. */
        fun ready(f: ProxyForm): Boolean = f.host.isNotBlank() && f.port.toIntOrNull() != null

        /** What Host does with what was typed: a pasted address fills the rest. */
        fun typedHost(f: ProxyForm, typed: String): ProxyForm =
            (if (Regex("[:@]").containsMatchIn(typed)) Proxies.pasted(typed, f) else null) ?: f.copy(host = typed.trim())

        /** Port keeps digits only, at most five. */
        fun typedPort(f: ProxyForm, typed: String): ProxyForm = f.copy(port = typed.filter(Char::isDigit).take(5))

        /** SOCKS5 or HTTP, the login and the password, as picked or typed. */
        fun typedType(f: ProxyForm, type: String): ProxyForm = f.copy(type = type)
        fun typedLogin(f: ProxyForm, typed: String): ProxyForm = f.copy(username = typed)
        fun typedPassword(f: ProxyForm, typed: String): ProxyForm = f.copy(password = typed)

        /** Name, at most 60 letters. */
        fun typedName(f: ProxyForm, typed: String): ProxyForm = f.copy(name = typed.take(60))

        /** The line under a proxy: where its last test came out, why it failed, or its address untested. */
        fun line(x: Proxy): String {
            val t = x.lastTest
            return if (t != null && !t.ok) Proxies.said(t.error) else Proxies.where(t).ifEmpty { "${x.host}:${x.port}" }
        }

        /** A test's line in the form: why it failed, or where it came out, its address and how long it took. */
        fun testLine(t: ProxyTest): String = if (!t.ok) Proxies.said(t.error)
            else listOf(Proxies.where(t), t.ip.orEmpty(), "${(t.ms ?: 0.0).toLong()} ms").filter { it.isNotBlank() }.joinToString(" · ")

        val TYPES: List<Option> = listOf(Option("socks5", "SOCKS5", null), Option("http", "HTTP", null))
    }
}
