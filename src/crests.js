'use strict';

/**
 * Team and competition crests.
 *
 * The images live in assets/crests/{team,league}/<slug>.png with an index.json of names and aliases
 * (built by scripts/build-crests.js). A fixture row gets `homeCrest` / `awayCrest` / `leagueCrest`:
 * the slug of its crest, or null. The hub serves the files itself (/crests/team/<slug>.png); the
 * plugins download them once, keep their own copy and show that, so a visitor's browser never asks
 * the hub, let alone TheSportsDB, for an image.
 *
 * Matching is by name: normalised (accents, case, punctuation, club prefixes like FC/CF/AC), then
 * against the name and its aliases. Women's, youth and reserve sides never get a crest - the first
 * team's badge on "Arsenal Women" would be wrong.
 */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'assets', 'crests');
const INDEX_FILE = path.join(DIR, 'index.json');

// Words that club names carry or drop depending on the feed
const NOISE = new Set(['fc', 'cf', 'afc', 'ac', 'as', 'ss', 'sc', 'cd', 'ud', 'rc', 'rcd', 'ca', 'sv', 'vfb', 'vfl', 'tsg', 'fsv', 'ssc', 'us', 'ogc', 'sl', 'the', 'club', 'de', 'cp', '1']);
const NOT_FIRST_TEAM = /\b(women|womens|woman|ladies|feminin[ae]?|femenino|u\s?-?(1[5-9]|2[0-3])|under[\s-]?(1[5-9]|2[0-3])|youth|reserves?|academy|ii|b team|junior)\b|\bw\b$|\(w\)|女/i;

function strip(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`.]/g, '')
    .replace(/[^a-z0-9一-鿿]+/g, ' ')
    .trim();
}

// Full form (keeps every word) and the form without club prefixes
function keys(name) {
  const full = strip(name);
  if (!full) return [];
  const short = full.split(' ').filter((w) => !NOISE.has(w)).join(' ');
  return short && short !== full ? [full, short] : [full];
}

let cache = null;
function load() {
  if (cache) return cache;
  const maps = { team: new Map(), league: new Map() };
  let index = { teams: [], leagues: [] };
  try { index = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')); } catch { /* no crests built yet */ }
  const add = (kind, entry) => {
    for (const n of [entry.name, ...(entry.aliases || [])]) {
      for (const k of keys(n)) {
        const map = maps[kind];
        // a name that two entries share is ambiguous: nobody gets it
        const prev = map.get(k);
        if (prev && prev.slug !== entry.slug && prev.sport === entry.sport) map.set(k, { slug: null, sport: entry.sport });
        else if (!prev) map.set(k, { slug: entry.slug, sport: entry.sport });
      }
    }
  };
  index.teams.forEach((t) => add('team', t));
  index.leagues.forEach((l) => add('league', l));
  cache = { maps, teams: index.teams.length, leagues: index.leagues.length };
  return cache;
}

function reset() { cache = null; }

// The feeds say Football where TheSportsDB says Soccer
function sportOf(sportType) {
  const s = String(sportType || '').toLowerCase();
  if (s === 'football' || s === 'soccer') return 'Soccer';
  if (s === 'basketball') return 'Basketball';
  return s ? s : '';
}

function find(kind, name, sport) {
  if (!name || NOT_FIRST_TEAM.test(String(name))) return null;
  const { maps } = load();
  const want = sportOf(sport);
  for (const k of keys(name)) {
    const hit = maps[kind].get(k);
    if (hit && hit.slug && (!want || !hit.sport || hit.sport === want)) return hit.slug;
  }
  return null;
}

const teamSlug = (name, sport) => find('team', name, sport);
const leagueSlug = (...names) => {
  for (const n of names) {
    const hit = find('league', n, '');
    if (hit) return hit;
  }
  return null;
};

// A row's crest fields. Youth / women's competitions get no team crests.
function crestsFor(row) {
  const { teams, leagues } = load();
  if (!teams && !leagues) return { homeCrest: null, awayCrest: null, leagueCrest: null };
  const lg = [row.league, row.rawLeague, row.leagueZH];
  const sideOk = !lg.some((n) => n && NOT_FIRST_TEAM.test(String(n)));
  return {
    homeCrest: sideOk ? teamSlug(row.homeTeam, row.sportType) : null,
    awayCrest: sideOk ? teamSlug(row.awayTeam, row.sportType) : null,
    leagueCrest: leagueSlug(...lg),
  };
}

module.exports = { DIR, strip, teamSlug, leagueSlug, crestsFor, reset, load };
