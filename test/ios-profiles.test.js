// The iOS release's App Store profiles (#1365, scripts/ios-profiles.js): the targets read from the XcodeGen spec, the
// API's token, and which profiles are kept, made and deleted, against a stand-in App Store Connect.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { targets, token, client, ensure, PREFIX } = require('../scripts/ios-profiles');

const SPEC = fs.readFileSync(path.join(__dirname, '..', 'ios', 'project.yml'), 'utf8');

test('the app and every extension of project.yml are signed, the tests are not', () => {
  assert.deepEqual(targets(SPEC), [
    { target: 'BotDot', bundleId: 'app.botdot' },
    { target: 'BotDotNotify', bundleId: 'app.botdot.notify' },
    { target: 'BotDotShare', bundleId: 'app.botdot.share' },
    { target: 'BotDotWidget', bundleId: 'app.botdot.widget' },
  ]);
  // An extension added later is an app extension of its own bundle id: it gets its profile without a change here.
  const watch = SPEC.replace(/^schemes:/m, [
    '  BotDotWatch:',
    '    type: app-extension',
    '    platform: iOS',
    '    settings:',
    '      base:',
    '        PRODUCT_BUNDLE_IDENTIFIER: app.botdot.watch',
    'schemes:',
  ].join('\n'));
  assert.deepEqual(targets(watch).at(-1), { target: 'BotDotWatch', bundleId: 'app.botdot.watch' });
  assert.throws(() => targets(watch.replace('PRODUCT_BUNDLE_IDENTIFIER: app.botdot.watch', 'PRODUCT_NAME: W')), /BotDotWatch names no PRODUCT_BUNDLE_IDENTIFIER/);
  assert.throws(() => targets('targets:\n  T:\n    type: framework\n'), /no application target/);
});

test("the API's token is ES256 over the key id and issuer, for 15 minutes", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const now = Date.UTC(2026, 11, 17);
  const [h, p, s] = token({ keyId: 'KEY1', issuerId: 'iss', key: privateKey }, now).split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'ES256', kid: 'KEY1', typ: 'JWT' });
  assert.deepEqual(JSON.parse(Buffer.from(p, 'base64url')), { iss: 'iss', iat: now / 1000, exp: now / 1000 + 900, aud: 'appstoreconnect-v1' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
});

