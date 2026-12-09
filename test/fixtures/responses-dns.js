// Feed a scratch server local DNS answers that the test can change between requests.
const dns = require('node:dns/promises');
const fs = require('node:fs');
const lookup = dns.lookup;
dns.lookup = (name, options) => name === 'models.test'
  ? Promise.resolve(fs.readFileSync(process.env.RESPONSES_TEST_ADDRESSES, 'utf8').trim().split('\n').map((address) => ({ address, family: 4 })))
  : lookup(name, options);
