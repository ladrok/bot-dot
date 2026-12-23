// A chat whose file can't be written or read, for any user, root too: a directory is put where the file was, after the server
// started. breakChat answers mend(), which puts the file back as it was. The server stands still for each change (SIGSTOP), because it
// tries the chat again every second in the tests, and between the directory and the file there is nothing: a save that came
// in then was written over with the old file and never made again, and a reminder found its chat deleted (#2597).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const chatPath = (srv, id) => path.join(srv.data, 'chief', `${id}.json`);

// Returns once the process is really stopped, which takes a moment after the signal.
function standStill(pid) {
  process.kill(pid, 'SIGSTOP');
  const until = Date.now() + 10_000;
  for (;;) {
    const state = execFileSync('ps', ['-o', 'state=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    if (state.startsWith('T')) return;
    if (Date.now() > until) throw new Error(`the server did not stand still: its state is "${state}"`);
  }
}

function breakChat(srv, id) {
  const file = chatPath(srv, id);
  let exited = false; // a restart mends it between the two servers
  srv.exited.then(() => { exited = true; });
  const whileStill = (change) => {
    try {
      if (!exited) standStill(srv.pid);
      change();
    } finally { if (!exited) process.kill(srv.pid, 'SIGCONT'); }
  };
  let kept;
  whileStill(() => {
    kept = fs.readFileSync(file);
    fs.rmSync(file);
    fs.mkdirSync(file);
  });
  return () => whileStill(() => {
    fs.rmSync(file, { recursive: true });
    fs.writeFileSync(file, kept);
  });
}

module.exports = { chatPath, breakChat };
