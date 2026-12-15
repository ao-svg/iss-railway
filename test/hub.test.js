const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { buildZip } = require('../src/zip');
const { cleanHost, cleanUrl, targetFor, rotationFor, compareVersions, readZip, pluginVersionFromZip, PLUGIN_SLUG } = require('../src/hub');

const pluginZip = (version, extra = []) =>
  buildZip([
    { name: `${PLUGIN_SLUG}/${PLUGIN_SLUG}.php`, data: Buffer.from(`<?php\n/**\n * Plugin Name: Zhibo Streaming Table\n * Version: ${version}\n */\n`) },
    { name: `${PLUGIN_SLUG}/includes/table.php`, data: Buffer.from('<?php') },
    ...extra,
  ]);

test('cleanHost keeps only the lower-cased host', () => {
  assert.equal(cleanHost('https://WWW.Example.com/path?x=1'), 'www.example.com');
  assert.equal(cleanHost('example.com:8080'), 'example.com');
  assert.equal(cleanHost(''), '');
});

test('cleanUrl accepts http(s) only and drops trailing slashes', () => {
  assert.equal(cleanUrl('https://zhibo82.com/'), 'https://zhibo82.com');
  assert.equal(cleanUrl(' http://a.test/x/ '), 'http://a.test/x');
  assert.equal(cleanUrl('javascript:alert(1)'), null);
  assert.equal(cleanUrl('not a url'), null);
});

test('targetFor: own override, then www twin, then the default', () => {
  const settings = { defaultTarget: 'https://zhibo82.com' };
  const overrides = { 'a.com': 'https://one.test', 'www.b.com': 'https://two.test' };
  assert.equal(targetFor('a.com', settings, overrides), 'https://one.test');
  assert.equal(targetFor('www.a.com', settings, overrides), 'https://one.test');
  assert.equal(targetFor('b.com', settings, overrides), 'https://two.test');
  assert.equal(targetFor('c.com', settings, overrides), 'https://zhibo82.com');
});

test('compareVersions orders dotted versions numerically', () => {
  assert.ok(compareVersions('2.0.10', '2.0.9') > 0);
  assert.ok(compareVersions('2.0', '2.0.1') < 0);
  assert.equal(compareVersions('2.0.0', '2.0'), 0);
});

test('readZip reads stored and deflated entries', () => {
  const stored = readZip(buildZip([{ name: 'a/b.txt', data: Buffer.from('hello') }]));
  assert.deepEqual(stored.names, ['a/b.txt']);
  assert.equal(stored.read('a/b.txt').toString(), 'hello');
  assert.equal(stored.read('missing'), null);

  // Hand-built single-entry zip with a deflated body (what Windows tar / zip tools produce)
  const name = Buffer.from('x.txt');
  const body = zlib.deflateRawSync(Buffer.from('deflated text'));
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(body.length, 18); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(body.length, 20); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const cdOffset = 30 + name.length + body.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + name.length, 12); eocd.writeUInt32LE(cdOffset, 16);
  const zip = readZip(Buffer.concat([local, name, body, central, name, eocd]));
  assert.equal(zip.read('x.txt').toString(), 'deflated text');
});

test('readZip rejects non-zips', () => {
  assert.throws(() => readZip(Buffer.from('this is a tar file, not a zip, padded out to be long enough')), /Not a zip/);
});

test('pluginVersionFromZip reads the Version header', () => {
  assert.equal(pluginVersionFromZip(pluginZip('2.3.4')), '2.3.4');
});

test('pluginVersionFromZip rejects zips with files outside the plugin folder', () => {
  assert.throws(() => pluginVersionFromZip(pluginZip('1.0.0', [{ name: 'evil.php', data: Buffer.from('x') }])), /must be inside/);
});

test('pluginVersionFromZip rejects zips without the main plugin file', () => {
  assert.throws(() => pluginVersionFromZip(buildZip([{ name: `${PLUGIN_SLUG}/readme.txt`, data: Buffer.from('x') }])), /Version header/);
});

