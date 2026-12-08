// A bot's screen on a computer: its number, display and ports (#105). Shared by the account's computer on this machine
// (lib/computers.js) and the owner's own PC (lib/own-pc-computer.js, #2124), so a screen is the same on both and
// deploy/desktop/botdot-screen.conf, the browser's launcher and the scripts that end a screen read one rule.
// A bot's screen: its seat's number n (1..MAX_SCREENS, lib/computer-screens.js) is X display :(10 + n), so that no
// screen meets the one shared screen (display :1, its ports 5901, 6001, 6080, 8000 and 47111) a computer made by #104
// may still run until it stops. Each port is its base plus the display's number; the Camoufox launcher derives its
// own (deploy/desktop/camoufox-browser, OPEN_PORT_BASE), and the bot works in /workspace/<bot> by default.
const MAX_SCREENS = 89;
const BOT_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const SCREEN_CONF = '/etc/supervisor/botdot-screen.conf';
function screenPorts(seat) {
  const { bot, screen, name } = seat || {};
  if (typeof bot !== 'string' || !BOT_ID.test(bot) || !Number.isInteger(screen) || screen < 1 || screen > MAX_SCREENS) throw new Error('No such screen');
  const n = 10 + screen;
  return {
    bot, n, display: `:${n}`,
    vnc: 5900 + n, novnc: 6100 + n, api: 8100 + n, browser: 47200 + n, proxy: 47300 + n,
    socket: `/run/botdot-browser/bridge-${n}.sock`,
    workdir: `/workspace/${bot}`,
    ...(typeof name === 'string' && name ? { name } : {}),
  };
}

module.exports = { screenPorts, MAX_SCREENS, BOT_ID, SCREEN_CONF };
