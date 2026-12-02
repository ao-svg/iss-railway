'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crests = require('../src/crests');
const { enrichRowsWithSourceStatus } = require('../src/sourceChecks');

const has = (kind, slug) => fs.existsSync(path.join(crests.DIR, kind, `${slug}.png`));

test('every indexed crest has its image file', () => {
  const { teams, leagues } = JSON.parse(fs.readFileSync(path.join(crests.DIR, 'index.json'), 'utf8'));
  assert.ok(teams.length > 80, `only ${teams.length} teams`);
  assert.ok(leagues.length >= 8);
  for (const t of teams) assert.ok(has('team', t.slug), `missing team image ${t.slug}`);
  for (const l of leagues) assert.ok(has('league', l.slug), `missing league image ${l.slug}`);
});

test('team names match across the spellings the feeds use', () => {
  assert.strictEqual(crests.teamSlug('Arsenal', 'Football'), 'arsenal');
  assert.strictEqual(crests.teamSlug('Man City', 'Football'), 'manchester-city');
  assert.strictEqual(crests.teamSlug('Manchester City FC', 'Football'), 'manchester-city');
  assert.strictEqual(crests.teamSlug('Inter', 'Football'), 'inter-milan');
  assert.strictEqual(crests.teamSlug('Bayern München', 'Football'), 'bayern-munich');
  assert.strictEqual(crests.teamSlug('Paris Saint-Germain', 'Football'), 'paris-saint-germain');
  assert.strictEqual(crests.teamSlug('Los Angeles Lakers', 'Basketball'), 'los-angeles-lakers');
  assert.strictEqual(crests.teamSlug('Unknown Rovers', 'Football'), null);
});

test('women\'s, youth and reserve sides get no first-team crest', () => {
  assert.strictEqual(crests.teamSlug('Arsenal Women', 'Football'), null);
  assert.strictEqual(crests.teamSlug('Inter U19', 'Football'), null);
  assert.strictEqual(crests.teamSlug('Real Madrid II', 'Football'), null);
  const r = crests.crestsFor({ league: "Women's Super League", homeTeam: 'Arsenal', awayTeam: 'Chelsea', sportType: 'Football' });
  assert.strictEqual(r.homeCrest, null);
  assert.strictEqual(r.awayCrest, null);
});

test('competitions match by name, alias and Chinese name', () => {
  assert.strictEqual(crests.leagueSlug('Premier League'), 'premier-league');
  assert.strictEqual(crests.leagueSlug('UEFA Champions League'), 'champions-league');
  assert.strictEqual(crests.leagueSlug('欧冠'), 'champions-league');
  assert.strictEqual(crests.leagueSlug('Championship'), null);
  assert.strictEqual(crests.leagueSlug(null, 'NBA'), 'nba');
});

test('feed rows carry the crest slugs (and only slugs)', () => {
  const [row] = enrichRowsWithSourceStatus([
    { league: 'Premier League', homeTeam: 'Arsenal', awayTeam: 'Man City', sportType: 'Football', channels: [] },
  ], () => null);
  assert.deepStrictEqual([row.homeCrest, row.awayCrest, row.leagueCrest], ['arsenal', 'manchester-city', 'premier-league']);
  const [none] = enrichRowsWithSourceStatus([{ league: 'Sunday League', homeTeam: 'A', awayTeam: 'B', sportType: 'Football', channels: [] }], () => null);
  assert.deepStrictEqual([none.homeCrest, none.awayCrest, none.leagueCrest], [null, null, null]);
});
