// Which address the hub puts in the links machines follow: the bridge mirror (the bridge's updater only
// follows a download on the host that served update.json) and package links (a site's server downloads them).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-addresses-'));
process.env.PUBLIC_BASE_URL = 'https://hub-public.example';
process.env.HUB_DIRECT_URL = 'https://hub-direct.example';

const test = require('node:test');
const assert = require('node:assert/strict');
const hub = require('../src/hub');
const auth = require('../src/auth');
const { buildZip } = require('../src/zip');
const { createServer } = require('../src/server');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

test('mirror links and package links', async (t) => {
  const zip = Buffer.concat([Buffer.from('PK'), Buffer.alloc(2000, 7)]);
  const abs3 = http.createServer((req, res) => {
    if (req.url === '/plugin/update.json') return res.end(JSON.stringify({ name: 'ABS3 Theme Bridge', slug: 'abs3-theme-bridge', version: '2.15.0' }));
    if (req.url === '/plugin/abs3-theme-bridge.zip') return res.end(zip);
    res.statusCode = 404; res.end();
  });
  const abs3Port = await listen(abs3);
  process.env.ABS3_URL = `http://127.0.0.1:${abs3Port}`;
  hub.createApiToken();
  hub.publishRelease(buildZip([{ name: `${hub.PLUGIN_SLUG}/zhibo882-streaming-table.php`, data: Buffer.from('<?php\n/*\n * Version: 2.7.0\n */\n'), mtime: new Date() }]));
  auth.upsert({ username: 'addr-admin', password: 'addr-admin-pass', role: 'admin' });
  const server = createServer({
    getState: () => ({}), runOnce: async () => {}, rescheduleCron: () => {}, runSourceCheck: async () => {}, getSourceStatus: () => ({}),
    runTranslate: async () => {}, getAllTranslations: () => ({}), setManualTranslation: () => {}, getLeagueOverrides: () => ({}),
    setLeagueAlias: () => {}, runLiveTvFetch: async () => {}, getAllYouTubeChannels: () => [], setChannelStatus: () => {},
  });
  const port = await new Promise((resolve) => { const s = server.listen(0, '127.0.0.1', () => { t.after(() => { s.close(); abs3.close(); }); resolve(s.address().port); }); });

  // a request with its own Host header (what a client reaching the hub on that address sends)
  const request = (method, p, host, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: host, 'X-Forwarded-Proto': 'https', ...headers } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

  const mirror = async (host) => JSON.parse((await request('GET', '/bridge/update.json', host)).body);
  assert.equal((await mirror('hub-direct.example')).download_url, 'https://hub-direct.example/bridge/abs3-theme-bridge.zip', 'read on the direct address: the download is on it too');
  assert.equal((await mirror('hub-direct.example')).url, 'https://hub-direct.example');
  assert.equal((await mirror('hub-public.example')).download_url, 'https://hub-public.example/bridge/abs3-theme-bridge.zip', 'read on the public address: on that one');
  assert.equal((await mirror('Hub-Direct.Example')).download_url, 'https://hub-direct.example/bridge/abs3-theme-bridge.zip', 'the host is case-insensitive');
  assert.equal((await mirror('evil.example')).download_url, 'https://hub-public.example/bridge/abs3-theme-bridge.zip', 'a Host header of the caller\'s choosing is never echoed');
  assert.equal((await mirror('hub-direct.example.evil.example')).download_url, 'https://hub-public.example/bridge/abs3-theme-bridge.zip');
  assert.equal(JSON.stringify(await mirror('evil.example')).includes('evil.example'), false);

  // package links go to the hub's direct address, whichever address asked
  const link = async (host) => JSON.parse((await request('POST', '/api/hub/package-link', host, { headers: { Authorization: `Bearer ${hub.apiToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ plugin: hub.PLUGIN_SLUG }) })).body);
  for (const host of ['hub-public.example', 'hub-direct.example']) {
    const l = await link(host);
    assert.equal(l.ok, true);
    assert.ok(l.url.startsWith('https://hub-direct.example/api/hub/package?plugin=zhibo882-streaming-table&ticket='), `${host}: ${l.url}`);
  }

  // the state list carries each site's bridge version
  hub.recordCheckin('bridged-site.com', { home: 'https://bridged-site.com', version: '2.7.0', plugin: hub.PLUGIN_SLUG, role: 'schedule', details: { bridgeVersion: '2.15.0' } });
  hub.recordCheckin('plain-site.com', { home: 'https://plain-site.com', version: '2.7.0', plugin: hub.PLUGIN_SLUG, role: 'schedule' });
  const state = JSON.parse((await request('GET', '/api/hub/state', 'hub-direct.example', { headers: { Authorization: `Bearer ${hub.apiToken()}` } })).body);
  assert.equal(state.sites.find((s) => s.host === 'bridged-site.com').bridgeVersion, '2.15.0');
  assert.equal(state.sites.find((s) => s.host === 'plain-site.com').bridgeVersion, null);
});