test('rotationFor: off, on (default first, no duplicates), and never for overridden domains', () => {
  const settings = { defaultTarget: 'https://zhibo82.com', rotationEnabled: false, rotation: ['https://zazhibo82.com', 'https://zhibo82.com'] };
  const overrides = { 'www.fixed.com': 'https://fixed.test' };
  assert.deepEqual(rotationFor('a.com', settings, overrides), []);
  const on = { ...settings, rotationEnabled: true };
  assert.deepEqual(rotationFor('a.com', on, overrides), ['https://zhibo82.com', 'https://zazhibo82.com']);
  assert.deepEqual(rotationFor('fixed.com', on, overrides), []);
  assert.deepEqual(rotationFor('a.com', { ...on, rotation: [] }, overrides), []);   // only one destination: nothing to rotate
});

test('cleanSetupArgs keeps known fields and plausible sport names only', () => {
  const { cleanSetupArgs } = require('../src/hub');
  assert.deepEqual(cleanSetupArgs({ brand: '  Zhibo882 ', theme: 1, menu: 0, sports: ['Football', 'Ice Hockey', 'Football', '<script>', 'UFC/MMA'], evil: 'x' }), {
    brand: 'Zhibo882',
    theme: true,
    menu: false,
    sports: ['Football', 'Ice Hockey', 'UFC/MMA'],
  });
});

test('cleanSetupArgs passes crest/schema flags and the theme look, cleaned', () => {
  const { cleanSetupArgs } = require('../src/hub');
  assert.deepEqual(
    cleanSetupArgs({ team_images: 1, league_images: '0', schema: 'off', look: { layout: ' Rail ', mode_toggle: false, accent: '#d6195f', 'bad key!': 'x', nested: { a: 1 }, list: [1] } }),
    { team_images: true, league_images: false, schema: false, look: { layout: 'Rail', mode_toggle: 'false', accent: '#d6195f' } }
  );
  assert.deepEqual(cleanSetupArgs({ look: ['rail'] }), {});
});

test('pluginFromZip tells the two plugins apart by folder', () => {
  const { pluginFromZip, PLAYER_SLUG } = require('../src/hub');
  assert.deepEqual(pluginFromZip(pluginZip('2.3.0')), { slug: PLUGIN_SLUG, version: '2.3.0' });
  const player = buildZip([{ name: `${PLAYER_SLUG}/zhibo82-streaming-table.php`, data: Buffer.from('<?php\n/**\n * Version: 4.2.0\n */') }]);
  assert.deepEqual(pluginFromZip(player), { slug: PLAYER_SLUG, version: '4.2.0' });
  const mixed = buildZip([
    { name: `${PLAYER_SLUG}/zhibo82-streaming-table.php`, data: Buffer.from('x') },
    { name: `${PLUGIN_SLUG}/${PLUGIN_SLUG}.php`, data: Buffer.from('x') },
  ]);
  assert.throws(() => pluginFromZip(mixed), /one plugin folder/);
});

test('activeTargets: first group with a site up, random within it, later groups take over', () => {
  const { activeTargets } = require('../src/hub');
  const groups = { 'https://a.test': 1, 'https://b.test': 1, 'https://c.test': 2, 'https://d.test': 2, 'https://e.test': 3 };
  const settings = { defaultTarget: 'https://a.test', groups };
  assert.deepEqual(activeTargets(settings, {}), ['https://a.test', 'https://b.test']);
  assert.deepEqual(activeTargets(settings, { 'a.test': { down: true } }), ['https://b.test']);
  const g1down = { 'a.test': { down: true }, 'b.test': { down: true } };
  assert.deepEqual(activeTargets(settings, g1down), ['https://c.test', 'https://d.test']);
  assert.deepEqual(activeTargets(settings, { ...g1down, 'c.test': { down: true }, 'd.test': { down: true } }), ['https://e.test']);
  // Everything down: group 1 anyway
  const all = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((x) => [`${x}.test`, { down: true }]));
  assert.deepEqual(activeTargets(settings, all), ['https://a.test', 'https://b.test']);
  // One miss (fails: 1, down: false) is not down
  assert.deepEqual(activeTargets(settings, { 'a.test': { down: false, fails: 1 } }), ['https://a.test', 'https://b.test']);
  // targetFor / rotationFor follow it; overrides still win
  assert.equal(targetFor('x.com', settings, {}, g1down), 'https://c.test');
  assert.deepEqual(rotationFor('x.com', settings, {}, g1down), ['https://c.test', 'https://d.test']);
  assert.deepEqual(rotationFor('x.com', settings, { 'x.com': 'https://e.test' }, g1down), []);
  assert.deepEqual(rotationFor('x.com', settings, {}, { ...g1down, 'c.test': { down: true } }), []);
});
