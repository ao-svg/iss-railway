// One-install enrolment: tickets, the plugin zip with a ticket inside, and POST /api/hub/enrol.
// Its own data dir (the hub store is written for real); the check-back to the site is stubbed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-enrol-'));
process.env.DATA_DIR = DATA;
process.env.HUB_DIRECT_URL = 'https://hub-direct.example';

const test = require('node:test');
const assert = require('node:assert/strict');
const hub = require('../src/hub');
const hubConnect = require('../src/hubConnect');
const auth = require('../src/auth');
const { buildZip } = require('../src/zip');

const SLUG = 'zhibo882-streaming-table';
const MAIN = `<?php\n/*\n * Plugin Name: Zhibo Streaming Table\n * Version: 2.7.0\n */\n`;
const pluginZip = (version = '2.7.0') =>
  buildZip([
    { name: `${SLUG}/`, data: Buffer.alloc(0) },
    { name: `${SLUG}/${SLUG}.php`, data: Buffer.from(MAIN.replace('2.7.0', version)) },
    { name: `${SLUG}/includes/enrol.php`, data: Buffer.from('<?php // enrol\n') },
    { name: `${SLUG}/assets/style.css`, data: Buffer.from('body{color:#000}') },
  ]);

test('createEnrolTicket: needs a published plugin that can enrol, and valid domains; stores only a hash', () => {
  // (the hub publishes the repo's zips when it starts: an older plugin than 2.7.0 is simply not enough)
  hub.publishRelease(pluginZip('2.6.1'));
  assert.throws(() => hub.createEnrolTicket({ domains: ['a-site.com'] }), /needs v2\.7\.0/);
  hub.publishRelease(pluginZip('2.7.0'));

  assert.throws(() => hub.createEnrolTicket({ domains: [] }), /List the domains/);
  for (const bad of ['localhost', '10.0.0.5', '127.0.0.1', 'intranet.local', 'a_b.com', 'no-tld', 'http://', '-x.com']) {
    assert.throws(() => hub.createEnrolTicket({ domains: ['fine-one.com', bad] }), /not a valid domain/, `refused: ${bad}`);
  }
  assert.throws(() => hub.createEnrolTicket({ domains: ['a-site.com'], plugin: 'zhibo82-streaming-table-v3' }), /Only the schedule plugin/);

  const made = hub.createEnrolTicket({ label: 'Batch 1', domains: 'https://WWW.Site-One.com/path, site-two.com\nsite-two.com;site-three.net', days: 99, setup: { sports: ['Football'] }, source: 'ABS3' });
  assert.deepEqual(made.domains, ['site-one.com', 'site-two.com', 'site-three.net'], 'cleaned, no www., no duplicates');
  assert.match(made.secret, /^enr_[A-Za-z0-9_-]{32}$/);
  assert.ok(Date.parse(made.expiresAt) - Date.now() <= 30 * 86400_000 + 5000, 'at most 30 days');
  assert.ok(Date.parse(made.expiresAt) - Date.now() > 29 * 86400_000);
  const stored = fs.readFileSync(path.join(DATA, 'hub.json'), 'utf8');
  assert.ok(!stored.includes(made.secret), 'the secret is not on disk');
  assert.ok(stored.includes(require('node:crypto').createHash('sha256').update(made.secret).digest('hex')), 'its hash is');
  const listed = JSON.stringify(hub.listEnrolTickets());
  assert.ok(!listed.includes(made.secret) && !listed.includes('"hash"'), 'the list never shows the secret or hash');
  assert.equal(hub.createEnrolTicket({ domains: ['x-site.com'] }).expiresAt.slice(0, 10), new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10), 'default 7 days');
});

