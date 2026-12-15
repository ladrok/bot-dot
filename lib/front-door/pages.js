// @ts-check
// The front door's own pages: sign in, sign up, a link that no longer works, an account being made, and the admin
// page. Plain HTML with /front-door/passkey.js, which talks to the browser's WebAuthn and to the
// front door's routes, and the admin page's theme.js and admin.js (docs/api.md).
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STYLE = `
:root { color-scheme: light dark; --bg: #cdcdcf; --fg: #1c1c1e; --muted: #424245; --line: #a9a9ad; --dot: #d85a30; --dot-text: #8a3616; --err: #98190f; }
@media (prefers-color-scheme: dark) { :root { --bg: #141413; --fg: #ecebe8; --muted: #a3a29e; --line: #34332f; --dot-text: #d85a30; --err: #ef6b6b; } }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, sans-serif; }
main { width: min(360px, calc(100vw - 32px)); }
h1 { font-size: 22px; margin: 0 0 8px; } h1 span { color: var(--dot-text); }
p { color: var(--muted); margin: 0 0 16px; }
label { display: block; font-size: 14px; margin: 0 0 4px; }
input { box-sizing: border-box; width: 100%; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: inherit; font: inherit; margin: 0 0 16px; }
button { width: 100%; padding: 10px 12px; border: 0; border-radius: 8px; background: var(--dot); color: #000; font: inherit; font-weight: 600; cursor: pointer; }
button:disabled { opacity: .6; cursor: default; }
#said { color: var(--err); min-height: 1.5em; margin: 12px 0 0; }
a.back { display: block; margin: 12px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--dot); color: #000; font-weight: 600; text-align: center; text-decoration: none; }
a.back[hidden] { display: none; }
label.agree { display: flex; gap: 10px; align-items: flex-start; font-size: 15px; margin: 0 0 16px; }
label.agree input { width: auto; flex: none; margin: 4px 0 0; accent-color: var(--dot); }
label.agree a { color: var(--fg); }
label.agree[hidden], fieldset[hidden] { display: none; }
fieldset.ask { border: 0; padding: 0; margin: 0 0 16px; }
fieldset.ask legend { font-weight: 600; padding: 0; margin: 0 0 6px; }
fieldset.ask p { margin: 0 0 10px; font-size: 15px; }
fieldset.ask label.agree { margin: 0 0 8px; }
form[hidden] { display: none; }
`;

// The manifest and icons (issue #163): the sign-in page is where a signed-out browser lands, so Install is offered there too.
const INSTALL_HEAD = '<meta name="theme-color" content="#cdcdcf" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#141413" media="(prefers-color-scheme: dark)"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2"><link rel="icon" href="/icon.svg?v=2">';

// back: the page signs in, so a native app's browser may need the way back to the app (passkey.js shows it).
function page(title, body, { script = 'passkey', head = '', back = false } = {}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${INSTALL_HEAD}${head}
<title>${esc(title)}</title><style>${STYLE}</style></head>
<body><main>${body}${back ? '<a id="back" class="back" href="#" hidden>Back to the app</a>' : ''}<p id="said" role="alert"></p></main>${script ? `<script src="/front-door/${script}.js"></script>` : ''}</body></html>`;
}

// The box an owner ticks to agree to the terms and the privacy policy (#987), both linked, each opening in a new tab:
// `terms` is { terms, privacy } when this machine asks for it. The form's button waits for it (passkey.js).
const agreement = (terms) => (terms ? `<label class="agree"><input id="agree" name="agree" type="checkbox" required><span>I agree to the <a href="${esc(terms.terms)}" target="_blank" rel="noopener noreferrer">Terms</a> and the <a href="${esc(terms.privacy)}" target="_blank" rel="noopener noreferrer">Privacy policy</a></span></label>
` : '');

// The question a managed machine's owner answers once, beside the terms (#1571, ADR 259): whether their Feedback goes to
// botdot's developers. Yes or no, neither chosen for them; they change it in Settings.
const feedbackQuestion = (ask) => (ask ? `<fieldset class="ask" id="feedback-ask"><legend>Send Feedback to botdot's developers?</legend>
<p>Your reports go to them, and their text may be published without personal details. Screenshots never are. You can change this in Settings.</p>
<label class="agree"><input type="radio" name="feedback" value="yes" required><span>Yes, send my Feedback to botdot's developers</span></label>
<label class="agree"><input type="radio" name="feedback" value="no" required><span>No, don't send it</span></label></fieldset>
` : '');

// terms (#987): a version changed since an account agreed asks once more after its passkey, before the account opens.
// ask (#1571): on a managed machine the same step asks for the owner's answer about Feedback, once, while it has none.
const signIn = ({ terms = null, ask = false, demo = false } = {}) => page('Sign in · botdot', `<h1>bot<span>·</span>dot</h1>
<p>Sign in with your passkey.</p>
${demo ? '<p>This is a demo with fictional data.</p><form id="demo-sign-in"><label for="demo-code">Demo access code</label><input id="demo-code" name="code" type="password" autocomplete="current-password" required maxlength="100"><button type="submit">Open demo</button></form>' : '<button id="sign-in" type="button">Sign in</button>'}${terms || ask ? `
<form id="agree-again" hidden>${agreement(terms)}${feedbackQuestion(ask)}<button type="submit">Continue</button></form>` : ''}`, { back: true });

// Before the first account exists: nothing to sign in to, and only the install's link makes the account.
const notYet = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>Open the link from your server's install.</p>`);

// name: the one account this link makes (the install's link makes the admin's), set and not to be changed; its owner
// picks the name its passkey signs in with, `login` at first.
const NAME_FIELD = 'required pattern="[a-z][a-z0-9\\-]{1,23}" autocapitalize="none" spellcheck="false"';
const signUp = ({ name = null, login = name, terms = null, ask = false } = {}) => page('Sign up · botdot', `<h1>bot<span>·</span>dot</h1>
<p>The admin of this machine can technically reach everything in your account.</p>
<form id="sign-up">${name ? `<input id="name" name="name" type="hidden" value="${esc(name)}">
<label for="login">Your login name</label>
<input id="login" name="login" ${NAME_FIELD} autocomplete="username" value="${esc(login)}">` : `<label for="name">Your account's name</label>
<input id="name" name="name" required pattern="[a-z][a-z0-9\\-]{1,23}" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="lowercase letters, digits and dashes">`}
${agreement(terms)}${feedbackQuestion(ask)}<button type="submit">Create my passkey</button></form>`, { back: true });

// The admin's sign-in link: a new passkey for the account `name`, which exists. The same form and script as a
// sign-up, with the name set.
// terms (#987): the account hasn't agreed to the version in force.
const newPasskey = ({ name, login = name, terms = null, ask = false }) => page('Sign in · botdot', `<h1>bot<span>·</span>dot</h1>
<p>Make a new passkey for your account, ${esc(login)}. Your bots and data are as you left them.</p>
<form id="sign-up"><input id="name" name="name" type="hidden" value="${esc(name)}">
${agreement(terms)}${feedbackQuestion(ask)}<button type="submit">Make my passkey</button></form>`, { back: true });

// A new account whose botdot server the machine is still making: the page looks again by itself.
const making = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>Your account is being made. It takes a few minutes, and this page opens it when it is ready.</p>`, { head: '<meta http-equiv="refresh" content="15">' });

// An account the admin resumed, whose botdot server the machine is starting again.
const starting = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>Your account is starting. This page opens it when it is ready.</p>`, { head: '<meta http-equiv="refresh" content="10">' });

// An account being updated, whose botdot server is stopped for its switch: the page looks again by itself.
const updating = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>Your account is being updated. It takes a few minutes, and this page opens it when it is ready.</p>`, { head: '<meta http-equiv="refresh" content="10">' });

// An account whose botdot server doesn't answer, and won't be started again for now: the page looks again by itself.
const notRunning = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>Your account isn't running. This page opens it when it is back.</p>`, { head: '<meta http-equiv="refresh" content="30">' });

// After its owner deleted the account in Settings (#1307): it is gone, and the machine erases what is left.
const deleted = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>Your account is deleted.</p>
<p>This machine erases its data now. Its off-site backups are removed after 14 days.</p>`, { script: '' });

// A managed machine's account whose owner asked for it to be deleted (#1313): suspended until the machine is erased.
const deleting = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>Your account is being deleted. We have your request to cancel your subscription, and your data is erased within 7 days.</p>
<button id="other" type="button">Use another account</button>`);

// A suspended account: this until the admin resumes it, and the one way out (#466): this browser's session ends and
// the sign-in page opens, for another account's passkey.
const paused = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>Your account is paused by the admin.</p>
<button id="other" type="button">Use another account</button>`, { head: '<meta http-equiv="refresh" content="60">' });

// The admin page has the web page's own look (#22): its colours, Geist and Geist Mono (served by the front door from
// public/fonts), a rail of groups and a table of the accounts (#910). The other pages keep STYLE.
const ADMIN_DARK = `--bg: #000000; --panel: #0d0d0d; --sunk: #1a1a1a; --line: #1f1f1f; --line-2: #2b2b2b; --text: #ffffff; --muted: #a3a3a3; --faint: #838383;
  --ok: #45c78e; --ok-soft: #16281f; --err: #ef6a6a; --err-soft: #2d1717; --warn: #e2a846; --warn-text: #e2a846; --warn-soft: #2c2413;`;
