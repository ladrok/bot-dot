// An equality check only. Never hand a browser session credential to the account (ADR 364).
const { createHash } = require('crypto');
const HEADER = 'x-botdot-push-session';
const fingerprint = session => createHash('sha256').update('botdot-push:' + session).digest('hex');
module.exports = { HEADER, fingerprint };
