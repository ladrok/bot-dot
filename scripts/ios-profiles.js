#!/usr/bin/env node
// The App Store provisioning profiles of the iOS app's release archive (#1365, scripts/ios-archive.sh), from the App
// Store Connect API with the team's API key, so the archive is signed by hand with the Apple Distribution certificate:
// automatic signing wants development profiles, which need a registered device, and the team has none (TestFlight is
// the way to phones).
//
//   node scripts/ios-profiles.js targets ios/project-release.yml
//     each app and extension target of the XcodeGen spec and its bundle id, one "<target> <bundle id>" a line
//   ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=AuthKey.p8 node scripts/ios-profiles.js profiles ios/project-release.yml <certificate SHA-1> <dir>
//     for each of those bundle ids an IOS_APP_STORE profile with that distribution certificate, found or made, written
//     to <dir>/<uuid>.mobileprovision; one "<target> <bundle id> <uuid>" a line. A botdot profile of the bundle id that
//     is not the one used (expired, invalid, or of another certificate) is deleted, so they don't pile up.
//
// Nothing installed: Node's own crypto signs the API's token (ES256), and its fetch calls the API.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const API = 'https://api.appstoreconnect.apple.com/v1';
// The profiles this script owns are named so: one per bundle id. Others of the team are left alone.
const PREFIX = 'botdot App Store ';
// A profile that expires sooner than this is made again rather than used.
const MIN_LIFE_MS = 7 * 24 * 3600 * 1000;

// The app and extension targets of an XcodeGen spec and their PRODUCT_BUNDLE_IDENTIFIER, read line by line: a target
// is a key two spaces in under `targets:`, its `type:` four in. A widget target added later is an app-extension too.
function targets(spec) {
  const out = [];
  let inTargets = false;
  let current = null;
  for (const line of spec.split('\n')) {
    if (/^\S/.test(line)) { inTargets = /^targets:\s*$/.test(line); current = null; continue; }
    if (!inTargets) continue;
    const name = line.match(/^ {2}(\w+):\s*$/); // a build setting's name carries it (BOTDOT_PROFILE_<target>)
    if (name) { current = { target: name[1], type: '', bundleId: '' }; out.push(current); continue; }
    if (!current) continue;
    const type = line.match(/^ {4}type:\s*(\S+)\s*$/);
    if (type) current.type = type[1];
    const id = line.match(/^\s+PRODUCT_BUNDLE_IDENTIFIER:\s*(\S+)\s*$/);
    if (id) current.bundleId = id[1];
  }
  const signed = out.filter((t) => t.type === 'application' || t.type === 'app-extension');
  for (const t of signed) if (!t.bundleId) throw new Error(`The target ${t.target} names no PRODUCT_BUNDLE_IDENTIFIER`);
  if (!signed.some((t) => t.type === 'application')) throw new Error('The spec has no application target');
  return signed.map(({ target, bundleId }) => ({ target, bundleId }));
}

// The API's token: ES256 over the key id, the issuer and 20 minutes at most (Apple's limit).
function token({ keyId, issuerId, key }, now = Date.now()) {
  const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  const iat = Math.floor(now / 1000);
  const input = `${b64({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${b64({ iss: issuerId, iat, exp: iat + 15 * 60, aud: 'appstoreconnect-v1' })}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${sig.toString('base64url')}`;
}