const ADMIN_STYLE = `
@font-face { font-family: Geist; src: url("/front-door/fonts/Geist.ttf") format("truetype"); font-weight: 100 900; font-display: swap; }
@font-face { font-family: "Geist Mono"; src: url("/front-door/fonts/GeistMono.ttf") format("truetype"); font-weight: 100 900; font-display: swap; }
:root { color-scheme: light dark; --bg: #cdcdcf; --panel: #d5d5d7; --sunk: #c4c4c6; --line: #c8c8ca; --line-2: #bdbdc0; --text: #1c1c1e; --muted: #424245; --faint: #4a4a4e;
  --dot: #d85a30; --ok: #2f9e6e; --ok-soft: #c3dccf; --err: #98190f; --err-soft: #e8c8c5; --warn: #c98a1c; --warn-text: #6b4300; --warn-soft: #e3d4a9;
  --font: Geist, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; --mono: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  /* The app's scales (#721, the tokens of public/style.css). */
  --fs-12: 12px; --fs-14: 14px; --fs-16: 16px; --fs-20: 20px; --fs-24: 24px; --fs-32: 32px; --fs-64: 64px;
  --sp-4: 4px; --sp-8: 8px; --sp-12: 12px; --sp-16: 16px; --sp-24: 24px; --sp-32: 32px; --sp-48: 48px; --sp-64: 64px; --sp-96: 96px;
  --r-8: 8px; --r-14: 14px; --r-pill: 99px; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${ADMIN_DARK} } }
:root[data-theme="dark"] { color-scheme: dark; ${ADMIN_DARK} }
:root[data-theme="light"] { color-scheme: light; }
body { margin: 0; background: var(--bg); color: var(--text); font: var(--fs-14)/1.5 var(--font); }
[hidden] { display: none !important; }
.shell { display: grid; grid-template-columns: 248px minmax(0, 1fr); min-height: 100vh; }
.rail { position: sticky; top: 0; align-self: start; height: 100vh; overflow-y: auto; box-sizing: border-box; border-right: 1px solid var(--line); padding: var(--sp-24) var(--sp-16); display: flex; flex-direction: column; gap: var(--sp-24); }
.brand { margin: 0; font-size: var(--fs-20); font-weight: 600; letter-spacing: -.04em; display: flex; align-items: center; }
.brand i { display: inline-block; width: .44em; height: .44em; border-radius: 50%; background: var(--dot); margin: 0 var(--sp-4); transform: translateY(2px); }
.tag { font-size: var(--fs-14); font-weight: 400; letter-spacing: normal; color: var(--muted); margin-left: var(--sp-12); }
#sections { display: none; }
.nav { display: flex; flex-direction: column; gap: var(--sp-4); }
.nav a, .back { display: flex; align-items: center; gap: var(--sp-12); padding: var(--sp-12) var(--sp-12); border-radius: var(--r-14); color: var(--muted); text-decoration: none; border: 1px solid transparent; }
.nav a:hover, .back:hover { color: var(--text); background: var(--panel); border-color: var(--line); }
.nav a[aria-current] { color: var(--text); background: var(--panel); border-color: var(--line); font-weight: 600; }
.nav a[href="#settings"]:has(+ .subnav [aria-current]) { color: var(--text); font-weight: 600; }
.subnav { display: flex; flex-direction: column; margin-left: var(--sp-24); border-left: 1px solid var(--line); padding-left: var(--sp-4); }
.subnav a { padding: var(--sp-8) var(--sp-12); }
.nav .n { margin-left: auto; font: var(--fs-12) var(--mono); color: var(--faint); }
.rail svg, .btn svg { width: 18px; height: 18px; flex: none; stroke: currentColor; fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.back { margin-top: auto; color: var(--faint); }
main { padding: var(--sp-32) var(--sp-48) var(--sp-64); max-width: 1120px; width: 100%; box-sizing: border-box; display: flex; flex-direction: column; gap: var(--sp-32); }
h1 { margin: 0; font-size: var(--fs-32); font-weight: 600; letter-spacing: -.03em; }
main > .group { display: flex; flex-direction: column; gap: var(--sp-48); }
section { display: flex; flex-direction: column; gap: var(--sp-16); scroll-margin-top: 20px; }
h2 { margin: 0; font: 600 var(--fs-20)/1.25 var(--font); letter-spacing: -.02em; display: flex; justify-content: space-between; align-items: center; gap: var(--sp-12); min-height: 34px; box-sizing: border-box; }
h2 .btn { letter-spacing: 0; }
h2 .connection { font-size: var(--fs-14); font-weight: 400; color: var(--muted); letter-spacing: 0; }
.hint { color: var(--muted); line-height: 1.5; }
form.share > .hint { padding-right: max(0px, 100% - 70ch); box-sizing: border-box; }
#settings { max-width: 880px; }
p { margin: 0; }
.panel { background: var(--panel); border: 1px solid var(--line); border-radius: var(--r-14); padding: var(--sp-16); }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--sp-12); }
.tile { display: flex; flex-direction: column; gap: var(--sp-12); }
.tile .k { font: var(--fs-12) var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--faint); }
.tile .v { font-size: var(--fs-24); font-weight: 600; letter-spacing: -.03em; }
.tile .v small { font-size: var(--fs-12); color: var(--muted); font-weight: 400; letter-spacing: 0; margin-left: var(--sp-4); }
.none { color: var(--faint); }
.bar { height: 6px; border-radius: var(--r-pill); background: var(--sunk); overflow: hidden; }
.bar span { display: block; height: 100%; border-radius: var(--r-pill); background: var(--text); }
.bar .warn { background: var(--warn); } .bar .err { background: var(--err); }
#boat-unsaved { color: var(--err); font-weight: 600; font-size: var(--fs-12); }
form.share { display: flex; gap: var(--sp-12); align-items: flex-end; flex-wrap: wrap; }
form.share > p { flex: 1 1 100%; color: var(--muted); }
form.share > p b { color: var(--text); font-weight: 600; }
form.share .grow { flex: 1; }
form.service > label { min-width: 0; max-width: 100%; }
form.service > label:first-child { flex: 1 1 16rem; max-width: min(320px, 100%); }
:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
form.service .wake { flex-direction: row; align-items: center; min-height: 44px; }
form.service input[type=checkbox] { width: var(--sp-16); height: var(--sp-16); margin: 0; }
form.service > p { overflow-wrap: anywhere; }
form.service > p:not([role]) { padding-right: max(0px, 100% - 72ch); box-sizing: border-box; }
form.share > p[role=alert] { color: var(--err); }
form.share > p:empty, form.share > output:empty { display: none; }
form.service a:not(.btn) { color: var(--text); }
form.share > output { color: var(--muted); align-self: center; }
label { display: flex; flex-direction: column; gap: var(--sp-8); font-size: var(--fs-12); color: var(--faint); }
input { box-sizing: border-box; height: 44px; border-radius: var(--r-14); border: 1px solid var(--faint); background: var(--bg); color: var(--text); font: var(--fs-14) var(--mono); padding: 0 var(--sp-12); }
input:focus { border-color: var(--text); }
form.share input { width: 110px; }
select { box-sizing: border-box; height: 44px; border-radius: var(--r-14); border: 1px solid var(--faint); background: var(--bg); color: var(--text); font: var(--fs-14) var(--font); padding: 0 var(--sp-12); }
form.share input[name="key"], form.share input[name="token"], form.share input[name="cidr"], form.share input[name="note"] { width: min(320px, 100%); }
.btn, #update { height: 44px; padding: 0 var(--sp-16); border-radius: var(--r-pill); border: 1px solid var(--line-2); background: transparent; color: var(--text); font: 400 var(--fs-14) var(--font); display: inline-flex; align-items: center; justify-content: center; gap: var(--sp-8); cursor: pointer; white-space: nowrap; }
.btn:hover { border-color: var(--faint); }
.btn.pri, #update { background: var(--text); color: var(--bg); border-color: var(--text); }
.btn.sm { height: 34px; padding: 0 var(--sp-12); font-size: var(--fs-14); }
.btn.danger { color: var(--err); }
dialog.ask { box-sizing: border-box; width: min(440px, calc(100% - 24px)); border: 1px solid var(--line-2); border-radius: var(--r-14); background: var(--panel); color: var(--text); padding: var(--sp-24); }
dialog.ask::backdrop { background: rgba(0, 0, 0, .6); }
dialog.ask p { margin: 0 0 var(--sp-24); }
dialog.ask .row-end { display: flex; justify-content: flex-end; gap: var(--sp-8); }
dialog.ask .btn.pri.danger { background: var(--err); border-color: var(--err); color: var(--bg); }
.btn:disabled, #update:disabled { opacity: .5; cursor: default; }
.find { display: flex; gap: var(--sp-12); flex-wrap: wrap; }
.find input { flex: 1 1 240px; font-family: var(--font); }
.find select { flex: 0 1 200px; }
.attention { flex-direction: row; align-items: center; min-height: 44px; font-size: var(--fs-14); color: var(--text); white-space: nowrap; }
.attention input { flex: none; width: var(--sp-16); height: var(--sp-16); margin: 0; }
a.btn { text-decoration: none; }
#account-table .who::before { content: ""; width: 6px; height: 6px; flex: none; margin: var(--sp-8) 0; border: solid var(--muted); border-width: 1px 1px 0 0; transform: rotate(45deg); }
#account-table .open .who::before { transform: rotate(135deg); }
#account-table th, #account-table td { vertical-align: top; }
#account-table th:nth-child(2), #account-table td:nth-child(2) { text-align: left; font-family: var(--font); }
#account-table th button { all: inherit; display: inline; cursor: pointer; padding: 0; border: 0; }
#account-table th button:focus-visible { outline: 1px solid var(--muted); outline-offset: 4px; }
#account-table th[aria-sort] button { color: var(--text); }
#account-table th[aria-sort="ascending"] button::after { content: " ↑"; }
#account-table th[aria-sort="descending"] button::after { content: " ↓"; }
#account-table tr.row { cursor: pointer; }
#account-table tr.row:hover td, #account-table tr.row:focus-visible td, #account-table tr.row[aria-expanded="true"] td, #account-table tr.open td { background: var(--sunk); }
#account-table tr.row:focus-visible { outline: none; }
#account-table tr.row:focus-visible td { box-shadow: inset 0 2px 0 var(--muted), inset 0 -2px 0 var(--muted); }
#account-table tr.dim td { color: var(--muted); }
#account-table td:first-child { position: sticky; left: 0; z-index: 1; background: var(--panel); } /* the name stays in view while a phone scrolls the table */
.who { display: flex; gap: var(--sp-12); align-items: flex-start; }
.av { width: 28px; height: 28px; flex: none; border-radius: var(--r-8); display: grid; place-items: center; font-weight: 600; font-size: var(--fs-14); background: var(--line-2); color: var(--text); text-transform: uppercase; }
.av.you { background: var(--dot); color: #000; }
.nm { font-weight: 600; }
.nm small { color: var(--faint); font-weight: 400; }
.marks { display: flex; gap: var(--sp-8); flex-wrap: wrap; margin-top: var(--sp-4); }
.mark { font-size: var(--fs-12); color: var(--warn-text); font-weight: 600; }
.mark.err { color: var(--err); } #feedback-developers-revoked { color: var(--err); }
#feedback-developers > div { min-width: min(240px, 100%); overflow-wrap: anywhere; }
#feedback-developers-relay { color: var(--muted); }
.state { display: inline-flex; gap: var(--sp-8); align-items: center; font-size: var(--fs-14); color: var(--muted); white-space: nowrap; }
.state::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--faint); }
.state.ok::before { background: var(--ok); } .state.warn::before { background: var(--warn); } .state.err::before { background: var(--err); }
td.meter { font-variant-numeric: tabular-nums; color: var(--muted); }
td.meter .bar { margin-top: var(--sp-8); min-width: 72px; }
td.meter.err { color: var(--err); }
#account-table td.detail { padding-top: 0; border-top: 0; text-align: left; font-family: var(--font); white-space: normal; }
.account { position: sticky; left: 16px; max-width: calc(100vw - 98px); display: flex; flex-direction: column; gap: var(--sp-12); color: var(--muted); } /* in view while a phone scrolls the table */
.acts { display: flex; gap: var(--sp-8); flex-wrap: wrap; }
.acts .sp { flex: 1; }
.confirm { display: flex; flex-direction: column; gap: var(--sp-12); border-top: 1px solid var(--line); padding-top: var(--sp-12); color: var(--text); }
.confirm form.share input { width: 88px; }
.confirm input.wide { width: 100%; }
.shown { display: flex; gap: var(--sp-12); align-items: flex-end; flex-wrap: wrap; border-color: var(--line-2); }
.shown label { flex: 1; min-width: 240px; }
.shown input { width: 100%; font-size: var(--fs-14); }
.shown[data-link] label { flex-basis: 100%; font-size: var(--fs-14); }
.shown[data-link] input { flex: 1 1 160px; min-width: 0; }
.shown output:not(:empty) { flex-basis: 100%; }
.shown output:empty { display: none; }
.links { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--r-14); overflow: hidden; }
.links:empty { display: none; }
#audit-more { align-self: flex-start; }
.links li { display: flex; align-items: center; gap: var(--sp-16); padding: var(--sp-12) var(--sp-16); border-top: 1px solid var(--line); background: var(--panel); flex-wrap: wrap; }
.links li:first-child { border-top: 0; }
.links .pill { margin: 0; }
.links .what { flex: 1; min-width: 200px; }
.links .what span { display: block; color: var(--faint); font-size: var(--fs-12); }
.links .what .said { color: var(--text); font-size: var(--fs-14); white-space: pre-wrap; overflow-wrap: anywhere; margin: 0 0 var(--sp-4); }
.links li.done .said { color: var(--muted); }
.shots { display: flex; gap: var(--sp-8); flex-wrap: wrap; margin: var(--sp-4) 0 var(--sp-8); }
.shots a { display: block; border: 1px solid var(--line); border-radius: var(--r-8); overflow: hidden; line-height: 0; }
.shots img { width: 96px; height: 72px; object-fit: cover; }
.update { display: flex; align-items: center; gap: var(--sp-16); flex-wrap: wrap; }
.update > div { flex: 1; min-width: 240px; display: flex; flex-direction: column; gap: var(--sp-4); }
#keep-status:empty, #keep-error:empty { display: none; }
#keep-error { flex-basis: 100%; color: var(--err); }
#self-built { color: var(--faint); font-size: var(--fs-12); }
#update-log { flex: 1 1 100%; min-width: 0; margin: 0; max-height: 240px; overflow: auto; white-space: pre; background: var(--sunk); border: 1px solid var(--line-2); border-radius: var(--r-14); padding: var(--sp-12) var(--sp-12); font: var(--fs-12)/1.5 var(--mono); color: var(--muted); }
h2 #usage-day { font: inherit; color: var(--faint); text-transform: none; letter-spacing: 0; }
.counts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--sp-8); }
.counts li { display: flex; justify-content: space-between; gap: var(--sp-12); font-size: var(--fs-12); color: var(--muted); }
.counts li b { font: 600 var(--fs-14) var(--mono); color: var(--text); }
.scroll { overflow-x: auto; padding: 0; }
main { min-width: 0; } /* a wide table scrolls in its panel, on a phone too */
#usage-tiles { grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); }
table { width: 100%; border-collapse: collapse; font-size: var(--fs-14); }
th { font: 400 var(--fs-12) var(--mono); letter-spacing: .06em; text-transform: uppercase; color: var(--faint); text-align: right; padding: var(--sp-12) var(--sp-16); white-space: nowrap; border-bottom: 1px solid var(--line); }
td { text-align: right; padding: var(--sp-12) var(--sp-16); border-top: 1px solid var(--line); font-family: var(--mono); white-space: nowrap; }
th:first-child, td:first-child { text-align: left; font-family: var(--font); }
tbody tr:first-child td { border-top: 0; }
#usage-table tbody tr { cursor: pointer; }
#usage-table tbody tr:hover td, #usage-table tbody tr:focus-visible td { background: var(--sunk); }
#usage-table tbody tr:focus-visible { outline: 2px solid var(--text); outline-offset: -2px; }
#usage-table tbody tr[aria-expanded="true"] td { background: var(--sunk); color: var(--text); }
#usage-account { display: flex; flex-direction: column; gap: var(--sp-16); margin-top: var(--sp-12); }
#usage-account[hidden] { display: none; }
#usage-account .head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); }
#usage-account h3 { margin: 0; font-size: var(--fs-16); font-weight: 600; overflow-wrap: anywhere; }
#usage-account .tiles { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
#usage-account .tiles.lists { grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
#usage-account .tile { background: var(--bg); }
.failed-runs td, .failed-runs th { text-align: left; }
.failed-runs td { font-family: var(--font); color: var(--muted); }
.failed-runs td:first-child, .failed-runs td:nth-child(5) { font-family: var(--mono); }
.failed-runs td:nth-child(2) { color: var(--text); }
.failed-runs tr.has-detail { cursor: pointer; }
.failed-runs tr.has-detail:hover td, .failed-runs tr.has-detail:focus-visible td, .failed-runs tr[aria-expanded="true"] td { background: var(--sunk); }
.failed-runs tr.has-detail:focus-visible { outline: 2px solid var(--text); outline-offset: -2px; }
.failed-runs td.detail { background: var(--sunk); border-top: 0; padding-top: 0; }
.failed-runs td.detail div { position: sticky; left: 16px; max-width: calc(100vw - 112px); font: var(--fs-12)/1.5 var(--mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; } /* in view while a wide table scrolls on a phone */
#usage-account > .scroll { background: var(--bg); }
.days { display: grid; grid-template-columns: repeat(30, 1fr); gap: var(--sp-4); align-items: end; height: 120px; }
.days > span { display: flex; flex-direction: column-reverse; height: 100%; border-bottom: 1px solid var(--line-2); min-width: 0; }
.days > span.gap { border-bottom-style: dashed; border-bottom-color: var(--line); }
.days i { display: block; width: 100%; background: var(--muted); }
.days i.done { background: var(--text); } .days i.failed { background: var(--err); }
.days i:last-child { border-radius: var(--r-8) var(--r-8) 0 0; }
.days-x { display: flex; justify-content: space-between; font: var(--fs-12) var(--mono); color: var(--faint); margin-top: var(--sp-8); }
#said { color: var(--err); }
#said:empty { display: none; }
@media (max-width: 820px) {
  .shell { grid-template-columns: minmax(0, 1fr); align-content: start; }
  .rail { position: static; height: auto; overflow: visible; border-right: 0; border-bottom: 1px solid var(--line); flex-direction: row; flex-wrap: wrap; align-items: center; padding: var(--sp-8) var(--sp-16); gap: var(--sp-4); }
  .tag { display: none; }
  .back { order: 2; margin-left: auto; font-size: var(--fs-12); padding: var(--sp-8) 0; gap: var(--sp-4); }
  .nav { order: 3; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); flex-basis: 100%; }
  #sections { order: 1; display: flex; gap: var(--sp-8); padding: 0 var(--sp-8); border-color: transparent; border-radius: var(--r-8); }
  #sections[aria-expanded=true] { background: var(--panel); }
  #sections::after { content: ""; width: 7px; height: 7px; border: solid currentColor; border-width: 0 1px 1px 0; transform: rotate(45deg); }
  #sections[aria-expanded=true]::after { transform: rotate(225deg); }
  #sections:not([hidden])[aria-expanded=false] + nav { display: none; }
  .nav a { min-height: 44px; box-sizing: border-box; gap: var(--sp-8); padding: var(--sp-8); }
  .subnav { display: contents; }
  .subnav a { padding-left: var(--sp-8); }
  .nav a[href="#settings"] { grid-column: 1 / -1; border-top: 1px solid var(--line-2); border-radius: 0; }
  .btn.sm { height: 44px; }
  .tiles#machine-load { grid-template-columns: 1fr; gap: var(--sp-4); }
  #machine-load .tile { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-8); align-items: center; padding: var(--sp-12); }
  #machine-load .v { text-align: right; font-size: var(--fs-16); }
  #machine-load .bar { grid-column: 1 / -1; }
  #default-share label { flex: 1 1 25%; min-width: 0; }
  #default-share input { width: 100%; }
  #default-share .grow { display: none; }
  #default-share button[type=submit] { margin-left: auto; }
  form.share label { min-width: 0; max-width: 100%; }
  form.share input, form.share select, .shown label, .update > div { max-width: 100%; min-width: 0; }
  .update > div { flex-basis: 100%; }
  h2 { flex-wrap: wrap; }
  input, select { font-size: var(--fs-16); }
  main { padding: var(--sp-24) var(--sp-16) var(--sp-48); }
  #accounts .find { gap: var(--sp-8); }
  #accounts .find select { flex: 1 1 120px; min-width: 0; }
  #accounts .find input[type=search] { flex-basis: 100%; min-width: 0; }
  #account-table, #account-rows, #account-rows tr, #account-rows td.detail { display: block; }
  #account-table thead { display: none; }
  #account-table tr.row { display: grid; grid-template-columns: minmax(0, 1fr) auto; border-top: 1px solid var(--line); }
  #account-table tr.row:first-child { border-top: 0; }
  #account-table tr.row td { border: 0; padding: var(--sp-12); white-space: normal; overflow-wrap: anywhere; }
  #account-table tr.row td:first-child { position: static; grid-row: span 2; padding-right: var(--sp-4); }
  #account-table tr.row td:nth-child(2) { text-align: right; padding-bottom: 0; }
  #account-table tr.row td:nth-child(4) { font: var(--fs-12) var(--font); padding-top: var(--sp-4); color: var(--muted); }
  #account-table tr.row td:nth-child(4)[title]::before { content: "Seen "; }
  #account-table tr.row td:nth-child(3), #account-table tr.row td.meter { display: none; }
  #account-table tr.row.open td:nth-child(3), #account-table tr.row.open td.meter { display: block; grid-column: 1 / -1; padding-top: 0; }
  #account-table tr.row.open td:nth-child(3) { grid-row: 3; }
  #account-table tr.row td[data-label]::before { content: attr(data-label); float: left; font-family: var(--font); color: var(--muted); }
  #account-table tr.row:focus-visible { position: relative; }
  #account-table tr.row:focus-visible::after { content: ""; position: absolute; inset: 0; border: 2px solid var(--muted); pointer-events: none; z-index: 1; }
  #account-table td.detail { padding-top: var(--sp-12); }
  #account-table tr.row:focus-visible td { box-shadow: none; }
  #account-table .who { gap: var(--sp-8); }
  .who > div { min-width: 0; }
  .account { position: static; max-width: none; overflow-wrap: anywhere; }
  .acts .sp { display: none; }
  .account .btn { max-width: 100%; white-space: normal; overflow-wrap: anywhere; height: auto; min-height: 44px; }
  #usage-account { padding: var(--sp-12); }
  #usage-account .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-8); }
  #usage-account .tiles.lists { grid-template-columns: 1fr; }
  #usage-account .tile { padding: var(--sp-12); gap: var(--sp-8); }
  #usage-account .tile .v { font-size: var(--fs-20); }
}
`;