// A stand-in App Store Connect: the team's certificates, bundle ids and App Store profiles, and the calls made.
function apple({ profiles }) {
  const der = Buffer.from('the distribution certificate');
  const sha1 = crypto.createHash('sha1').update(der).digest('hex').toUpperCase();
  const state = {
    certificates: [
      { id: 'C-dev', attributes: { certificateContent: Buffer.from('another').toString('base64') } },
      { id: 'C-dist', attributes: { certificateContent: der.toString('base64') } },
    ],
    bundleIds: [['B1', 'app.botdot'], ['B2', 'app.botdot.notify'], ['B3', 'app.botdot.share'], ['B4', 'app.botdot.widget']].map(([id, identifier]) => ({ id, attributes: { identifier } })),
    profiles,
  };
  const calls = [];
  let made = 0;
  const fetchImpl = async (url, { method, headers, body }) => {
    assert.match(headers.authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    const u = new URL(url);
    calls.push(`${method} ${u.pathname}`);
    const json = (status, value) => ({ ok: status < 300, status, text: async () => (value === undefined ? '' : JSON.stringify(value)) });
    if (method === 'GET' && u.pathname === '/v1/certificates') {
      // Two pages: the client follows links.next.
      return u.searchParams.get('cursor')
        ? json(200, { data: state.certificates.slice(1) })
        : json(200, { data: state.certificates.slice(0, 1), links: { next: `${u.origin}${u.pathname}?cursor=2` } });
    }
    if (method === 'GET' && u.pathname === '/v1/bundleIds') return json(200, { data: state.bundleIds });
    if (method === 'GET' && u.pathname === '/v1/profiles') {
      assert.equal(u.searchParams.get('filter[profileType]'), 'IOS_APP_STORE');
      return json(200, { data: state.profiles });
    }
    if (method === 'DELETE') { state.profiles = state.profiles.filter((p) => `/v1/profiles/${p.id}` !== u.pathname); return json(204); }
    if (method === 'POST' && u.pathname === '/v1/profiles') {
      const { data } = JSON.parse(body);
      if (data.attributes.name.includes('notify') && profiles.some((p) => p.id === 'fail')) return json(409, { errors: [{ title: 'Conflict', detail: 'no' }] });
      const p = { id: `new${++made}`, attributes: { ...data.attributes, uuid: `uuid-new${made}`, profileState: 'ACTIVE', expirationDate: '2027-12-17T00:00:00Z', profileContent: 'AA==' },
        relationships: { bundleId: data.relationships.bundleId, certificates: data.relationships.certificates } };
      state.profiles.push(p);
      return json(201, { data: p });
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { api: client({ keyId: 'K', issuerId: 'I', key: privateKey }, fetchImpl), calls, sha1, state };
}

const profile = (id, bundle, { name = PREFIX + bundle, state = 'ACTIVE', until = '2027-06-01T00:00:00Z', cert = 'C-dist' } = {}) => ({
  id, attributes: { name, uuid: `uuid-${id}`, profileState: state, expirationDate: until, profileContent: 'AA==' },
  relationships: { bundleId: { data: { type: 'bundleIds', id: bundle === 'app.botdot' ? 'B1' : bundle === 'app.botdot.notify' ? 'B2' : bundle === 'app.botdot.widget' ? 'B4' : 'B3' } }, certificates: { data: [{ type: 'certificates', id: cert }] } },
});

test('a usable botdot profile is kept, a stale one deleted and a missing one made, with the distribution certificate', async () => {
  const now = Date.UTC(2026, 11, 17);
  const { api, calls, sha1, state } = apple({ profiles: [
    profile('ok', 'app.botdot'), // kept
    profile('older', 'app.botdot', { until: '2027-01-01T00:00:00Z' }), // a second usable one: the later one is kept
    profile('xcode', 'app.botdot', { name: 'iOS Team Store Provisioning Profile: app.botdot', state: 'INVALID' }), // not ours: left
    profile('invalid', 'app.botdot.notify', { state: 'INVALID' }),
    profile('soon', 'app.botdot.share', { until: '2026-12-20T00:00:00Z' }), // three days left
    profile('othercert', 'app.botdot.share', { cert: 'C-dev' }),
  ] });
  const out = await ensure(api, targets(SPEC), sha1, now);
  assert.deepEqual(out.map(({ target, bundleId, uuid }) => [target, bundleId, uuid]), [
    ['BotDot', 'app.botdot', 'uuid-ok'],
    ['BotDotNotify', 'app.botdot.notify', 'uuid-new1'],
    ['BotDotShare', 'app.botdot.share', 'uuid-new2'],
    ['BotDotWidget', 'app.botdot.widget', 'uuid-new3'],
  ]);
  assert.deepEqual(calls.filter((c) => !c.startsWith('GET')), [
    'DELETE /v1/profiles/older', 'DELETE /v1/profiles/invalid', 'POST /v1/profiles',
    'DELETE /v1/profiles/soon', 'DELETE /v1/profiles/othercert', 'POST /v1/profiles',
    'POST /v1/profiles',
  ]);
  const made = state.profiles.find((p) => p.id === 'new1');
  assert.equal(made.attributes.name, `${PREFIX}app.botdot.notify`);
  assert.equal(made.attributes.profileType, 'IOS_APP_STORE');
  assert.deepEqual(made.relationships.certificates.data, [{ type: 'certificates', id: 'C-dist' }]);
  assert.deepEqual(state.profiles.map((p) => p.id).sort(), ['new1', 'new2', 'new3', 'ok', 'xcode']);

  // Run again: everything is reused, nothing made or deleted.
  calls.length = 0;
  const again = await ensure(api, targets(SPEC), sha1, now);
  assert.deepEqual(again.map((p) => p.uuid), ['uuid-ok', 'uuid-new1', 'uuid-new2', 'uuid-new3']);
  assert.deepEqual(calls.filter((c) => !c.startsWith('GET')), []);
});

test("it stops on a certificate or bundle id the team lacks, and on Apple's error", async () => {
  const { api, sha1 } = apple({ profiles: [] });
  await assert.rejects(ensure(api, targets(SPEC), 'F'.repeat(40)), /no certificate with the SHA-1/);
  await assert.rejects(ensure(api, [{ target: 'BotDotWatch', bundleId: 'app.botdot.watch' }], sha1), /app\.botdot\.watch \(BotDotWatch\) is not registered/);
  const failing = apple({ profiles: [profile('fail', 'app.botdot', { name: 'other' })] });
  await assert.rejects(ensure(failing.api, targets(SPEC), failing.sha1), /App Store Connect POST \/profiles: 409 Conflict: no/);
});

test('a call that reaches no one is tried three times; an answer from Apple is not tried again', async () => {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const auth = { keyId: 'K', issuerId: 'I', key: privateKey };
  let calls = 0;
  const flaky = async () => {
    if (++calls < 3) throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'x' }] }) };
  };
  assert.deepEqual(await client(auth, flaky, 1).list('/bundleIds'), { data: [{ id: 'x' }] });
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(client(auth, async () => { calls++; throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }); }, 1).list('/bundleIds'),
    /App Store Connect GET \/bundleIds: fetch failed \(ENOTFOUND\)/);
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(client(auth, async () => { calls++; return { ok: false, status: 500, text: async () => 'down' }; }, 1).post('/profiles', {}), /500 down/);
  assert.equal(calls, 1);
});