// A client of the API: get (following the pages), post and delete, failing with Apple's own words.
function client(auth, fetchImpl = fetch, retryMs = 5000) {
  // A call that does not reach Apple (no answer at all) is tried up to three times, a few seconds apart; an answer,
  // even an error, is not tried again, as a POST may have made its profile.
  async function send(method, url, body) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fetchImpl(url.startsWith('http') ? url : API + url, {
          method,
          headers: { authorization: `Bearer ${token(auth)}`, ...(body ? { 'content-type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (err) {
        if (attempt >= 3) throw new Error(`App Store Connect ${method} ${url.split('?')[0]}: ${err.message}${err.cause ? ` (${err.cause.code || err.cause.message})` : ''}`);
        await new Promise((resolve) => setTimeout(resolve, retryMs * attempt));
      }
    }
  }
  async function call(method, url, body) {
    const res = await send(method, url, body);
    const text = await res.text();
    if (!res.ok) {
      let why = text;
      try { why = JSON.parse(text).errors.map((e) => `${e.title}: ${e.detail}`).join('; '); } catch {}
      throw new Error(`App Store Connect ${method} ${url.split('?')[0]}: ${res.status} ${why}`);
    }
    return text ? JSON.parse(text) : null;
  }
  return {
    async list(url) {
      // include=… only fills each item's relationships, which is all ensure reads.
      const data = [];
      for (let next = url; next;) {
        const page = await call('GET', next);
        data.push(...page.data);
        next = page.links && page.links.next;
      }
      return { data };
    },
    post: (url, body) => call('POST', url, body),
    del: (url) => call('DELETE', url),
  };
}

// For each target, the profile to sign it with: the newest active botdot profile of its bundle id with the certificate
// and time left, or a new one; and the botdot profiles of those bundle ids that are not it, to delete.
async function ensure(api, wanted, sha1, now = Date.now()) {
  const certs = (await api.list('/certificates?limit=200')).data;
  const cert = certs.find((c) => c.attributes.certificateContent
    && crypto.createHash('sha1').update(Buffer.from(c.attributes.certificateContent, 'base64')).digest('hex') === sha1.toLowerCase());
  if (!cert) throw new Error(`The team has no certificate with the SHA-1 ${sha1}: is the .p12 this team's Apple Distribution certificate?`);

  const ids = (await api.list('/bundleIds?filter[platform]=IOS&limit=200')).data;
  const profiles = (await api.list('/profiles?filter[profileType]=IOS_APP_STORE&include=bundleId,certificates&limit=200')).data;
  const result = [];
  for (const { target, bundleId } of wanted) {
    const id = ids.find((b) => b.attributes.identifier === bundleId);
    if (!id) throw new Error(`The bundle id ${bundleId} (${target}) is not registered: Certificates, Identifiers & Profiles → Identifiers → +`);
    const ours = profiles.filter((p) => p.relationships.bundleId.data && p.relationships.bundleId.data.id === id.id
      && p.attributes.name.startsWith(PREFIX));
    const usable = ours.filter((p) => p.attributes.profileState === 'ACTIVE'
      && Date.parse(p.attributes.expirationDate) - now > MIN_LIFE_MS
      && (p.relationships.certificates.data || []).some((c) => c.id === cert.id))
      .sort((a, b) => Date.parse(b.attributes.expirationDate) - Date.parse(a.attributes.expirationDate));
    let keep = usable[0];
    for (const p of ours) {
      if (p === keep) continue;
      await api.del(`/profiles/${p.id}`);
      console.error(`Deleted the profile "${p.attributes.name}" (${p.attributes.profileState}, until ${p.attributes.expirationDate}).`);
    }
    if (!keep) {
      keep = (await api.post('/profiles', { data: {
        type: 'profiles',
        attributes: { name: PREFIX + bundleId, profileType: 'IOS_APP_STORE' },
        relationships: {
          bundleId: { data: { type: 'bundleIds', id: id.id } },
          certificates: { data: [{ type: 'certificates', id: cert.id }] },
        },
      } })).data;
      console.error(`Made the profile "${keep.attributes.name}" until ${keep.attributes.expirationDate}.`);
    }
    result.push({ target, bundleId, uuid: keep.attributes.uuid, content: keep.attributes.profileContent });
  }
  return result;
}

async function main(argv) {
  const [cmd, specPath, sha1, dir] = argv;
  const usage = () => { console.error('usage: ios-profiles.js targets <spec> | profiles <spec> <certificate SHA-1> <dir>'); process.exit(2); };
  if (!specPath) usage();
  const wanted = targets(fs.readFileSync(specPath, 'utf8'));
  if (cmd === 'targets') {
    for (const t of wanted) console.log(`${t.target} ${t.bundleId}`);
    return;
  }
  if (cmd !== 'profiles' || !/^[0-9A-Fa-f]{40}$/.test(sha1 || '') || !dir) usage();
  for (const name of ['ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_KEY_PATH']) {
    if (!process.env[name]) { console.error(`${name} is missing`); process.exit(2); }
  }
  const auth = { keyId: process.env.ASC_KEY_ID, issuerId: process.env.ASC_ISSUER_ID, key: crypto.createPrivateKey(fs.readFileSync(process.env.ASC_KEY_PATH)) };
  const made = await ensure(client(auth), wanted, sha1);
  fs.mkdirSync(dir, { recursive: true });
  for (const p of made) {
    fs.writeFileSync(path.join(dir, `${p.uuid}.mobileprovision`), Buffer.from(p.content, 'base64'));
    console.log(`${p.target} ${p.bundleId} ${p.uuid}`);
  }
}

if (require.main === module) main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exit(1); });

module.exports = { targets, token, client, ensure, PREFIX };