test('checkEnrol / completeEnrol: every refusal is the same, a ticket works once per domain', () => {
  const made = hub.createEnrolTicket({ domains: ['one-site.com', 'two-site.com'], setup: true, source: 'abs3' });
  const no = { error: 'not accepted' };
  assert.deepEqual(hub.checkEnrol('enr_nothing', 'one-site.com'), no, 'unknown ticket');
  assert.deepEqual(hub.checkEnrol(made.secret, 'other-site.com'), no, 'a domain not on the list');
  assert.deepEqual(hub.checkEnrol(made.secret, '10.0.0.1'), no);
  assert.deepEqual(hub.checkEnrol('', ''), no);
  assert.equal(hub.checkEnrol(made.secret, 'WWW.One-Site.com').host, 'one-site.com', 'www. and case do not matter');

  const done = hub.completeEnrol(made.secret, 'one-site.com', { home: 'https://one-site.com/', version: '2.7.0' });
  assert.equal(done.key, hub.networkKey());
  assert.equal(done.setup, true);
  const site = hub.getState().sites['one-site.com'];
  assert.equal(site.plugin, SLUG);
  assert.equal(site.role, 'schedule');
  assert.equal(site.managedBy, 'abs3');
  assert.equal(site.version, '2.7.0');
  assert.deepEqual(hub.commandsFor('one-site.com').map((c) => [c.type, c.status]), [['setup', 'queued']], "the ticket's set-up is queued");
  assert.deepEqual(hub.completeEnrol(made.secret, 'one-site.com'), no, 'the same domain twice');
  assert.equal(hub.completeEnrol(made.secret, 'two-site.com').key, hub.networkKey(), 'the other domain on the ticket');

  const t = hub.createEnrolTicket({ domains: ['rev-site.com'] });
  assert.equal(hub.revokeEnrolTicket(t.id), true);
  assert.deepEqual(hub.checkEnrol(t.secret, 'rev-site.com'), no, 'revoked');
  assert.equal(hub.revokeEnrolTicket('nope'), false);

  const e = hub.createEnrolTicket({ domains: ['old-site.com'] });
  const real = Date.now;
  Date.now = () => real() + 8 * 86400_000;
  try { assert.deepEqual(hub.checkEnrol(e.secret, 'old-site.com'), no, 'expired'); } finally { Date.now = real; }
  assert.equal(hub.listEnrolTickets().find((x) => x.id === e.id).active, true);
});

test('enrolZip: the published plugin plus enrol-config.php with the hub address and the ticket', () => {
  const made = hub.createEnrolTicket({ domains: ['zip-site.com'] });
  const zip = hub.readZip(hub.enrolZip({ secret: made.secret, hub: 'https://hub-direct.example/' }));
  const config = zip.read(`${SLUG}/enrol-config.php`).toString('utf8');
  assert.match(config, /^<\?php/);
  assert.match(config, /defined\('ABSPATH'\) \|\| exit;/, 'opening it by address shows nothing');
  assert.ok(config.includes(`'hub'    => 'https://hub-direct.example'`));
  assert.ok(config.includes(`'ticket' => '${made.secret}'`));
  assert.deepEqual([...zip.names].sort(), [`${SLUG}/`, `${SLUG}/${SLUG}.php`, `${SLUG}/assets/style.css`, `${SLUG}/enrol-config.php`, `${SLUG}/includes/enrol.php`].sort());
  assert.equal(zip.read(`${SLUG}/assets/style.css`).toString(), 'body{color:#000}', 'the plugin files are untouched');
  assert.throws(() => hub.enrolZip({ secret: made.secret, hub: 'http://hub.example' }), /https/);
  assert.throws(() => hub.enrolZip({ secret: 'not a ticket', hub: 'https://hub.example' }), /Not a ticket/);
  assert.throws(() => hub.enrolZip({ secret: "enr_x'];phpinfo();//aaaaaaaaaaaaaaa", hub: 'https://hub.example' }), /Not a ticket/, 'nothing can be injected into the php file');
  assert.equal(hub.readZip(hub.enrolZip({ secret: made.secret, hub: "https://hub.example/it's" })).read(`${SLUG}/enrol-config.php`).toString().includes("it\\'s"), true, 'quotes in the address are escaped');
});