const ICON = {
  machine: '<path d="M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 20h8M12 16v4"/>',
  accounts: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c1.8.7 3 2.4 3.5 5.2"/>',
  links: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  update: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>',
  feedback: '<path d="M4 5h16v11H9l-5 4zM12 8v3M12 13.5v.01"/>',
  usage: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  audit: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

// The machine: its load, and the share every account has unless it has its own (ADR 028). Only the admin page shows a
// share or a load; nothing in an account does.
const saveControls = (label) => `<output></output><button type="reset" class="btn" hidden>Discard</button>
<button class="btn pri" type="submit" disabled>${label}</button><p role="alert"></p>`;
const SHARES = `<section id="machine"><h2>The machine</h2>
<div class="tiles" id="machine-load"><p class="panel none">No load measured yet.</p></div>
<form id="default-share" class="share panel"><p><b>Default share</b></p>
<p class="hint" id="share-scope">Applies to new accounts and existing accounts without their own share.</p>
<label>CPUs <input name="cpu" type="number" min="1" max="256" required></label>
<label>RAM, GB <input name="ram" type="number" min="2" max="4096" required></label>
<label>Disk, GB <input name="disk" type="number" min="12" max="100000" required></label>
<span class="grow"></span>
${saveControls('Save the default share')}</form></section>`;

// The admin page (#910): a rail of groups, one group in sight at a time. Accounts (a table to search, sort and filter,
// each one's share and use, suspended, resumed, deleted, a new sign-in link), Usage (counts each account hands out,
// ADR 105), Sign-ups (links made, listed and revoked, how many more accounts fit and the maximum, #912, the daily
// limit of new accounts per address and the blocked addresses, #913), Feedback (#216), the Audit log (#911, ADR 141), and Settings: the machine's load and the
// default share, updates, backups, shared rooms, the decision model, replays and service keys.
// It never shows what is inside an account, but for that feedback: what an owner wrote to the admin on purpose (ADR 048).
const admin = () => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#cdcdcf" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
<title>Admin · botdot</title><script src="/front-door/theme.js"></script><style>${ADMIN_STYLE}</style></head>
<body><div class="shell">
<aside class="rail">
<h1 class="brand">bot<i></i>dot<span class="tag">Admin</span></h1>
<button type="button" class="btn" id="sections" aria-expanded="false" aria-controls="admin-nav" aria-label="Admin menu" hidden>Admin</button>
<nav class="nav" aria-label="Admin sections" id="admin-nav">
<a href="#accounts">${icon('accounts')}Accounts<span class="n" id="accounts-count"></span></a>
<a href="#usage">${icon('usage')}Usage</a>
<a href="#sign-up-links">${icon('links')}Sign-ups<span class="n" id="links-count"></span></a>
<a href="#feedback">${icon('feedback')}Feedback<span class="n" id="feedback-count"></span></a>
<a href="#audit">${icon('audit')}Audit log</a>
<a href="#settings">${icon('settings')}Settings</a>
<div class="subnav">
<a href="#machine">Machine</a>
<a href="#update-section">Update</a>
<a href="#offsite-section">Off-site backup</a>
<a href="#rooms">Shared rooms</a>
<a href="#group-router">Decision model</a>
<a href="#replays">Replays</a>
<a href="#boat">boat.dev</a>
<a href="#composio">Composio</a>
</div>
</nav>
<a class="back" href="/">${icon('back')}Back to my bots</a>
</aside>
<main>
<p id="said" role="alert"></p>
<div class="group">
<section id="accounts"><h2>Accounts</h2>
<div class="find"><input id="account-search" type="search" placeholder="Search" aria-label="Search accounts" autocomplete="off" spellcheck="false">
<select id="account-state" aria-label="State"><option value="">All states</option></select>
<label class="attention"><input type="checkbox" id="attention"> Needs attention</label></div>
<div id="sign-in-made" class="panel shown" hidden><label for="sign-in-link"></label><input id="sign-in-link" readonly></div>
<div class="panel scroll"><table id="account-table"><thead><tr id="account-head"></tr></thead><tbody id="account-rows"></tbody></table></div>
<p id="account-none" class="panel none" hidden>No account matches.</p></section>
</div>
<div class="group">
<section id="usage"><h2>Usage <span id="usage-day"></span></h2>
<div class="tiles" id="usage-tiles"><p class="panel none">No usage counted yet.</p></div>
<div class="tiles" id="usage-lists" hidden><div class="panel tile"><span class="k">Failures · 30 d</span><ul class="counts" id="usage-errors"></ul></div>
<div class="panel tile"><span class="k">Features · accounts</span><ul class="counts" id="usage-features"></ul></div></div>
<div class="panel scroll" id="usage-table-box" hidden><table id="usage-table"><thead><tr><th>Account</th><th>Active days</th><th>Runs</th><th>Failed</th><th>Corrected</th><th>Bots</th><th>Web · Android</th><th>Version</th></tr></thead><tbody></tbody></table></div>
<div class="panel" id="usage-account" hidden></div></section>
</div>
<div class="group">
<section id="sign-up-links"><h2>Sign-up links <button id="new-link" class="btn sm pri" type="button">New sign-up link</button></h2>
<div id="made" class="panel shown" hidden><label for="link">The new link (shown once)</label><input id="link" readonly></div>
<form id="capacity" class="panel share"><p id="room"></p>
<p class="hint" id="max-help">Leave the maximum blank to use machine capacity. Enter 0 to pause sign-ups.</p>
<label>Maximum accounts <input name="max" type="number" aria-describedby="max-help" min="0" max="100000" step="1" placeholder="None"></label>
<label>New accounts a day per address <input name="perDay" type="number" min="1" max="1000" step="1" required></label>
<span class="grow"></span>
${saveControls('Save')}</form>
<ul id="links" class="links"></ul>
<div id="blocks"><h2>Blocked addresses</h2>
<form id="block-form" class="panel share">
<label>Address or range <input name="cidr" required placeholder="203.0.113.0/24" autocomplete="off" spellcheck="false"></label>
<label>Blocks <select name="level"><option value="sign-up">Sign-ups</option><option value="access">All access</option></select></label>
<label>For <select name="days"><option value="">Until removed</option><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></select></label>
<label>Note <input name="note" maxlength="200" autocomplete="off"></label>
<span class="grow"></span>
<output></output><button type="reset" class="btn" hidden>Discard</button>
<button class="btn" type="submit">Block</button><p role="alert"></p></form>
<ul id="block-list" class="links"></ul></div></section>
</div>
<div class="group">
<section id="feedback"><h2>Feedback</h2>
<div class="panel update" id="feedback-developers"><div><p id="feedback-developers-state" role="status">Checking…</p>
<p id="feedback-developers-action" hidden>Turning this on sends reports from every account to botdot's developers.</p>
<p class="muted" id="feedback-developers-relay"></p>
<p class="muted" id="feedback-developers-revoked" hidden>The relay no longer takes this machine's reports. Nothing is sent, and Feedback is hidden until it takes them again.</p></div>
<button id="feedback-developers-switch" class="btn pri" type="button" disabled>Turn on</button></div>
<ul id="feedback-list" class="links"></ul></section>
</div>
<div class="group">
<section id="audit"><h2>Audit log</h2>
<div class="find"><select id="audit-account" aria-label="Account"><option value="">All accounts</option></select>
<select id="audit-action" aria-label="Action"><option value="">All actions</option></select></div>
<ul id="audit-list" class="links"></ul>
<button id="audit-more" class="btn sm" type="button" hidden>Older</button></section>
</div>
<div class="group" id="settings">
${SHARES}
<section id="update-section"><h2>Update</h2>
<div class="panel update"><div><p id="version">Checking…</p>
<p id="scheduled" hidden>Accounts switch when idle on the schedule each owner chose.</p>
<p id="self-built" hidden>Run git pull and make images first. Installing restarts the front door and running accounts.</p></div>
<button id="update" type="button" disabled>Download update</button>
<pre id="update-log" hidden></pre></div>
<form id="update-days" class="panel share"><p><b>Update deadline</b></p>
<p id="deadline-help" class="hint">After the deadline, botdot waits up to 24 hours for an idle moment, then switches even if busy. This includes pending updates.</p>
<label>Days <input aria-describedby="deadline-help" name="days" type="number" min="1" max="60" required></label>
<span class="grow"></span>
${saveControls('Save the deadline')}</form></section>
<section id="offsite-section"><h2>Off-site backup <span class="connection" role="status">Checking…</span></h2>
<p id="offsite-unavailable" class="hint" hidden>Off-site backup is unavailable on this machine.</p>
<div class="panel update" id="offsite-state" hidden><div><p id="offsite"></p></div>
<select id="offsite-keep" aria-label="Backups kept"><option value="">7 days · 4 weeks · 3 months</option>${[1, 2, 3, 5, 7, 14, 30].map((n) => `<option value="${n}">${n === 1 ? 'Latest only' : `${n} latest`}</option>`).join('')}</select>
<button id="offsite-now" type="button" class="btn">Back up now</button>
<output id="keep-status"></output><p role="alert" id="keep-error"></p></div>
<div class="panel shown" id="offsite-reveal" hidden><label for="offsite-password">Backup password, shown once: save it in Bitwarden</label><input id="offsite-password" readonly>
<button id="offsite-saved" class="btn pri" type="button">Saved</button></div>
<p id="offsite-busy" class="panel" hidden>Connecting the Storage Box…</p>
<form id="offsite-form" class="panel share" hidden>
<label>Hetzner API token <input name="token" type="password" autocomplete="off" spellcheck="false" required></label>
<label id="offsite-box" hidden>Storage Box <select name="box"></select></label>
<span class="grow"></span>
<button class="btn pri" type="submit">Connect</button></form></section>
<section id="rooms"><h2>Shared rooms</h2>
<div class="panel update"><div><p id="rooms-state">Checking…</p></div>
<button id="rooms-switch" type="button" class="btn" disabled>Turn on</button></div></section>
<section id="group-router"><h2>Decision model <span class="connection" role="status">Checking…</span></h2>
<p class="hint" id="model-help">Chooses which bots answer a group message when nobody is mentioned.</p>
<form id="router-form" class="panel share service" method="post">
<label>Model <select name="router" aria-describedby="model-help"><option value="haiku">Account background model</option><option value="jev">Jev latest</option></select></label>
<label class="wake"><input name="wakeGate" type="checkbox"> Wake bots only when needed</label>
<p id="router-forget" hidden>Saving this change removes the stored OpenRouter key.</p>
<p id="router-sharing" hidden>To choose which bots respond, botdot sends messages and context to OpenRouter and TypeSafe.</p>
<label id="router-key" hidden>OpenRouter key <input name="key" type="password" autocomplete="off" spellcheck="false"></label>
<a id="router-get" class="btn" href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer" hidden>Get a key</a>
<span class="grow"></span>
<output></output><button class="btn pri" type="submit">Save</button><p role="alert"></p></form></section>
<section id="replays"><h2>Replays</h2>
<form id="replays-form" class="panel share">
<p class="hint" id="replay-help">Replays test changes on past tasks without sending or saving anything. Enter 0 to turn them off.</p>
<label>Replays an hour <input name="replaysPerHour" type="number" aria-describedby="replay-help" min="0" max="60" step="1" required></label>
<span class="grow"></span>
${saveControls('Save')}</form></section>
<section id="boat"><h2>boat.dev <span class="connection" role="status">Checking…</span></h2>
<p id="boat-unsaved" role="alert" hidden></p>
<form id="boat-form" class="panel share service" method="post">
<label>boat.dev API key <input name="key" type="password" autocomplete="off" spellcheck="false" required></label>
<a class="btn" href="https://boat.dev/dashboard?tab=api-keys" target="_blank" rel="noopener noreferrer">Get a key</a>
<span class="grow"></span><output></output>
<button class="btn" type="button" id="boat-remove" hidden>Remove</button>
<button class="btn pri" type="submit">Save</button><p role="alert"></p>
<p>To move a computer to a Boat PC, save the key and open <a href="#accounts">Accounts</a>.</p></form></section>
<section id="composio"><h2>Composio <span class="connection" role="status">Checking…</span></h2>
<form id="composio-form" class="panel share service" method="post">
<label>Composio project key <input name="key" type="password" autocomplete="off" spellcheck="false" required aria-describedby="composio-trust"></label>
<a class="btn" href="https://platform.composio.dev" target="_blank" rel="noopener noreferrer">Get a key</a>
<span class="grow"></span><output></output>
<button class="btn" type="button" id="composio-remove" hidden>Remove</button>
<button class="btn pri" type="submit">Save</button><p role="alert"></p>
<p id="composio-trust">Every account can read this key and access the project’s connected apps. Share it only with people you trust.</p></form></section>
</div>
</main></div>
<script src="/front-door/admin.js"></script></body></html>`;

const ended = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>This link was used or has ended. Ask the admin of this machine for a new one.</p>`);

