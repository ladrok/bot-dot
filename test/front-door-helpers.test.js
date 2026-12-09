const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startFrontDoor } = require('./front-door-helpers');

test('a front door test retries a port already serving another front door', async (t) => {
  const env = { FRONT_DOOR_ORIGIN: 'http://localhost', FRONT_DOOR_ONE_ACCOUNT: 'solo' };
  const other = await startFrontDoor({ env });
  t.after(() => other.stop());

  const key = 'k'.repeat(40);
  const door = await startFrontDoor({
    env: { ...env, FRONT_DOOR_SETUP_KEY: key },
    firstPort: other.port,
  });
  t.after(() => door.stop());

  const options = await door.browser().post(`/sign-up/${key}/options`, { name: 'solo' });
  assert.equal(options.status, 200, options.text);
  assert.notEqual(door.port, other.port);
});