test('HTTP: tickets for scripts, the public enrol endpoint, rate limit, and the admin page', async (t) => {
  const { createServer } = require('../src/server');
  hub.createApiToken();
  const bearer = { Authorization: `Bearer ${hub.apiToken()}` };
  auth.upsert({ username: 'enrol-admin', password: 'enrol-admin-pass', role: 'admin' });
  const basic = 'Basic ' + Buffer.from('enrol-admin:enrol-admin-pass').toString('base64');
  const checks = [];
  hubConnect.verifyEnrol = async (host, nonce) => { checks.push([host, nonce]); return nonce.startsWith('GOOD'); };
  const server = await new Promise((resolve) => {
    const s = createServer({
      getState: () => ({}), runOnce: async () => {}, rescheduleCron: () => {}, runSourceCheck: async () => {}, getSourceStatus: () => ({}),
      runTranslate: async () => {}, getAllTranslations: () => ({}), setManualTranslation: () => {}, getLeagueOverrides: () => ({}),
      setLeagueAlias: () => {}, runLiveTvFetch: async () => {}, getAllYouTubeChannels: () => [], setChannelStatus: () => {},
    }).listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;
  const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const nonce = (prefix = 'GOOD') => prefix + 'a'.repeat(28);

  // making tickets and zips: a token (or the admin on this app's pages)
  assert.equal((await post('/api/hub/enrol-ticket', { domains: ['http-site.com'] })).status, 401, 'no token');
  assert.equal((await post('/api/hub/enrol-ticket', { domains: ['http-site.com'] }, { Authorization: 'Bearer wrong' })).status, 401);
  const bad = await post('/api/hub/enrol-ticket', { domains: ['intranet.local'] }, bearer);
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /not a valid domain/);
  const made = await (await post('/api/hub/enrol-ticket', { label: 'API batch', domains: ['http-site.com', 'http-two.com'], setup: true, source: 'abs3' }, bearer)).json();
  assert.equal(made.ok, true);
  assert.match(made.ticket, /^enr_/);
  const zipRes = await post('/api/hub/enrol-zip', { ticket: made.ticket }, bearer);
  assert.equal(zipRes.status, 200);
  assert.match(zipRes.headers.get('content-type'), /zip/);
  assert.match(zipRes.headers.get('content-disposition'), new RegExp(`${SLUG}-enrol-${made.id}\\.zip`));
  const config = hub.readZip(Buffer.from(await zipRes.arrayBuffer())).read(`${SLUG}/enrol-config.php`).toString();
  assert.ok(config.includes("'hub'    => 'https://hub-direct.example'"), "the hub's own address goes in the plugin, not this test server's http one");
  assert.ok(config.includes(made.ticket));
  assert.equal((await post('/api/hub/enrol-zip', { ticket: 'enr_unknown' }, bearer)).status, 404);
  assert.equal((await post('/api/hub/enrol-zip', { ticket: made.ticket })).status, 401);
  const list = await (await fetch(`${base}/api/hub/enrol-tickets`, { headers: bearer })).json();
  assert.ok(!JSON.stringify(list).includes(made.ticket));
  assert.equal(list.tickets.find((x) => x.id === made.id).domains.length, 2);

  // the plugin's request
  const enrol = (body, ip = '203.0.113.7') => post('/api/hub/enrol', body, { 'X-Forwarded-For': ip });
  const good = { ticket: made.ticket, site: 'http-site.com', nonce: nonce(), home: 'https://http-site.com/', v: '2.7.0' };
  const wrong = await enrol({ ...good, site: 'not-listed.com' });
  assert.equal(wrong.status, 403);
  assert.deepEqual(await wrong.json(), { ok: false, error: 'not accepted' });
  const unknown = await enrol({ ...good, ticket: 'enr_nothingatallnothingatall0000' });
  assert.deepEqual(await unknown.json(), { ok: false, error: 'not accepted' }, 'a bad ticket is answered exactly the same');
  assert.equal((await enrol({})).status, 403);
  assert.equal((await enrol({ ...good, nonce: 'short' })).status, 403, 'a malformed nonce');
  assert.equal(checks.length, 0, 'no refusal reached the check-back to a site');
  const unverified = await enrol({ ...good, nonce: nonce('BAD') });
  assert.equal(unverified.status, 502, "a site that can't be verified: try again later");
  assert.match((await unverified.json()).error, /could not verify/);
  assert.deepEqual(checks[0], ['http-site.com', nonce('BAD')], 'the hub asked the site (a listed domain, never one from the request)');
  assert.equal(hub.listEnrolTickets().find((x) => x.id === made.id).used['http-site.com'], undefined, 'and the ticket was not used up');

  const ok = await enrol(good);
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual([body.ok, body.key, body.host, body.setup], [true, hub.networkKey(), 'http-site.com', true]);
  assert.equal(hub.getState().sites['http-site.com'].managedBy, 'abs3');
  assert.equal(hub.commandsFor('http-site.com').length, 1);
  assert.equal((await enrol(good)).status, 403, 'a second time');
  assert.equal((await enrol({ ...good, site: 'http-two.com', home: 'https://http-two.com/' })).status, 200, 'the second domain');

  // revoke over the API, then the same ticket is refused for a new domain
  const m2 = await (await post('/api/hub/enrol-ticket', { domains: ['revoked-site.com'] }, bearer)).json();
  assert.equal((await post('/api/hub/enrol-ticket/revoke', { id: m2.id }, bearer)).status, 200);
  assert.equal((await enrol({ ticket: m2.ticket, site: 'revoked-site.com', nonce: nonce() })).status, 403);
  assert.equal((await post('/api/hub/enrol-zip', { ticket: m2.ticket }, bearer)).status, 404, 'no zip for a revoked ticket');

  // a client that keeps failing is stopped; another client is not
  const ip = '198.51.100.9';
  for (let i = 0; i < 30; i++) assert.equal((await enrol({ ticket: 'enr_nope', site: 'x-site.com', nonce: nonce() }, ip)).status, 403);
  assert.equal((await enrol({ ticket: 'enr_nope', site: 'x-site.com', nonce: nonce() }, ip)).status, 429);
  const m3 = await (await post('/api/hub/enrol-ticket', { domains: ['other-ip.com'] }, bearer)).json();
  assert.equal((await enrol({ ticket: m3.ticket, site: 'other-ip.com', nonce: nonce() }, '192.0.2.44')).status, 200, 'another address is fine');

  // the admin page: the form, the zip it answers with, the list, revoke
  const adminForm = (p, fields, origin = base) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { Authorization: basic, Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });
  const page = await (await fetch(`${base}/sites`, { headers: { Authorization: basic } })).text();
  assert.match(page, /Enrol many sites with one plugin file/);
  assert.match(page, /name="domains"/);
  assert.match(page, /API batch/);
  assert.match(page, /1 of 2|2 of 2/);
  assert.equal((await adminForm('/sites/enrol', { domains: 'form-site.com' }, 'https://evil.example')).status, 403, 'only from this app\'s own page');
  const formRes = await adminForm('/sites/enrol', { domains: 'form-site.com, form-two.com', label: 'From the form', setup: '1', sports: 'Football, Tennis', days: '3' });
  assert.equal(formRes.status, 200);
  assert.match(formRes.headers.get('content-disposition'), /enrol-[0-9a-f]{8}\.zip/);
  const formTicket = hub.listEnrolTickets().find((x) => x.label === 'From the form');
  assert.deepEqual(formTicket.domains, ['form-site.com', 'form-two.com']);
  assert.equal(formTicket.setup, true);
  const failed = await adminForm('/sites/enrol', { domains: 'localhost' });
  assert.equal(failed.status, 302);
  assert.match(decodeURIComponent(failed.headers.get('location')), /error:.*not a valid domain/);
  const revoked = await adminForm('/sites/enrol/revoke', { id: formTicket.id });
  assert.equal(revoked.status, 302);
  assert.equal(hub.listEnrolTickets().find((x) => x.id === formTicket.id).active, false);
});