// A refusal for a blocked address or one past the daily limit of new accounts (#913): plain words, nothing of the block.
// Also a link revoked before it was used (#1279).
const refused = (text) => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>${esc(text)}</p>`, { script: '' });

// A sign-up link on a full machine (#912): it makes no account now, and stays open for later.
const full = () => page('botdot', `<h1>bot<span>·</span>dot</h1>
<p>This machine is full. Your link still works: try it again later.</p>`, { script: '' });

// The browser's half: WebAuthn wants bytes where the front door sends base64url, and the other way round.
const SCRIPT = `'use strict';
(() => {
  const toBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const toText = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  const said = (t) => { document.getElementById('said').textContent = t; };
  async function post(path, body) {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The front door could not do that.');
    return data;
  }
  const out = (c) => ({
    id: c.id, rawId: toText(c.rawId), type: c.type,
    response: Object.fromEntries(['clientDataJSON', 'attestationObject', 'authenticatorData', 'signature', 'userHandle']
      .filter((k) => c.response[k]).map((k) => [k, toText(c.response[k])])),
  });
  const quiet = (e) => e && (e.name === 'NotAllowedError' || e.name === 'AbortError');
  // In a native app's browser (?app=android|desktop|ios&handoff=…: the Android app's Custom Tab, the desktop app's system browser,
  // the iOS app's ASWebAuthenticationSession sheet): the
  // sign-in goes back to the app as a code, not as this page's cookie. A browser may open no app without a fresh tap
  // (Chrome on Android, once the passkey took a while), so the way back is also a link to tap.
  const asked = new URLSearchParams(location.search);
  const native = ['android', 'desktop', 'ios'].includes(asked.get('app')) && asked.get('handoff');
  const sheet = native ? { app: asked.get('app'), handoff: asked.get('handoff') } : { app: 'web' };
  const done = (answer) => {
    // A room's invite link (ADR 068) came here to sign in first: back to it, so that the page opens "Join".
    if (!sheet.handoff) return location.replace('/' + (/^#rooms[/]join=[A-Za-z0-9_-]{1,100}$/.test(location.hash) ? location.hash : ''));
    const back = 'botdot://signed-in?code=' + encodeURIComponent(answer.code);
    const link = document.getElementById('back');
    if (link) { link.href = back; link.hidden = false; }
    location.replace(back);
  };

  // What a form waits for before its button works (#987, #1571): the terms' box ticked and, on a managed machine, Feedback's
  // yes or no chosen. A part hidden (a sign-in that needs only one of them) counts for nothing.
  const termsBox = (form) => form.elements.agree || null;
  const question = (form) => form.querySelector('#feedback-ask');
  const chosen = (form) => { const r = form.querySelector('input[name="feedback"]:checked'); return r ? r.value === 'yes' : null; };
  const ready = (form) => {
    const box = termsBox(form), ask = question(form);
    return (!box || box.closest('label').hidden || box.checked) && (!ask || ask.hidden || chosen(form) !== null);
  };
  const wire = (form) => {
    const button = form.querySelector('button');
    const sync = () => { button.disabled = !ready(form); };
    form.addEventListener('change', sync);
    form.sync = sync;
    sync();
  };
  for (const id of ['sign-up', 'agree-again']) { const form = document.getElementById(id); if (form && (termsBox(form) || question(form))) wire(form); }
  // The answers a form gives: the box's tick and the choice, each only while it is shown.
  const agreed = (form) => {
    const box = termsBox(form), ask = question(form);
    return { ...(box && !box.closest('label').hidden ? { agree: box.checked } : {}), ...(ask && !ask.hidden && chosen(form) !== null ? { feedback: chosen(form) } : {}) };
  };
  // A sign-in's second step shows only what the account has yet to do: the terms to agree to, the question to answer.
  const askAgain = (answer, hide) => {
    waiting = answer.agreement;
    const box = termsBox(again), ask = question(again);
    if (box) { box.closest('label').hidden = !answer.terms; box.required = !!answer.terms; }
    if (ask) { ask.hidden = answer.feedbackAsk !== true; for (const r of ask.querySelectorAll('input')) r.required = answer.feedbackAsk === true; }
    again.sync();
    hide.hidden = true; again.hidden = false;
  };

  const demo = document.getElementById('demo-sign-in');
  if (demo) demo.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const button = demo.querySelector('button');
    button.disabled = true; said('');
    try {
      const answer = await post('/sign-in', { demoCode: demo.elements.code.value, ...sheet });
      if (answer.agreement && again) return askAgain(answer, demo);
      done(answer);
    } catch (e) { said(e.message); } finally { button.disabled = false; }
  });
  let waiting = null; // the agreement a sign-in waits for (#987)
  const signIn = document.getElementById('sign-in');
  if (signIn) signIn.addEventListener('click', async () => {
    signIn.disabled = true; said('');
    try {
      const { publicKey } = await post('/sign-in/options', {});
      publicKey.challenge = toBytes(publicKey.challenge);
      const c = await navigator.credentials.get({ publicKey });
      const answer = await post('/sign-in', { credential: out(c), ...sheet });
      if (answer.agreement && again) return askAgain(answer, signIn);
      done(answer);
    } catch (e) { if (!quiet(e)) said(e.message); } finally { signIn.disabled = false; }
  });

  // A sign-in after the terms changed (#987): the passkey is right, and the account opens once its owner agrees.
  const again = document.getElementById('agree-again');
  if (again) again.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const button = again.querySelector('button');
    button.disabled = true; said('');
    try { done(await post('/sign-in/agree', { agreement: waiting, ...agreed(again) })); } catch (e) {
      said(e.message);
      again.hidden = true; if (signIn) signIn.hidden = false; if (demo) demo.hidden = false;
    } finally { button.disabled = !ready(again); }
  });

  // The paused page's way out: this browser signs out, and the sign-in page takes another account's passkey.
  const other = document.getElementById('other');
  if (other) other.addEventListener('click', async () => {
    other.disabled = true; said('');
    try { await post('/sign-out', {}); location.replace('/sign-in'); } catch (e) { said(e.message); other.disabled = false; }
  });

  const signUp = document.getElementById('sign-up');
  if (signUp) signUp.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const button = signUp.querySelector('button');
    const name = signUp.elements.name.value.trim();
    const login = signUp.elements.login ? { login: signUp.elements.login.value.trim() } : {};
    const agree = agreed(signUp);
    if (!ready(signUp)) return;
    button.disabled = true; said('');
    try {
      const { publicKey } = await post(location.pathname + '/options', { name, ...login, ...agree });
      publicKey.challenge = toBytes(publicKey.challenge);
      publicKey.user.id = toBytes(publicKey.user.id);
      const c = await navigator.credentials.create({ publicKey });
      done(await post(location.pathname, { name, ...login, ...agree, credential: out(c), ...sheet }));
    } catch (e) { if (!quiet(e)) said(e.message); } finally { button.disabled = false; }
  });
})();
`;

// The admin page's half: lists the accounts and the links; suspends, resumes and deletes an account, makes a sign-in
// link for one, and makes and revokes sign-up links. Everything it shows is text, never markup.
const ADMIN_SCRIPT = `'use strict';
(() => {
  // A question before a step that can't be taken back, drawn by the page and never by the browser's confirm(), which
  // the desktop app's WebKit on the Mac answers no without showing. True for a yes; Cancel or Escape is a no.
  function askFirst(question, yes) {
    const box = document.createElement('dialog');
    box.className = 'ask';
    const p = document.createElement('p');
    p.textContent = question;
    const no = document.createElement('button');
    no.type = 'button'; no.className = 'btn'; no.textContent = 'Cancel';
    const go = document.createElement('button');
    go.type = 'button'; go.className = 'btn pri danger'; go.textContent = yes;
    const end = document.createElement('div');
    end.className = 'row-end';
    end.append(no, go);
    box.append(p, end);
    document.body.append(box);
    return new Promise((resolve) => {
      let said = false;
      go.addEventListener('click', () => { said = true; box.close(); });
      no.addEventListener('click', () => box.close());
      box.addEventListener('close', () => { box.remove(); resolve(said); });
      box.showModal();
    });
  }
  const said = (t) => { document.getElementById('said').textContent = t; };
  async function call(method, path, body = {}) {
    const res = await fetch(path, { method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The front door could not do that.');
    return data;
  }
  const day = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const date = (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
  // A day of this year without its year, an older one with it: "Oct 18", "Oct 18, 2025".
  const short = (iso) => { const d = new Date(iso); return d.toLocaleDateString(undefined, d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { dateStyle: 'medium' }); };
  // How long ago, in the largest unit that fits, up to a week; then the day.
  function ago(iso, now = Date.now()) {
    const min = Math.floor((now - Date.parse(iso)) / 60_000);
    if (min < 1) return 'just now';
    if (min < 60) return min + ' min ago';
    if (min < 24 * 60) return Math.floor(min / 60) + ' h ago';
    if (min < 7 * 24 * 60) return Math.floor(min / 60 / 24) + ' d ago';
    return short(iso);
  }
  const el = (tag, text) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; return e; };
  const div = (cls, ...kids) => { const e = el('div'); e.className = cls; e.append(...kids); return e; };
  const span = (cls, text) => { const e = el('span', text); if (cls) e.className = cls; return e; };
  const button = (text, act, cls = 'sm') => {
    const b = el('button', text);
    b.type = 'button';
    b.className = 'btn ' + cls;
    b.addEventListener('click', async () => {
      b.disabled = true; said('');
      try { await act(); } catch (e) { said(e.message); } finally { b.disabled = false; }
    });
    return b;
  };
  // A link that is shown once, when it is made.
  function shown(id, label, { url, link }) {
    const box = document.getElementById(id);
    box.hidden = false;
    const title = box.querySelector('label');
    title.textContent = label + ' Shown once. Works once' + (link?.expires ? ' until ' + day(link.expires) : '') + '.';
    const field = box.querySelector('input');
    field.value = url;
    const status = el('output');
    const copy = button('Copy link', async () => {
      status.textContent = '';
      try {
        await navigator.clipboard.writeText(field.value);
        status.textContent = 'Copied';
      } catch {
        field.focus(); field.select();
        status.textContent = 'Could not copy the link. Copy it manually.';
      }
    }, 'pri');
    box.setAttribute('data-link', link?.id || '');
    box.replaceChildren(title, field, copy, status);
    field.focus(); field.select();
  }

  // ---------- shares and load ----------
  const GB = 1e9;
  const gb = (bytes) => (bytes >= 10 * GB ? Math.round(bytes / GB) : Math.round(bytes / GB * 10) / 10) + ' GB';
  const one = (n) => Math.round(n * 10) / 10;
  const cpus = (n) => n + ' CPU' + (n === 1 ? '' : 's');
  const shareText = (s) => [cpus(s.cpu), s.ram + ' GB RAM', s.disk + ' GB disk'].join(' · ');
  // A bar of used against all: amber from 80%, red when full.
  function bar(used, all, full) {
    const part = all > 0 ? Math.min(1, Math.max(0, used / all)) : 0;
    const fill = el('span');
    fill.style.width = Math.round(part * 100) + '%';
    if (full || part >= 0.98) fill.className = 'err';
    else if (part >= 0.8) fill.className = 'warn';
    return div('bar', fill);
  }
  function tile(name, value, of, used, all) {
    const v = span('v', value);
    v.append(el('small', of));
    return div('tile panel', span('k', name), v, bar(used, all));
  }
  function fill(form, share) { for (const k of ['cpu', 'ram', 'disk']) form.elements[k].value = share[k]; }
  const read = (form) => Object.fromEntries(['cpu', 'ram', 'disk'].map((k) => [k, Number(form.elements[k].value)]));
  // Keep the result with the action, even after the admin visits another section.
  function feedbackFor(container) {
    const status = container.querySelector('output');
    const error = container.querySelector('[role=alert]');
    return (message = '', failure = '') => {
      status.textContent = message;
      error.textContent = failure;
    };
  }
  // A share or limit can refresh while the admin edits another field. Keep the
  // latest value of each for Discard, even when only half the sign-up form saved.
  function trackEdits(form, save) {
    const changed = new Set();
    const saved = new Map();
    const submit = form.querySelector('button[type=submit]');
    const discard = form.querySelector('button[type=reset]');
    const feedback = feedbackFor(form);
    let saving = false;
    let revision = 0;
    for (const field of form.querySelectorAll('input')) field.disabled = true;
    // A GET started before or during a save must not restore an older value after it.
    async function refresh(request, draw) {
      const before = revision;
      const result = await request;
      if (!saving && before === revision) draw(result);
    }
    function actions() {
      discard.hidden = !changed.size;
      submit.disabled = !changed.size || saving || saved.size !== form.querySelectorAll('input').length;
    }
    function receive(values) {
      for (const [name, value] of Object.entries(values)) {
        const field = form.elements[name];
        saved.set(name, String(value));
        if (!changed.has(name)) field.value = value;
        field.disabled = saving;
      }
      if (changed.size) actions();
    }
    form.addEventListener('input', ({ target }) => {
      feedback();
      if (target.value === saved.get(target.name) && !target.validity.badInput) changed.delete(target.name);
      else changed.add(target.name);
      actions();
    });
    form.addEventListener('reset', (ev) => {
      ev.preventDefault();
      for (const name of changed) form.elements[name].value = saved.get(name);
      changed.clear();
      feedback();
      actions();
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (submit.disabled) return;
      saving = true;
      for (const c of form.elements) c.disabled = true;
      feedback('Saving…');
      try {
        await save(form, name => changed.has(name), name => changed.delete(name));
        changed.clear();
        for (const [name, value] of saved) form.elements[name].value = value;
        feedback('Saved');
      } catch (e) {
        feedback('', e.message);
      } finally {
        revision++;
        saving = false;
        for (const c of form.elements) c.disabled = false;
        actions();
      }
    });
    return { receive, refresh };
  }
  const shareSettings = trackEdits(document.getElementById('default-share'), async (form) => {
    const { share } = await call('POST', '/admin/share', read(form));
    shareSettings.receive(share);
    showAccounts().catch(e => said(e.message));
  });
  function showMachine() {
    return shareSettings.refresh(call('GET', '/admin/share'), drawMachine);
  }
  function drawMachine({ share, machine: m }) {
    const was = machineGb;
    machineGb = m && m.ramTotal > 0 ? Math.round(m.ramTotal / 2 ** 30) : null;
    if (machineGb !== was && !document.querySelector('.confirm')) drawAccounts();
    document.getElementById('machine-load').replaceChildren(...(m
      ? [tile('CPU load', String(one(m.load)), 'on ' + cpus(m.cpus), m.load, m.cpus),
        tile('RAM', gb(m.ramUsed), 'of ' + gb(m.ramTotal), m.ramUsed, m.ramTotal),
        tile('Disk', gb(m.diskUsed), 'of ' + gb(m.diskTotal), m.diskUsed, m.diskTotal)]
      : [span('panel none', 'No load measured yet.')]));
    shareSettings.receive(share);
  }
  // ---------- the accounts table (#910) ----------
  // A cell of what root's step measured of an account against its share: "used / share" over a bar, red when it is
  // full; the share alone while nothing is measured yet.
  function meter(used, all, text, shareText, full) {
    const cell = el('td');
    cell.className = 'meter' + (full ? ' err' : '');
    if (used === undefined) { cell.append(span('', '– / ' + shareText)); return cell; }
    cell.append(span('', text), bar(used, all, full));
    return cell;
  }
  // An account's RAM share above the machine's RAM, as root's step measured it (#1557): none while it is not measured.
  let machineGb = null;
  const ramOver = (a) => machineGb !== null && a.share.ram > machineGb;
  const ramNear = (a) => !!(a.use && a.use.ram >= a.share.ram * GB * 0.9);
  const ramHigh = (a) => !!(a.use && a.use.ramHighSeconds >= 600);
  // The marks of a row: a full disk (its runs fail with "No space left on the server"), near its RAM (it slows down,
  // then its site stalls on disk reads, #126: marked from 90%, before that happens), and commands running longer than
  // five minutes (#831): how many and the oldest, red past the longest one may run.
  const updateDidNotFinish = a => ['failed', 'kept'].includes(a.update?.last?.state);
  function warnings(a) {
    const out = [];
    if (a.use?.full) out.push(['Disk full', true]);
    if (ramNear(a)) out.push(['Near its RAM', true]);
    if (ramOver(a)) out.push(['Share is larger than this machine', true]);
    if (updateDidNotFinish(a)) out.push(['Update failed', true]);
    const long = a.long;
    if (long?.count) out.push([long.count + ' long ' + (long.count === 1 ? 'command' : 'commands') + ' · ' + Math.round(long.oldestSeconds / 60) + ' min', long.oldestSeconds > 900]);
    return out;
  }
  // The account's one computer, which all its bots work on (ADR 035), and whose share it has.
  function shareLine(a) {
    const u = a.use || {};
    const parts = [];
    if (u.computers !== undefined) parts.push(u.computers > 0 ? 'Computer on' : 'Computer off');
    if (a.computer) parts.push(PLACES[a.computer] + (a.boatSize ? ' ' + sizeName(a.boatSize.size) : ''));
    parts.push((a.ownShare ? 'Own share: ' : 'Default share: ') + shareText(a.share));
    return el('p', parts.join(' · '));
  }
  // One box at a time opens under an account's row: its own share, or its deletion.
  function opened(at, box) {
    const was = at.querySelector('.confirm');
    if (was) was.remove();
    box.className = 'confirm';
    at.append(box);
  }
  function shareForm(at, a) {
    const box = el('div');
    const form = el('form');
    form.className = 'share';
    for (const [k, label, min, max] of [['cpu', 'CPUs', 1, 256], ['ram', 'RAM, GB', 2, 4096], ['disk', 'Disk, GB', 12, 100000]]) {
      const l = el('label', label + ' ');
      const i = el('input');
      i.name = k; i.type = 'number'; i.min = min; i.max = max; i.required = true;
      l.append(i);
      form.append(l);
    }
    fill(form, a.share);
    const save = el('button', 'Save share');
    save.setAttribute('aria-label', 'Save share for ' + a.name);
    save.type = 'submit';
    save.className = 'btn sm pri';
    form.append(save);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      save.disabled = true; said('');
      try { await call('POST', '/admin/accounts/' + a.name + '/share', read(form)); await showAccounts(); } catch (e) { said(e.message); } finally { save.disabled = false; }
    });
    const acts = div('acts');
    if (a.ownShare) acts.append(button('Back to the default share', async () => { await call('POST', '/admin/accounts/' + a.name + '/share', { default: true }); await showAccounts(); }));
    acts.append(span('sp'), button('Close', async () => box.remove()));
    box.append(form, acts);
    opened(at, box);
    form.elements.cpu.focus();
  }
  // Where the account's computer is (ADR 146): the admin alone moves it, its bots' files copied or not.
  const PLACES = { linux: 'This machine', boat: 'Boat PC' };
  function computerBox(at, a, to) {
    const box = el('div');
    const move = (copy) => async () => {
      await call('POST', '/admin/accounts/' + a.name + '/computer', { place: to, moveFiles: copy });
      await showAccounts();
    };
    box.append(el('p', 'Copy the bots’ files of ' + a.name + ' to ' + (to === 'boat' ? 'the Boat PC' : 'this machine') + '?'),
      div('acts', button('Copy files', move(true), 'sm pri'), button('Start empty', move(false)), span('sp'), button('Close', async () => box.remove())));
    opened(at, box);
  }
  // The size of its Boat PC (ADR 163): the admin's, as where it is. Each machine takes it when it starts next.
  const sizeName = (id) => id.charAt(0).toUpperCase() + id.slice(1);
  function sizeBox(at, a) {
    const box = el('div');
    const label = el('label', 'Size ');
    const pick = el('select');
    for (const s of a.boatSize.sizes.filter((x) => x.available || x.id === a.boatSize.size)) {
      const o = el('option', sizeName(s.id) + ' · ' + s.cpus + ' CPU · ' + s.memoryGB + ' GB');
      o.value = s.id;
      o.selected = s.id === a.boatSize.size;
      pick.append(o);
    }
    label.append(pick);
    box.append(label, div('acts', button('Save', async () => { await call('POST', '/admin/accounts/' + a.name + '/boat-size', { size: pick.value }); await showAccounts(); }, 'sm pri'),
      span('sp'), button('Close', async () => box.remove())));
    opened(at, box);
    pick.focus();
  }
  function deleteBox(at, a) {
    // Asked here: the account's name, typed.
    const box = el('div');
    const label = el('label', 'Type ' + a.name + ' to delete it for good: its bots, chats, data and computers');
    const field = el('input');
    field.id = 'delete-' + a.name;
    field.className = 'wide';
    label.htmlFor = field.id;
    field.autocomplete = 'off';
    field.spellcheck = false;
    box.append(label, field, div('acts', button('Delete ' + a.name, async () => {
      const done = await call('POST', '/admin/accounts/' + a.name + '/delete', { name: field.value.trim() });
      openRow = null;
      await showAccounts();
      if (done.boat) said(a.name + ' is deleted. ' + done.boat + '. Delete what is left on boat.dev.');
    }, 'sm danger'), span('sp'), button('Close', async () => box.remove())));
    opened(at, box);
    field.focus();
  }

  // An account's own update (ADR 053), in words: waiting for a version until its deadline, being switched, or how its
  // last switch went.
  const updateSchedule = {
    night: { timing: 'at night when idle', choice: 'Its owner chose to update at night, when idle.' },
    ready: { timing: 'as soon as idle', choice: 'Its owner chose to update as soon as it is ready.' },
    manual: { timing: 'when its owner chooses', choice: 'Its owner chooses when it moves to a new version, up to the deadline.' },
  };
  function updateText(u) {
    if (u.asked || (u.last && u.last.state === 'switching')) return 'Moving to the new version…';
    if (u.ready) {
      const { timing } = updateSchedule[u.plan || u.when] || updateSchedule.manual;
      return (u.ready.version ? 'Version ' + u.ready.version : 'An update') + ' is ready. Switches ' + timing + '. Deadline is ' + day(u.ready.deadline) + '.';
    }
    // The owner's "when" (ADR 271); an older front door says only autoUpdate.
    const auto = updateSchedule[u.when]?.choice || (u.autoUpdate ? 'Updates with every account.' : updateSchedule.manual.choice);
    if (u.last && (u.last.state === 'kept' || u.last.state === 'failed')) return auto + ' Its last move to a new version didn’t happen: ' + (u.last.error || 'see root’s step’s log') + '.';
    return auto;
  }
  // What opens under a row: the share and the update in words, and every action on the account. Delete is plain
  // here and red only in its own box.
  function accountBox(a) {
    const box = div('account');
    box.append(shareLine(a));
    // Near its RAM (#126): what to do about it, beside Change share.
    if (ramNear(a)) box.append(span('mark err', 'Near its RAM: its site may stall. Give it more RAM.'));
    if (ramOver(a)) box.append(span('mark err', 'Share is larger than this machine: it can never use all of it. Give it less RAM.'));
    const up = a.update;
    if (up) box.append(el('p', updateText(up)));
    const acts = div('acts', button('Change share', async () => shareForm(box, a), 'sm pri'));
    if (a.computer) {
      const to = a.computer === 'boat' ? 'linux' : 'boat';
      acts.append(button(to === 'boat' ? 'Move computer to Boat PC' : 'Move computer to this machine', async () => computerBox(box, a, to)));
    }
    if (a.boatSize) acts.append(button('Change size', async () => sizeBox(box, a)));
    if (up && up.canUpdate) acts.append(button('Update now', async () => { await call('POST', '/admin/accounts/' + a.name + '/update'); await showAccounts(); }));
    if (!a.admin) {
      acts.append(a.state === 'suspended'
        ? button('Resume', async () => { await call('POST', '/admin/accounts/' + a.name + '/resume'); await showAccounts(); })
        : button('Suspend', async () => { await call('POST', '/admin/accounts/' + a.name + '/suspend'); await showAccounts(); }));
    }
    // Every session of the account ends (#914); the button then says so. The admin's own: asked first, then signed in again.
    const signOut = button('Sign out everywhere', async () => {
      if (a.admin && !(await askFirst('Sign yourself out everywhere? Every device of yours, this one too, signs in again with its passkey.', 'Sign out everywhere'))) return;
      const r = await call('POST', '/admin/accounts/' + a.name + '/sign-out');
      if (r.signIn) { location.assign(r.signIn); return; }
      signOut.textContent = 'Signed out everywhere';
    });
    acts.append(signOut);
    acts.append(button('New sign-in link', async () => {
      const made = await call('POST', '/admin/accounts/' + a.name + '/sign-in-link');
      shown('sign-in-made', 'This link creates a new passkey for ' + a.name + '.', made);
      await showLinks();
    }));
    const audit = el('a', 'View audit log');
    audit.href = '#audit?account=' + encodeURIComponent(a.name);
    audit.className = 'btn sm';
    acts.append(audit);
    if (!a.admin) acts.append(span('sp'), button('Delete', async () => deleteBox(box, a)));
    box.append(acts);
    return box;
  }
  const STATES = { running: 'Running', suspended: 'Suspended', making: 'Being made', starting: 'Starting', stopped: 'Not running' };
  const TONES = { running: 'ok', suspended: 'warn', stopped: 'err' };
  // The columns: the ones with a key sort, first in the direction that puts the most telling row on top (a name from
  // A, the newest join and sign-in, the most used), and the other way on a second click.
  const NEVER = -Infinity;
  const COLUMNS = [
    ['Account', 'name', 1, (a) => a.name],
    ['State', null],
    ['Joined', 'joined', -1, (a) => Date.parse(a.created) || NEVER],
    ['Last seen', 'seen', -1, (a) => (a.lastSeen ? Date.parse(a.lastSeen) : NEVER)],
    ['CPU', 'cpu', -1, (a) => (a.use && a.use.cpu !== undefined ? a.use.cpu : NEVER)],
    ['RAM', 'ram', -1, (a) => (a.use && a.use.ram !== undefined ? a.use.ram : NEVER)],
    ['Disk', 'disk', -1, (a) => (a.use && a.use.diskUsed !== undefined ? a.use.diskUsed : NEVER)],
  ];
  let accountsNow = [];
  let sortBy = { key: 'name', dir: 1 };
  let openRow = null;
  function sortOn(key) {
    const col = COLUMNS.find((c) => c[1] === key);
    sortBy = sortBy.key === key ? { key, dir: -sortBy.dir } : { key, dir: col[2] };
    drawAccounts();
  }
  function drawHead() {
    const head = document.getElementById('account-head');
    head.replaceChildren(...COLUMNS.map(([title, key]) => {
      const th = el('th');
      if (!key) { th.textContent = title; return th; }
      const b = el('button', title);
      b.type = 'button';
      b.addEventListener('click', () => sortOn(key));
      th.append(b);
      if (sortBy.key === key) th.setAttribute('aria-sort', sortBy.dir > 0 ? 'ascending' : 'descending');
      return th;
    }));
  }
  // The rows that match what is typed (part of a name) and the state picked, in the order asked for.
  function shownAccounts() {
    const q = document.getElementById('account-search').value.trim().toLowerCase();
    const state = document.getElementById('account-state').value;
    const attention = document.getElementById('attention').checked;
    const value = COLUMNS.find((c) => c[1] === sortBy.key)[3];
    const byName = (x, y) => x.name.localeCompare(y.name);
    return accountsNow
      .filter((a) => (!q || a.name.toLowerCase().includes(q)) && (!state || a.state === state))
      .filter((a) => !attention || warnings(a).length)
      .sort((x, y) => {
        const p = value(x), r = value(y);
        const d = typeof p === 'string' ? p.localeCompare(r) : p === r ? 0 : p < r ? -1 : 1;
        return d * sortBy.dir || byName(x, y);
      });
  }
  // The state filter offers the states the accounts are in, and keeps the one picked while it is there.
  function drawStates() {
    const pick = document.getElementById('account-state');
    const was = pick.value;
    const all = el('option', 'All states');
    all.value = '';
    const here = Object.keys(STATES).filter((k) => accountsNow.some((a) => a.state === k));
    for (const a of accountsNow) if (!STATES[a.state] && !here.includes(a.state)) here.push(a.state);
    pick.replaceChildren(all, ...here.map((k) => { const o = el('option', STATES[k] || k); o.value = k; return o; }));
    pick.value = here.includes(was) ? was : '';
  }
  function toggleRow(name) {
    openRow = openRow === name ? null : name;
    drawAccounts();
    document.getElementById('account-rows').querySelector('[aria-label="' + name + '"]')?.focus({ preventScroll: true });
  }
  function drawAccounts() {
    drawHead();
    const list = shownAccounts();
    const rows = [];
    for (const a of list) {
      const row = el('tr');
      const open = a.name === openRow;
      row.className = 'row' + (a.state === 'suspended' ? ' dim' : '') + (open ? ' open' : '');
      row.tabIndex = 0;
      row.setAttribute('aria-expanded', String(open));
      row.setAttribute('aria-label', a.name);
      row.addEventListener('click', () => toggleRow(a.name));
      row.addEventListener('keydown', (ev) => { if (ev.target === row && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); toggleRow(a.name); } });
      const av = span('av' + (a.admin ? ' you' : ''), a.name.slice(0, 1));
      av.setAttribute('aria-hidden', 'true');
      const nm = div('nm', a.name);
      if (a.admin) nm.append(' ', el('small', '(you)'));
      const who = el('td');
      const mk = warnings(a).map(([text, urgent]) => span(urgent ? 'mark err' : 'mark', text));
      who.append(div('who', av, div('', nm, ...(mk.length ? [div('marks', ...mk)] : []))));
      const state = el('td');
      state.append(span('state ' + (TONES[a.state] || 'off'), STATES[a.state] || a.state));
      const joined = el('td', short(a.created));
      joined.title = day(a.created);
      const seen = el('td', a.lastSeen ? ago(a.lastSeen) : '–');
      if (a.lastSeen) seen.title = day(a.lastSeen);
      const u = a.use || {}, s = a.share;
      const size = u.diskSize || s.disk * GB;
      row.append(who, state, joined, seen,
        meter(u.cpu, s.cpu, u.cpu === undefined ? '' : one(u.cpu) + ' / ' + s.cpu, String(s.cpu)),
        meter(u.ram, s.ram * GB, u.ram === undefined ? '' : gb(u.ram) + ' / ' + s.ram + ' GB', s.ram + ' GB', ramHigh(a)),
        meter(u.diskUsed, size, u.diskUsed === undefined ? '' : gb(u.diskUsed) + ' / ' + gb(size), s.disk + ' GB', !!u.full));
      for (const i of [2, 4, 5, 6]) row.children[i].setAttribute('data-label', COLUMNS[i][0]);
      rows.push(row);
      if (open) {
        const line = el('tr');
        const cell = el('td');
        cell.colSpan = COLUMNS.length;
        cell.className = 'detail';
        cell.append(accountBox(a));
        line.className = 'open';
        line.append(cell);
        rows.push(line);
      }
    }
    document.getElementById('account-rows').replaceChildren(...rows);
    document.getElementById('account-none').hidden = list.length > 0 || accountsNow.length === 0;
  }
  async function showAccounts() {
    const { accounts } = await call('GET', '/admin/accounts');
    accountsNow = accounts;
    const count = accounts.filter(a => !a.ownShare).length;
    document.getElementById('share-scope').textContent = 'Applies to new accounts and ' + count + (count === 1 ? ' existing account' : ' existing accounts') + ' without their own share.';
    if (openRow && !accounts.some((a) => a.name === openRow)) openRow = null;
    document.getElementById('accounts-count').textContent = accounts.length;
    drawStates();
    drawAccounts();
  }
  document.getElementById('account-search').addEventListener('input', () => drawAccounts());
  document.getElementById('attention').addEventListener('change', () => drawAccounts());
  document.getElementById('account-state').addEventListener('change', () => drawAccounts());

  const what = (l) => l.state === 'open' ? 'Open until ' + day(l.expires)
    : l.state === 'used' ? 'Used by ' + l.account + ' on ' + day(l.usedAt)
    : l.revokedAt ? 'Revoked on ' + day(l.revokedAt) : 'Ended on ' + day(l.expires);
  const linkState = (l) => l.state === 'open' ? ['ok', 'Open'] : l.state === 'used' ? ['off', 'Used'] : l.revokedAt ? ['err', 'Revoked'] : ['off', 'Ended'];
  async function showLinks() {
    const { links } = await call('GET', '/admin/links');
    document.getElementById('links-count').textContent = links.filter((l) => l.state === 'open').length || '';
    document.getElementById('links').replaceChildren(...links.map((l) => {
      const row = el('li');
      const [tone, word] = linkState(l);
      const text = div('what', (l.signIn ? 'Sign-in link: ' : '') + what(l));
      text.append(el('span', 'Made ' + day(l.created) + (l.for ? ', for ' + l.for : '')));
      row.append(span('pill ' + tone, word), text);
      if (l.state === 'open') row.append(button('Revoke', async () => {
        await call('POST', '/admin/links/' + l.id + '/revoke');
        for (const box of document.querySelectorAll('.shown[data-link]')) {
          if (box.dataset.link === l.id) { box.hidden = true; box.querySelector('input').value = ''; }
        }
        await showLinks();
      }));
      return row;
    }));
  }
  // How many more accounts fit, and the maximum (#912): one line, and the maximum to set, empty for none.
  // Two independent saves. A retry sends only the part that did not succeed.
  const limitsSettings = trackEdits(document.getElementById('capacity'), async (form, changed, saved) => {
    if (changed('max')) {
      const v = form.elements.max.value;
      showCapacity(await call('POST', '/admin/capacity', { max: v === '' ? null : Number(v) }));
      saved('max');
    }
    if (changed('perDay')) showBlocks(await call('POST', '/admin/blocks/limit', { limit: Number(form.elements.perDay.value) }));
  });
  function showCapacity(c) {
    const room = c.room === null ? 'Room not measured yet' : c.room === 0 ? 'No room for another account' : 'Room for ' + c.room + ' more ' + (c.room === 1 ? 'account' : 'accounts');
    const max = c.max === null ? '' : ' · ' + c.accounts + ' of ' + c.max + ' accounts';
    const line = document.getElementById('room');
    line.textContent = '';
    line.append(el('b', room + max));
    if (c.full) line.append(' · ', span('pill err', 'Full'));
    limitsSettings.receive({ max: c.max ?? '' });
  }
  // ---------- blocked addresses (#913) ----------
  const blockForm = document.getElementById('block-form');
  const LEVELS = { 'sign-up': ['off', 'No sign-up'], access: ['err', 'No access'] };
  function showBlocks(r) {
    limitsSettings.receive({ perDay: r.limit });
    document.getElementById('block-list').replaceChildren(...r.blocks.map((b) => {
      const row = el('li');
      const [tone, word] = LEVELS[b.level] || ['off', b.level];
      const text = div('what', b.cidr);
      text.append(el('span', (b.until ? 'Until ' + day(b.until) : 'Until removed') + (b.note ? ' · ' + b.note : '')));
      row.append(span('pill ' + tone, word), text, button('Remove', async () => showBlocks(await call('POST', '/admin/blocks/' + b.id + '/remove'))));
      return row;
    }));
  }
  const blockDiscard = blockForm.querySelector('button[type=reset]');
  const blockFeedback = feedbackFor(blockForm);
  blockForm.addEventListener('input', () => { blockFeedback(); blockDiscard.hidden = false; });
  blockForm.addEventListener('reset', () => { blockFeedback(); blockDiscard.hidden = true; });
  blockForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = blockForm.elements;
    const days = Number(f.days.value);
    const body = { cidr: f.cidr.value.trim(), level: f.level.value, note: f.note.value.trim() || undefined, until: days ? new Date(Date.now() + days * 864e5).toISOString() : undefined };
    for (const control of f) control.disabled = true;
    blockFeedback('Blocking…');
    try {
      showBlocks(await call('POST', '/admin/blocks', body));
      blockForm.reset();
      blockFeedback('Blocked');
    } catch (e) { blockFeedback('', e.message); }
    finally { for (const control of f) control.disabled = false; }
  });
  const newLink = document.getElementById('new-link');
  newLink.addEventListener('click', async () => {
    newLink.disabled = true; said('');
    try {
      shown('made', 'New sign-up link.', await call('POST', '/admin/links'));
      await showLinks();
    } catch (e) { said(e.message); } finally { newLink.disabled = false; }
  });

  // Signed releases let each account wait for its own schedule (ADR 271).
  // Locally built images move every running account during installation.
  let selfBuilt = false;
  const updateButton = document.getElementById('update');
  let watching = null;
  // The phase root's step is in (#195), in words: what it does now, and, lower-case, where a failed one stopped.
  function phaseText(phase, account) {
    const of = account ? ' of ' + account : '';
    switch (phase) {
      case 'check': return 'Checking the new version';
      case 'clean': return 'Removing unused images' + of;
      case 'preflight': return 'Checking ' + (account || 'the machine') + ' before anything changes';
      case 'download': return account ? 'Downloading for ' + account : 'Downloading the new version';
      case 'switch': return 'Moving ' + (account || 'every account') + ' to the new version';
      case 'front-door': return 'Restarting the front door';
      case 'done': return 'Finishing the update';
      default: return '';
    }
  }
  const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  function showUpdate(u) {
    selfBuilt = !!u.selfBuilt;
    const busy = u.asked || (u.update && u.update.state === 'updating');
    const last = u.update;
    const phase = last && phaseText(last.phase, last.account);
    // Root's last lines of update.log, so that a failed update needs no look at the machine.
    const lines = !busy && last && last.state === 'failed' && Array.isArray(last.log) ? last.log : [];
    let text = busy ? (last && last.state === 'updating' && phase ? phase + '…' : 'Updating botdot. This takes a few minutes.')
      : u.version ? 'The front door runs version ' + u.version + '.' : 'No version reported yet.';
    // The accounts it kept back (#194): each runs the version it ran, or none when that didn't start either.
    const kept = !busy && last && Array.isArray(last.accounts) ? last.accounts.filter((a) => a.result !== 'updated') : [];
    if (u.days) deadlineSettings.receive({ days: u.days });
    if (!busy && last && last.state === 'failed') text += ' The last update stopped' + (phase ? ' while ' + lower(phase) : '') + ': ' + (last.error || (lines.length ? 'see its log below' : 'see update.log on the machine')) + '.';
    else if (!busy && last && last.state === 'updated' && last.at) text += last.from && last.from === last.to ? ' It was the newest already on ' + day(last.at) + '.' : ' Updated on ' + day(last.at) + '.';
    const waiting = kept.filter(a => a.result === 'waiting');
    for (const a of waiting) text += ' ' + a.name + ' was left waiting on ' + (a.version ? 'version ' + a.version : 'the version it ran') + '.';
    for (const a of kept.filter((k) => k.result !== 'waiting')) {
      const why = a.error || 'see update.log on the machine';
      text += a.result === 'kept' ? ' ' + a.name + ' was kept on ' + (a.version ? 'version ' + a.version : 'the version it ran') + ': ' + why + '.'
        : ' ' + a.name + " doesn't run: " + why + '.';
    }
    // Whether a newer signed version exists, as root's step last found (#193).
    if (!busy && u.newest && u.version) text += u.newest.version !== u.version ? ' Version ' + u.newest.version + ' is available.' : ' This is the newest version.';
    document.getElementById('version').textContent = text;
    const log = document.getElementById('update-log');
    log.textContent = lines.join('\\n');
    log.hidden = !lines.length;
    document.getElementById('self-built').hidden = !selfBuilt;
    document.getElementById('scheduled').hidden = selfBuilt;
    document.getElementById('update-days').hidden = selfBuilt;
    updateButton.textContent = selfBuilt ? 'Install built version' : 'Download update';
    updateButton.disabled = busy;
    if (busy && !watching) watching = setInterval(watchUpdate, 5000);
    if (!busy && watching) { clearInterval(watching); watching = null; showAccounts().catch(() => {}); }
  }
  // The off-site backup (#1017): its line and "Back up now" on a machine that has one; else, where root's step can be
  // asked, the form that connects a Hetzner Storage Box with an API token (ADR 161). The repository's new password
  // stays until the admin says it is saved.
  const offsiteForm = document.getElementById('offsite-form');
  const offsiteBox = document.getElementById('offsite-box');
  let offsiteWatch = null;
  let savedKeep = '';
  const keep = document.getElementById('offsite-keep');
  const keepFeedback = feedbackFor(document.getElementById('offsite-state'));
  const backupStatus = document.querySelector('#offsite-section .connection');
  function showOffsite({ offsite: o, setup = {}, boxes }) {
    const el = document.getElementById('offsite');
    const busy = !o && !!setup.busy;
    document.getElementById('offsite-state').hidden = !o;
    document.getElementById('offsite-busy').hidden = !busy;
    offsiteForm.hidden = !!o || busy || !setup.can;
    const unavailable = !o && !setup.can && !setup.password && !busy;
    document.querySelector('.subnav a[href="#offsite-section"]').hidden = unavailable;
    document.getElementById('offsite-unavailable').hidden = !unavailable;
    backupStatus.textContent = unavailable ? '' : busy ? 'Connecting…' : o ? 'Connected' : 'Not configured';
    document.getElementById('offsite-reveal').hidden = !setup.password;
    document.getElementById('offsite-password').value = setup.password || '';
    if (!keep.disabled) {
      if (setup.keep && !keep.querySelector('option[value="' + setup.keep + '"]')) keep.append(new Option(setup.keep + ' latest', String(setup.keep)));
      savedKeep = setup.keep ? String(setup.keep) : '';
      if (document.activeElement !== keep) keep.value = savedKeep;
    }
    if (boxes) {
      const pick = offsiteForm.elements.box;
      pick.replaceChildren(...boxes.map((b) => { const op = el.ownerDocument.createElement('option'); op.value = String(b.id); op.textContent = b.name; return op; }));
      offsiteBox.hidden = false;
    }
    if (setup.error && !o && !busy) said(setup.error);
    const running = busy || (o && o.state === 'backing-up') || !!setup.now;
    document.getElementById('offsite-now').disabled = running;
    if (running && !offsiteWatch) offsiteWatch = setInterval(() => call('GET', '/admin/offsite').then(showOffsite, () => {}), 5000);
    if (!running && offsiteWatch) { clearInterval(offsiteWatch); offsiteWatch = null; }
    if (!o) return;
    const last = o.lastSuccess ? 'The last good off-site backup was on ' + day(o.lastSuccess) + '.' : 'No off-site backup has finished yet.';
    const t = o.restoreTest;
    const drill = t && t.state === 'failed' ? ' The restore test of ' + t.account + ' failed on ' + day(t.at) + ': ' + t.error + '.'
      : t && t.state === 'passed' ? ' The restore test of ' + t.account + ' passed on ' + day(t.at) + '.' : '';
    el.textContent = (o.state === 'failed' ? 'The off-site backup failed' + (o.at ? ' on ' + day(o.at) : '') + ': ' + (o.error || 'see offsite.log on the machine') + '. ' + last
      : o.late && !(t && t.state === 'failed') ? last + ' It is late.' : o.state === 'backing-up' ? 'Backing up off-site now. ' + last : last) + drill;
    el.style.color = o.late ? 'var(--err)' : '';
  }
  offsiteForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = offsiteForm.querySelector('button[type=submit]');
    b.disabled = true; said('');
    const body = { token: offsiteForm.elements.token.value.trim() };
    if (!offsiteBox.hidden) body.box = Number(offsiteForm.elements.box.value);
    try {
      const r = await call('POST', '/admin/offsite', body);
      if (!r.boxes) { offsiteForm.elements.token.value = ''; offsiteBox.hidden = true; }
      showOffsite(r);
    } catch (e) { said(e.message); } finally { b.disabled = false; }
  });
  document.getElementById('offsite-now').addEventListener('click', async () => {
    said('');
    try { showOffsite(await call('POST', '/admin/offsite/now')); } catch (e) { said(e.message); }
  });
  keep.addEventListener('change', async () => {
    keep.disabled = true;
    keepFeedback('Saving…');
    try {
      const result = await call('POST', '/admin/offsite/keep', { last: keep.value ? Number(keep.value) : null });
      keep.disabled = false;
      showOffsite(result);
      keepFeedback('Saved');
    } catch (e) {
      keep.value = savedKeep;
      keepFeedback('', e.message);
    } finally { keep.disabled = false; }
  });
  document.getElementById('offsite-password').addEventListener('focus', (ev) => ev.target.select());
  document.getElementById('offsite-saved').addEventListener('click', async () => {
    if (!(await askFirst("Saved the password? Without it the backup can't be read, and it isn't shown again.", 'Saved'))) return;
    said('');
    try { showOffsite(await call('POST', '/admin/offsite/password-saved')); } catch (e) { said(e.message); }
  });
  async function watchUpdate() {
    try { await deadlineSettings.refresh(call('GET', '/admin/update'), showUpdate); } catch { /* the front door is restarting */ }
  }
  const deadlineSettings = trackEdits(document.getElementById('update-days'), async form => {
    showUpdate(await call('POST', '/admin/update/days', { days: Number(form.elements.days.value) }));
    showAccounts().catch(e => said(e.message));
  });
  updateButton.addEventListener('click', async () => {
    updateButton.disabled = true;
    said('');
    try {
      // Recheck just before confirming. The list can be a minute old and redrawing
      // it here would clear any open share form when the admin goes back.
      const { accounts } = await call('GET', '/admin/accounts');
      const behind = accounts.filter(a => a.state !== 'suspended' && (a.update?.ready || updateDidNotFinish(a))).map(a => a.name);
      const question = selfBuilt
        ? 'Install the version built on this machine? The front door and all running accounts will restart. Work in progress may stop.'
        : 'Download the latest release? The front door restarts. Accounts normally switch when idle on their own schedules. ' +
          (behind.length ? 'These accounts are behind and may switch immediately, interrupting work: ' + behind.join(', ') + '.' : 'Accounts already a version behind may switch immediately.');
      if (await askFirst(question, updateButton.textContent)) showUpdate(await call('POST', '/admin/update'));
    } catch (e) { said(e.message); } finally { updateButton.disabled = !!watching; }
  });
  // The owners' feedback (#216): each report's text, as text, with whose it is, when, the kind, the app and the version,
  // and its screenshots (#223) as thumbnails, each an img made here, which opens the picture at full size.
  const KINDS = { bug: 'Bug', feature: 'Feature request' };
  const APPS = { web: 'web page', android: 'Android app', mac: 'Mac app', desktop: 'desktop app', ios: 'iOS app' }; // mac: reports sent before ADR 142
  // ---------- usage (ADR 105) ----------
  const FEATURE_NAMES = { groups: 'Groups', pages: 'Pages', jobs: 'Jobs', scripts: 'Script jobs', computer: 'Computer', vaultLogins: 'Vault logins', connectors: 'Connected apps', rooms: 'Shared rooms', boat: 'boat.dev' };
  const of = (n, all) => (all ? n + ' of ' + all : '–');
  const pct = (n, all) => (all ? Math.round(n / all * 100) + '%' : '–');
  function usageTile(name, value, sub) {
    const v = span('v', value);
    if (sub) v.append(el('small', sub));
    return div('tile panel', span('k', name), v);
  }
  function countRows(list, pairs) {
    list.replaceChildren(...(pairs.length ? pairs.map(([k, n]) => { const li = el('li', k); li.append(el('b', String(n))); return li; }) : [span('none', '–')]));
  }
  async function showUsage() {
    const u = await call('GET', '/admin/usage');
    const t = u.totals;
    const counted = t && u.accounts.some((a) => a.lastDay);
    document.getElementById('usage-day').textContent = counted ? date(u.day + 'T12:00:00Z') : '';
    document.getElementById('usage-lists').hidden = !counted;
    document.getElementById('usage-table-box').hidden = !counted;
    if (!counted) return document.getElementById('usage-tiles').replaceChildren(span('panel none', 'No usage counted yet.'));
    document.getElementById('usage-tiles').replaceChildren(
      usageTile('Weekly active', String(t.weeklyActive), 'of ' + t.accounts),
      usageTile('Activated', of(t.activated, t.activationKnown)),
      usageTile('Week 1', pct(t.week1, t.week1Of), t.week1Of ? 'of ' + t.week1Of : ''),
      usageTile('Week 4', pct(t.week4, t.week4Of), t.week4Of ? 'of ' + t.week4Of : ''),
      usageTile('Runs · 30 d', String(t.runs)),
      usageTile('Corrected', pct(t.corrected, t.counted)));
    countRows(document.getElementById('usage-errors'), Object.entries(t.errors).sort((a, b) => b[1] - a[1]).map(([k, n]) => [KIND_NAMES[k] || k, n]));
    countRows(document.getElementById('usage-features'), Object.entries(t.features).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([k, n]) => [FEATURE_NAMES[k] || k, n]));
    if (openAccount && !u.accounts.some((a) => a.name === openAccount)) openAccount = null;
    document.querySelector('#usage-table tbody').replaceChildren(...u.accounts.map((a) => {
      const row = el('tr');
      row.tabIndex = 0;
      row.dataset.account = a.name;
      row.setAttribute('aria-expanded', String(a.name === openAccount));
      row.setAttribute('aria-controls', 'usage-account');
      for (const v of [a.name, a.activeDays, a.runs, a.failed, pct(a.corrected, a.counted), a.bots ?? '–', pct(a.web, a.web + a.android) + ' · ' + pct(a.android, a.web + a.android), a.version || '–']) row.append(el('td', String(v)));
      row.addEventListener('click', () => pickAccount(a.name));
      row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pickAccount(a.name); } });
      return row;
    }));
    if (openAccount) await showAccountUsage(openAccount);
  }
  // One account's own numbers (#615): a row of the table opens them below it, the same row or Close shuts them.
  const KIND_NAMES = { signout: 'Signed out of Claude', idle: 'Silent 20 min', limit: 'Ran over 4 h', timeout: 'Timed out', exit: 'Claude Code exited', disk: 'Disk full', no_reply: 'No readable reply', no_start: "Didn't start", restart: 'botdot restarted', claude_limit: 'Claude usage limit', rate_limit: 'Rate limited', too_long: 'Prompt too long', auth: 'Claude key or credit', api_error: 'Claude API error', max_turns: 'Too many turns', error: 'Other error' };
  const SOURCE_NAMES = { owner: 'Chat', job: 'Job', group: 'Group', bot: 'Teammate', chief: 'Chief', aside: 'Aside', replies: 'botdot', review: 'botdot', hello: 'botdot', reminder: 'Reminder' };
  const OUTCOME_NAMES = { done: 'Done', failed: 'Failed', stopped: 'Stopped', needs_you: 'Needs you', passed: 'Passed' };
  const yesNo = (v) => (v === true ? 'Yes' : v === false ? 'No' : '–');
  const took = (ms) => (ms === null ? '–' : ms < 60e3 ? Math.max(1, Math.round(ms / 1e3)) + ' s' : ms < 3600e3 ? Math.round(ms / 60e3) + ' min' : (Math.round(ms / 360e3) / 10) + ' h');
  let openAccount = null;
  async function pickAccount(name) {
    openAccount = openAccount === name ? null : name;
    for (const r of document.querySelectorAll('#usage-table tbody tr')) r.setAttribute('aria-expanded', String(r.dataset.account === openAccount));
    if (!openAccount) { document.getElementById('usage-account').hidden = true; return; }
    try { await showAccountUsage(openAccount); document.getElementById('usage-account').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { said(e.message); }
  }
  function dayBars(days) {
    const top = Math.max(1, ...days.map((d) => Object.values(d.runs).reduce((n, x) => n + x, 0)));
    const bars = div('days');
    for (const d of days) {
      const col = el('span');
      const runs = Object.values(d.runs).reduce((n, x) => n + x, 0);
      col.title = date(d.day + 'T12:00:00Z') + ' · ' + (d.counted ? runs + ' runs' + (d.runs.failed ? ', ' + d.runs.failed + ' failed' : '') : '–');
      if (!d.counted) col.className = 'gap';
      const other = runs - (d.runs.done || 0) - (d.runs.failed || 0);
      for (const [cls, n] of [['done', d.runs.done || 0], ['failed', d.runs.failed || 0], ['other', other]]) {
        if (!n) continue;
        const bar = el('i');
        bar.className = cls;
        bar.style.height = (n / top * 100) + '%';
        col.append(bar);
      }
      bars.append(col);
    }
    return bars;
  }
  // Each failed run of the 30 days, the newest first: when, why, which bot, from where, how long, the tools that failed.
  // A run with its error's line (ADR 109) opens it under its row.
  function failedRuns(a) {
    const table = el('table');
    table.className = 'failed-runs';
    const head = el('tr');
    for (const h of ['Failed run', 'Why', 'Bot', 'From', 'Took', 'Failed tools']) head.append(el('th', h));
    table.append(el('thead'), el('tbody'));
    table.tHead.append(head);
    for (const f of a.failures) {
      const row = el('tr');
      const from = (SOURCE_NAMES[f.source] || '–') + (f.run === 'script' ? ' · script' : '');
      for (const v of [day(f.at), KIND_NAMES[f.kind] || f.kind, f.bot ? 'Bot ' + f.bot : '–', from, took(f.durationMs), f.tools.length ? f.tools.join(', ') : f.toolErrors ? f.toolErrors + ' calls' : '–']) row.append(el('td', v));
      table.tBodies[0].append(row);
      if (f.detail) {
        const line = el('tr');
        const cell = el('td');
        cell.colSpan = 6;
        cell.className = 'detail';
        cell.append(el('div', f.detail));
        line.append(cell);
        line.hidden = true;
        row.className = 'has-detail';
        row.tabIndex = 0;
        row.setAttribute('aria-expanded', 'false');
        const toggle = () => { line.hidden = !line.hidden; row.setAttribute('aria-expanded', String(!line.hidden)); };
        row.addEventListener('click', toggle);
        row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } });
        table.tBodies[0].append(line);
      }
    }
    if (a.unlisted) {
      const row = el('tr');
      const cell = el('td', '+ ' + a.unlisted + ' before ' + date(a.failures.length ? a.failures[a.failures.length - 1].at : a.day + 'T12:00:00Z'));
      cell.colSpan = 6;
      cell.className = 'none';
      row.append(cell);
      table.tBodies[0].append(row);
    }
    return div('panel scroll', table);
  }
  async function showAccountUsage(name) {
    const a = await call('GET', '/admin/usage/' + encodeURIComponent(name));
    if (openAccount !== name) return;
    const box = document.getElementById('usage-account');
    const close = button('Close', () => pickAccount(name));
    const counted = a.days.some((d) => d.counted);
    const chart = div('tile panel', span('k', 'Runs · 30 d'));
    if (counted) {
      const x = div('days-x', span('', date(a.days[0].day + 'T12:00:00Z')), span('', date(a.days[a.days.length - 1].day + 'T12:00:00Z')));
      chart.append(div('', dayBars(a.days), x));
    } else chart.append(span('v', '–'));
    const list = (title, pairs) => { const ul = el('ul'); ul.className = 'counts'; countRows(ul, pairs); return div('panel tile', span('k', title), ul); };
    const features = el('ul');
    features.className = 'counts';
    features.replaceChildren(...(a.features.length ? a.features.map((k) => el('li', FEATURE_NAMES[k] || k)) : [span('none', '–')]));
    box.replaceChildren(
      div('head', el('h3', a.name), close),
      div('tiles',
        usageTile('Active days', counted ? String(a.activeDays) : '–', counted ? 'of 30' : ''),
        usageTile('Runs', counted ? String(a.runs) : '–'),
        usageTile('Failed', counted ? String(a.failed) : '–'),
        usageTile('Corrected', pct(a.corrected, a.counted)),
        usageTile('Cards', of(a.cards.answered, a.cards.shown)),
        usageTile('Answer time', took(a.cards.medianAnswerMs)),
        usageTile('Bots', a.bots === null ? '–' : String(a.bots)),
        usageTile('Web · Android', a.web + a.android ? pct(a.web, a.web + a.android) + ' · ' + pct(a.android, a.web + a.android) : '–'),
        usageTile('Activated', a.activation.bot === null || a.activation.run === null ? '–' : yesNo(a.activation.bot && a.activation.run)),
        usageTile('Week 1', yesNo(a.retention.week1)),
        usageTile('Week 4', yesNo(a.retention.week4)),
        usageTile('Version', a.version || '–')),
      chart,
      div('tiles lists',
        list('Outcomes · 30 d', Object.entries(a.runsBy).sort((p, q) => q[1] - p[1]).map(([k, n]) => [OUTCOME_NAMES[k] || k, n])),
        list('Failures · 30 d', Object.entries(a.errors).sort((p, q) => q[1] - p[1]).map(([k, n]) => [KIND_NAMES[k] || k, n])),
        div('panel tile', span('k', 'Features'), features)));
    if (a.failures.length || a.unlisted) box.append(failedRuns(a));
    box.hidden = false;
  }

  async function showFeedback() {
    const { reports } = await call('GET', '/admin/feedback');
    document.getElementById('feedback-count').textContent = reports.filter((f) => !f.doneAt).length || '';
    const list = document.getElementById('feedback-list');
    if (!reports.length) { const none = el('li', 'No feedback yet.'); none.className = 'none'; return list.replaceChildren(none); }
    list.replaceChildren(...reports.map((f) => {
      const row = el('li');
      if (f.doneAt) row.className = 'done';
      const text = div('what', el('p', f.text));
      text.firstChild.className = 'said';
      if (f.screenshots?.length) {
        const shots = div('shots');
        for (const s of f.screenshots) {
          const href = '/admin/feedback/' + f.id + '/screenshot/' + s.id;
          const a = el('a');
          a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.title = 'Screenshot ' + (s.id + 1) + ', full size';
          const img = el('img');
          img.src = href; img.alt = 'Screenshot ' + (s.id + 1); img.loading = 'lazy';
          a.append(img);
          shots.append(a);
        }
        text.append(shots);
      }
      if (f.screenshotsDeleted) text.append(el('span', "Its screenshots were deleted to keep the machine's disk free."));
      text.append(el('span', [f.account, day(f.created), 'from the ' + (APPS[f.app] || f.app), f.version ? 'version ' + f.version : null, f.doneAt ? 'done on ' + day(f.doneAt) : null].filter(Boolean).join(' · ')));
      row.append(span('pill ' + (f.doneAt ? 'off' : f.kind === 'bug' ? 'err' : 'ok'), KINDS[f.kind] || f.kind), text);
      if (!f.doneAt) row.append(button('Mark done', async () => { await call('POST', '/admin/feedback/' + f.id + '/done'); await showFeedback(); }));
      row.append(button('Delete', async () => {
        if (!(await askFirst('Delete this report for good?', 'Delete'))) return;
        await call('POST', '/admin/feedback/' + f.id + '/delete');
        await showFeedback();
      }, 'sm danger'));
      return row;
    }));
  }
  // ---------- the audit log (#911, ADR 141) ----------
  // Newest first, 50 at a time, by account and by action; Older asks for the next 50 before the last one shown.
  const AUDIT_NAMES = { 'account-made': 'Account made', 'passkey-added': 'Passkey added', 'slowed-down': 'Slowed down', 'sign-up-refused': 'Sign-up refused',
    'sign-up-limited': 'Daily limit reached', blocked: 'Address refused',
    'link-made': 'Sign-up link made', 'link-revoked': 'Sign-up link revoked', 'sign-in-link': 'Sign-in link made', 'link-refused': 'Link refused', 'max-accounts': 'Maximum set',
    'sign-up-limit': 'Daily limit set', 'block-added': 'Address blocked', 'block-removed': 'Block removed',
    suspend: 'Suspended', resume: 'Resumed', 'sign-out': 'Signed out everywhere', delete: 'Deleted', share: 'Share set', 'default-share': 'Default share set', computer: 'Computer moved', 'boat-size': 'Size set',
    update: 'Update asked', 'update-days': 'Update deadline set', 'update-now': 'Update now', 'update-switch': 'Account switched to the new version',
    rooms: 'Shared rooms', 'feedback-developers': 'Feedback to the developers', 'decision-model': 'Decision model set', replays: 'Replays set', 'boat-key-set': 'boat.dev key set', 'boat-key-removed': 'boat.dev key removed', 'composio-key-set': 'Composio key set', 'composio-key-removed': 'Composio key removed', 'terms-agreed': 'Terms agreed', 'offsite-forgotten': 'Off-site copies removed', 'offsite-connected': 'Storage Box connected', 'offsite-now': 'Off-site backup started', 'offsite-keep': 'Off-site backups kept', import: 'Account moved here', 'console-refused': 'Refused for the console' };
  const auditAccount = document.getElementById('audit-account');
  const auditAction = document.getElementById('audit-action');
  const auditList = document.getElementById('audit-list');
  const auditMore = document.getElementById('audit-more');
  let auditLast = null, auditRequest = 0;
  // A select's options after its first ("All …"), keeping what is picked.
  function options(select, values, name) {
    const picked = select.value;
    const all = select.querySelector('option') || el('option', '');
    select.replaceChildren(all, ...values.map((v) => { const o = el('option', name(v)); o.value = v; return o; }));
    select.value = values.includes(picked) ? picked : '';
  }
  function auditRow(e) {
    const row = el('li');
    const line = el('p', [AUDIT_NAMES[e.action] || e.action, e.account].filter(Boolean).join(' · '));
    line.className = 'said';
    const what = div('what', line);
    what.append(el('span', [e.detail, e.actor === 'front-door' ? 'botdot' : e.actor, day(e.at)].filter(Boolean).join(' · ')));
    row.append(what);
    return row;
  }
  async function showAudit(older, account = auditAccount.value) {
    const request = ++auditRequest;
    const q = new URLSearchParams();
    if (account) q.set('account', account);
    if (auditAction.value) q.set('action', auditAction.value);
    if (older && auditLast) q.set('before', auditLast);
    const r = await call('GET', '/admin/audit' + (String(q) ? '?' + q : ''));
    if (request !== auditRequest) return;
    const names = r.accounts || [];
    if (account && !names.includes(account)) names.push(account);
    options(auditAccount, names, (v) => v);
    auditAccount.value = account;
    options(auditAction, r.actions || [], (v) => AUDIT_NAMES[v] || v);
    const entries = r.entries || [];
    const rows = entries.map(auditRow);
    if (older) auditList.append(...rows);
    else if (rows.length) auditList.replaceChildren(...rows);
    else { const none = el('li', 'Nothing here yet.'); none.className = 'none'; auditList.replaceChildren(none); }
    if (entries.length) auditLast = entries[entries.length - 1].at;
    else if (!older) auditLast = null;
    auditMore.hidden = !r.more;
  }
  for (const s of [auditAccount, auditAction]) s.addEventListener('change', () => showAudit(false).catch((e) => said(e.message)));
  auditMore.addEventListener('click', async () => {
    auditMore.disabled = true; said('');
    try { await showAudit(true); } catch (e) { said(e.message); } finally { auditMore.disabled = false; }
  });
  // Shared rooms (ADR 060): the machine's switch, off until the admin turns it on.
  const roomsSwitch = document.getElementById('rooms-switch');
  function showRooms(r) {
    document.getElementById('rooms-state').textContent = r.on ? "Shared rooms are on: the owners of this machine's accounts can make rooms and invite each other." : 'Shared rooms are off. Turn them on so people on different accounts can chat with each other and their bots.';
    roomsSwitch.textContent = r.on ? 'Turn off' : 'Turn on';
    roomsSwitch.dataset.on = r.on ? '1' : '';
    roomsSwitch.disabled = false;
  }
  roomsSwitch.addEventListener('click', async () => {
    const on = !roomsSwitch.dataset.on;
    if (!on && !(await askFirst('Turn shared rooms off? Nobody reaches a room and no bot answers in one until they are on again. What the rooms hold is kept.', 'Turn off'))) return;
    roomsSwitch.disabled = true; said('');
    try { showRooms(await call('POST', '/admin/rooms', { on })); } catch (e) { said(e.message); roomsSwitch.disabled = false; }
  });
  call('GET', '/admin/rooms').then(showRooms, (e) => said(e.message));
  // Feedback to the developers (ADR 259, #1566): the machine's switch, with the relay's address shown. Reports already on
  // this page stay when it is turned on.
  const developersSwitch = document.getElementById('feedback-developers-switch');
  function showDevelopers(r) {
    document.getElementById('feedback-developers-state').textContent = r.on ? "Feedback goes to botdot's developers." : 'Reports stay on this machine.';
    document.getElementById('feedback-developers-action').hidden = !!r.on;
    document.getElementById('feedback-developers-relay').textContent = 'Relay: ' + r.relay;
    document.getElementById('feedback-developers-revoked').hidden = r.revoked !== true;
    developersSwitch.textContent = r.on ? 'Turn off' : 'Turn on';
    developersSwitch.dataset.on = r.on ? '1' : '';
    developersSwitch.disabled = false;
  }
  developersSwitch.addEventListener('click', async () => {
    const on = !developersSwitch.dataset.on;
    developersSwitch.disabled = true; said('');
    try { showDevelopers(await call('POST', '/admin/feedback-to-developers', { on })); } catch (e) { said(e.message); developersSwitch.disabled = false; }
  });
  call('GET', '/admin/feedback-to-developers').then(showDevelopers, (e) => said(e.message));
  // Keep the saved status separate from the key being edited. Never fill a key back in.
  function serviceForm(form, path, show, { read, removeQuestion, onSaved } = {}) {
    const submit = form.querySelector('button[type=submit]');
    const feedback = feedbackFor(form);
    const connection = form.closest('section').querySelector('.connection');
    const discard = el('button', 'Discard');
    discard.className = 'btn';
    discard.type = 'reset';
    discard.hidden = true;
    submit.before(discard);
    let saved = null;
    async function update(method, body) {
      const loading = method === 'GET';
      for (const control of form.elements) control.disabled = true;
      feedback(loading ? 'Loading…' : 'Saving…');
      try {
        const result = await call(method, path, body);
        if (typeof result.keySet !== 'boolean') throw new Error('Could not read the saved setting.');
        const description = show(result);
        saved = result;
        discard.hidden = true;
        connection.textContent = description || (result.keySet ? 'Connected' : 'Not configured');
        feedback(loading ? '' : 'Saved');
        if (!loading && onSaved) onSaved();
      } catch (e) {
        feedback('', e.message);
      } finally {
        // A failed read leaves the saved settings unknown. Retry before allowing edits.
        if (!saved) connection.textContent = 'Unavailable';
        for (const control of form.elements) control.disabled = !saved;
        submit.textContent = saved ? 'Save' : 'Try again';
        submit.disabled = false;
      }
    }
    form.addEventListener('input', () => {
      feedback();
      const values = read ? read() : {};
      discard.hidden = !form.elements.key.value && Object.keys(values).every(k => values[k] === saved?.[k]);
    });
    form.addEventListener('reset', ev => {
      ev.preventDefault();
      if (saved) show(saved);
      feedback();
      discard.hidden = true;
    });
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      if (!saved) return update('GET');
      update('POST', read ? read() : { key: form.elements.key.value.trim() });
    });
    if (removeQuestion) form.querySelector('button[type=button]').addEventListener('click', async () => {
      if (await askFirst(removeQuestion, 'Remove')) update('POST', { key: null });
    });
    update('GET');
  }
  // The account's background model (ADR 357) or Jev with an OpenRouter key.
  const routerForm = document.getElementById('router-form');
  const routerKey = document.getElementById('router-key');
  let keySet = false;
  function keyField() {
    const jev = routerForm.elements.router.value === 'jev';
    routerKey.hidden = !jev;
    document.getElementById('router-forget').hidden = jev || !keySet;
    document.getElementById('router-get').hidden = !jev;
    document.getElementById('router-sharing').hidden = !jev;
    routerForm.elements.key.required = jev && !keySet;
    routerForm.elements.key.placeholder = keySet ? '••••••••' : 'sk-or-…';
  }
  function showRouter(r) {
    keySet = !!r.keySet;
    routerForm.elements.router.value = r.router;
    routerForm.elements.key.value = '';
    routerForm.elements.wakeGate.checked = !!r.wakeGate;
    keyField();
    return r.router === 'haiku' ? 'Account model' : 'Jev connected';
  }
  routerForm.elements.router.addEventListener('change', keyField);
  serviceForm(routerForm, '/admin/group-router', showRouter, {
    read() {
      const body = { router: routerForm.elements.router.value, wakeGate: routerForm.elements.wakeGate.checked };
      if (body.router === 'jev' && routerForm.elements.key.value.trim()) body.key = routerForm.elements.key.value.trim();
      return body;
    },
  });
  // Replays an hour (ADR 101, #616): how fast the Chief tries a change on a bot's past tasks, 0 for none.
  const replaySettings = trackEdits(document.getElementById('replays-form'), async form => {
    replaySettings.receive(await call('POST', '/admin/replays', { replaysPerHour: Number(form.elements.replaysPerHour.value) }));
  });
  call('GET', '/admin/replays').then(replaySettings.receive, (e) => said(e.message));
  // The boat.dev key (#529): bots set to work on boat.dev use it. Never shown again once saved.
  const boatForm = document.getElementById('boat-form');
  const boatRemove = document.getElementById('boat-remove');
  function showBoat(r) {
    boatForm.elements.key.value = '';
    boatForm.elements.key.placeholder = r.keySet ? '••••••••' : 'boat_…';
    boatRemove.hidden = !r.keySet;
    if (!r.unsaved) return;
    const unsaved = document.getElementById('boat-unsaved');
    unsaved.hidden = !r.unsaved.length;
    unsaved.textContent = r.unsaved.map((m) => m.name + " can't be saved" + (m.since ? ' since ' + new Date(m.since).toLocaleString() : '') + ': boat.dev will stop it and may lose what came after.').join(' ');
  }
  serviceForm(boatForm, '/admin/boat', showBoat, {
    removeQuestion: "Remove the boat.dev key? Bots set to boat.dev then work on their account's computer.",
    onSaved: () => showAccounts().catch(e => said(e.message)),
  });
  // The machine's Composio key (ADR 206): every account without a key of its own connects apps with it.
  const composioForm = document.getElementById('composio-form');
  const composioRemove = document.getElementById('composio-remove');
  function showComposio(r) {
    composioForm.elements.key.value = '';
    composioForm.elements.key.placeholder = r.keySet ? '••••••••' : 'ak_…';
    composioRemove.hidden = !r.keySet;
  }
  serviceForm(composioForm, '/admin/composio', showComposio, {
    removeQuestion: 'Remove the Composio key? Accounts that use it lose their apps until they add a key of their own.',
  });
  // One setting at a time, with the same links as the web app's setup shortcuts.
  const groups = [...document.querySelectorAll('main > .group')];
  const settings = document.getElementById('settings');
  const menu = document.getElementById('sections');
  const nav = document.getElementById('admin-nav');
  menu.hidden = false;
  const closeMenu = () => menu.setAttribute('aria-expanded', 'false');
  menu.addEventListener('click', () => menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true')));
  nav.addEventListener('click', ev => {
    if (ev.target.closest('a') && menu.getAttribute('aria-expanded') === 'true') {
      closeMenu();
      menu.focus();
    }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') { closeMenu(); menu.focus(); }
  });
  function showGroup() {
    const [wanted, query] = location.hash.slice(1).split('?');
    if (wanted === 'audit') {
      const account = new URLSearchParams(query).get('account') || '';
      if (account) auditAction.value = '';
      auditList.replaceChildren();
      auditMore.hidden = true;
      showAudit(false, account || auditAccount.value).catch(e => said(e.message));
    }
    const target = document.getElementById(wanted);
    const group = target?.closest('.group') || groups[0];
    const section = target?.tagName === 'SECTION' ? target : group.querySelector('section');
    for (const g of groups) g.hidden = g !== group;
    for (const item of settings.querySelectorAll('section')) item.hidden = item !== section;
    for (const link of nav.querySelectorAll('a')) {
      if (link.getAttribute('href') === '#' + section.id) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    closeMenu();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', showGroup);
  showGroup();
  showMachine().catch((e) => said(e.message));
  showFeedback().catch((e) => said(e.message));
  showAccounts().catch((e) => said(e.message));
  showUsage().catch((e) => said(e.message));
  showLinks().catch((e) => said(e.message));
  const refreshCapacity = () => limitsSettings.refresh(call('GET', '/admin/capacity'), showCapacity);
  const refreshBlocks = () => limitsSettings.refresh(call('GET', '/admin/blocks'), showBlocks);
  refreshCapacity().catch(e => said(e.message));
  refreshBlocks().catch(e => said(e.message));
  call('GET', '/admin/update').then(showUpdate, (e) => said(e.message));
  call('GET', '/admin/offsite').then(showOffsite, e => { backupStatus.textContent = 'Unavailable'; said(e.message); });
  // Load is measured every minute: the page shows the newest.
  setInterval(() => {
    showMachine().catch(() => {});
    refreshCapacity().catch(() => {});
    // A block with an end leaves the list by itself.
    if (!blockForm.contains(document.activeElement)) refreshBlocks().catch(() => {});
    // Not while a box is open under a row or the table has the focus: what is typed or picked there stays.
    const table = document.getElementById('account-table');
    if (!document.querySelector('.confirm') && !table.contains(document.activeElement)) showAccounts().catch(() => {});
  }, 60_000);
})();
`;

module.exports = { signIn, signUp, newPasskey, notYet, deleted, deleting, ended, full, refused, making, starting, updating, notRunning, paused, admin, SCRIPT, ADMIN_SCRIPT };
