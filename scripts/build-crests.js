#!/usr/bin/env node
/**
 * Builds the crest set the feed and the plugins use (assets/crests/).
 *
 * One-off / occasional: looks each team and competition up on TheSportsDB (free test key, throttled -
 * the API answers 1015 when asked faster than about one request every 3 s), downloads the small badge
 * and writes it next to an index of names and aliases. The images are then served by the hub itself
 * (/crests/...), and each plugin keeps its own copy: no visitor's browser ever calls TheSportsDB.
 *
 *   node scripts/build-crests.js            fetch what is missing (resumable)
 *   node scripts/build-crests.js --refresh  fetch everything again
 *
 * Add a team: put its name in TEAMS below (with extra aliases if the feeds spell it differently).
 */
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const KEY = process.env.SPORTSDB_API_KEY || '123';
const BASE = `https://www.thesportsdb.com/api/v1/json/${KEY}`;
const OUT = path.join(__dirname, '..', 'assets', 'crests');
const INDEX = path.join(OUT, 'index.json');
const GAP_MS = 3500;

// [name searched on TheSportsDB, competition, ...aliases the feeds use]
const TEAMS = {
  Soccer: [
    // Premier League
    ['Arsenal', 'Premier League'], ['Aston Villa', 'Premier League', 'Villa'], ['Bournemouth', 'Premier League', 'AFC Bournemouth'],
    ['Brentford', 'Premier League'], ['Brighton', 'Premier League', 'Brighton & Hove Albion', 'Brighton and Hove Albion'],
    ['Burnley', 'Premier League'], ['Chelsea', 'Premier League'], ['Crystal Palace', 'Premier League', 'Palace'],
    ['Everton', 'Premier League'], ['Fulham', 'Premier League'], ['Leeds United', 'Premier League', 'Leeds'],
    ['Liverpool', 'Premier League'], ['Manchester City', 'Premier League', 'Man City'], ['Manchester United', 'Premier League', 'Man United', 'Man Utd'],
    ['Newcastle United', 'Premier League', 'Newcastle'], ['Nottingham Forest', 'Premier League', "Nott'm Forest", 'Notts Forest'],
    ['Sunderland', 'Premier League'], ['Tottenham Hotspur', 'Premier League', 'Tottenham', 'Spurs'],
    ['West Ham United', 'Premier League', 'West Ham'], ['Wolverhampton Wanderers', 'Premier League', 'Wolves', 'Wolverhampton'],
    ['Leicester City', 'Premier League', 'Leicester'], ['Southampton', 'Premier League'], ['Ipswich Town', 'Premier League', 'Ipswich'],
    // La Liga
    ['Athletic Bilbao', 'La Liga', 'Athletic Club'], ['Atletico Madrid', 'La Liga', 'Atlético Madrid', 'Atletico de Madrid'], ['Barcelona', 'La Liga', 'FC Barcelona', 'Barca'],
    ['Celta Vigo', 'La Liga', 'Celta de Vigo'], ['Elche', 'La Liga'], ['Espanyol', 'La Liga'], ['Getafe', 'La Liga'], ['Girona', 'La Liga'],
    ['Levante', 'La Liga'], ['Mallorca', 'La Liga', 'RCD Mallorca'], ['Osasuna', 'La Liga', 'CA Osasuna'], ['Rayo Vallecano', 'La Liga', 'Rayo'],
    ['Real Betis', 'La Liga', 'Betis'], ['Real Madrid', 'La Liga'], ['Real Oviedo', 'La Liga', 'Oviedo'], ['Real Sociedad', 'La Liga'],
    ['Sevilla', 'La Liga'], ['Valencia', 'La Liga'], ['Villarreal', 'La Liga'], ['Alaves', 'La Liga', 'Deportivo Alavés', 'Alavés'],
    // Serie A
    ['Atalanta', 'Serie A'], ['Bologna', 'Serie A'], ['Cagliari', 'Serie A'], ['Como', 'Serie A', 'Como 1907'], ['Cremonese', 'Serie A'],
    ['Fiorentina', 'Serie A'], ['Genoa', 'Serie A'], ['Hellas Verona', 'Serie A', 'Verona'], ['Inter Milan', 'Serie A', 'Inter', 'Internazionale', 'FC Internazionale'],
    ['Juventus', 'Serie A', 'Juve'], ['Lazio', 'Serie A'], ['Lecce', 'Serie A'], ['AC Milan', 'Serie A', 'Milan'], ['Napoli', 'Serie A', 'SSC Napoli'],
    ['Parma', 'Serie A'], ['Pisa', 'Serie A'], ['AS Roma', 'Serie A', 'Roma'], ['Sassuolo', 'Serie A'], ['Torino', 'Serie A'], ['Udinese', 'Serie A'],
    // Bundesliga
    ['Augsburg', 'Bundesliga', 'FC Augsburg'], ['Union Berlin', 'Bundesliga', '1. FC Union Berlin'], ['Bayer Leverkusen', 'Bundesliga', 'Leverkusen'],
    ['Bayern Munich', 'Bundesliga', 'Bayern Munchen', 'Bayern München', 'FC Bayern Munich', 'Bayern'], ['Borussia Dortmund', 'Bundesliga', 'Dortmund', 'BVB'],
    ["Borussia Monchengladbach", 'Bundesliga', "Borussia M'gladbach", "Monchengladbach", "Gladbach", "Mönchengladbach"], ['Eintracht Frankfurt', 'Bundesliga', 'Frankfurt'],
    ['Freiburg', 'Bundesliga', 'SC Freiburg'], ['Hamburger SV', 'Bundesliga', 'Hamburg', 'HSV'], ['Heidenheim', 'Bundesliga', 'FC Heidenheim'],
    ['Hoffenheim', 'Bundesliga', 'TSG Hoffenheim'], ['FC Koln', 'Bundesliga', 'Köln', 'Koln', '1. FC Köln', 'Cologne'], ['Mainz 05', 'Bundesliga', 'Mainz', 'FSV Mainz 05'],
    ['RB Leipzig', 'Bundesliga', 'Leipzig', 'Red Bull Leipzig'], ['St. Pauli', 'Bundesliga', 'St Pauli', 'FC St. Pauli'], ['VfB Stuttgart', 'Bundesliga', 'Stuttgart'],
    ['Werder Bremen', 'Bundesliga', 'Bremen'], ['VfL Wolfsburg', 'Bundesliga', 'Wolfsburg'],
    // Ligue 1
    ['Angers', 'Ligue 1'], ['Auxerre', 'Ligue 1'], ['Brest', 'Ligue 1', 'Stade Brestois', 'Stade Brestois 29'], ['Le Havre', 'Ligue 1'], ['Lens', 'Ligue 1', 'RC Lens'], ['Lille', 'Ligue 1', 'LOSC Lille'],
    ['Lorient', 'Ligue 1'], ['Lyon', 'Ligue 1', 'Olympique Lyonnais', 'Olympique Lyon'], ['Marseille', 'Ligue 1', 'Olympique Marseille', 'Olympique de Marseille'],
    ['Metz', 'Ligue 1'], ['Monaco', 'Ligue 1', 'AS Monaco'], ['Nantes', 'Ligue 1'], ['Nice', 'Ligue 1', 'OGC Nice'], ['Paris FC', 'Ligue 1'],
    ['Paris Saint-Germain', 'Ligue 1', 'PSG', 'Paris SG', 'Paris Saint Germain'], ['Rennes', 'Ligue 1', 'Stade Rennais'], ['Strasbourg', 'Ligue 1', 'RC Strasbourg'], ['Toulouse', 'Ligue 1'],
    // Other regulars in the European cups
    ['Benfica', 'Primeira Liga', 'SL Benfica'], ['Porto', 'Primeira Liga', 'FC Porto'], ['Sporting CP', 'Primeira Liga', 'Sporting Lisbon', 'Sporting'],
    ['Ajax', 'Eredivisie', 'AFC Ajax'], ['PSV Eindhoven', 'Eredivisie', 'PSV'], ['Feyenoord', 'Eredivisie'],
    ['Celtic', 'Scottish Premiership'], ['Rangers', 'Scottish Premiership', 'Glasgow Rangers'],
    ['Galatasaray', 'Super Lig'], ['Fenerbahce', 'Super Lig', 'Fenerbahçe'], ['Besiktas', 'Super Lig', 'Beşiktaş'],
    ['Club Brugge', 'Belgian Pro League', 'Brugge'], ['Shakhtar Donetsk', 'Ukrainian Premier League', 'Shakhtar'],
    ['Red Bull Salzburg', 'Austrian Bundesliga', 'Salzburg', 'RB Salzburg'], ['Olympiacos', 'Super League Greece', 'Olympiakos'],
    // Chinese Super League
    ['Shanghai Port', 'Chinese Super League', 'Shanghai SIPG'], ['Shanghai Shenhua', 'Chinese Super League'], ['Beijing Guoan', 'Chinese Super League', 'Beijing FC'],
    ['Shandong Taishan', 'Chinese Super League', 'Shandong Luneng'], ['Chengdu Rongcheng', 'Chinese Super League'], ['Zhejiang', 'Chinese Super League', 'Zhejiang FC'],
    ['Tianjin Jinmen Tiger', 'Chinese Super League', 'Tianjin Tigers'], ['Henan', 'Chinese Super League', 'Henan FC', 'Henan Songshan Longmen'],
    ['Wuhan Three Towns', 'Chinese Super League'], ['Changchun Yatai', 'Chinese Super League'], ['Qingdao West Coast', 'Chinese Super League'],
    ['Meizhou Hakka', 'Chinese Super League'], ['Dalian Yingbo', 'Chinese Super League'], ['Shenzhen Peng City', 'Chinese Super League', 'Shenzhen FC'],
    ['Yunnan Yukun', 'Chinese Super League'], ['Qingdao Hainiu', 'Chinese Super League'],
  ],
  Basketball: [
    ['Atlanta Hawks', 'NBA'], ['Boston Celtics', 'NBA'], ['Brooklyn Nets', 'NBA'], ['Charlotte Hornets', 'NBA'], ['Chicago Bulls', 'NBA'],
    ['Cleveland Cavaliers', 'NBA'], ['Dallas Mavericks', 'NBA'], ['Denver Nuggets', 'NBA'], ['Detroit Pistons', 'NBA'], ['Golden State Warriors', 'NBA'],
    ['Houston Rockets', 'NBA'], ['Indiana Pacers', 'NBA'], ['Los Angeles Clippers', 'NBA', 'LA Clippers'], ['Los Angeles Lakers', 'NBA', 'LA Lakers'],
    ['Memphis Grizzlies', 'NBA'], ['Miami Heat', 'NBA'], ['Milwaukee Bucks', 'NBA'], ['Minnesota Timberwolves', 'NBA'], ['New Orleans Pelicans', 'NBA'],
    ['New York Knicks', 'NBA'], ['Oklahoma City Thunder', 'NBA', 'OKC Thunder'], ['Orlando Magic', 'NBA'], ['Philadelphia 76ers', 'NBA', 'Philadelphia Sixers'],
    ['Phoenix Suns', 'NBA'], ['Portland Trail Blazers', 'NBA'], ['Sacramento Kings', 'NBA'], ['San Antonio Spurs', 'NBA'],
    ['Toronto Raptors', 'NBA'], ['Utah Jazz', 'NBA'], ['Washington Wizards', 'NBA'],
  ],
};

// [TheSportsDB league id, our name, sport, ...aliases]
const LEAGUES = [
  [4328, 'Premier League', 'Soccer', 'English Premier League', 'EPL', '英超'],
  [4335, 'La Liga', 'Soccer', 'Spanish La Liga', 'LaLiga', 'Primera Division', '西甲'],
  [4332, 'Serie A', 'Soccer', 'Italian Serie A', '意甲'],
  [4331, 'Bundesliga', 'Soccer', 'German Bundesliga', '德甲'],
  [4334, 'Ligue 1', 'Soccer', 'French Ligue 1', '法甲'],
  [4480, 'Champions League', 'Soccer', 'UEFA Champions League', 'UCL', '欧冠', '欧洲冠军联赛'],
  [4481, 'Europa League', 'Soccer', 'UEFA Europa League', 'UEL', '欧联', '欧联杯'],
  [4359, 'Chinese Super League', 'Soccer', 'CSL', 'China Super League', '中超'],
  [4387, 'NBA', 'Basketball', 'National Basketball Association'],
  [4482, 'FA Cup', 'Soccer', 'The FA Cup', 'Emirates FA Cup', '足总杯'],
];

// Names TheSportsDB knows a team by when ours finds nothing
const SEARCH = { Lille: 'Lille OSC', 'Hamburger SV': 'Hamburg', 'Paris Saint-Germain': 'Paris Saint Germain', 'Nottingham Forest': 'Nottingham Forest FC', Zhejiang: 'Zhejiang Professional' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
let last = 0;
async function api(pathname, params) {
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await axios.get(`${BASE}/${pathname}`, { params, timeout: 20000, validateStatus: () => true });
      if (res.status === 200 && typeof res.data === 'object') return res.data;
    } catch { /* network hiccup: wait and try again */ }
    await sleep(8000 * (attempt + 1));
    last = Date.now();
  }
  return null;
}

async function download(url, file) {
  let res;
  try { res = await axios.get(`${url}/tiny`, { responseType: 'arraybuffer', timeout: 25000, validateStatus: () => true }); } catch { return false; }
  if (res.status !== 200 || !res.data.length || !String(res.headers['content-type'] || '').startsWith('image/')) return false;
  fs.writeFileSync(file, res.data);
  return true;
}

(async () => {
  const refresh = process.argv.includes('--refresh');
  fs.mkdirSync(path.join(OUT, 'team'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'league'), { recursive: true });
  const index = fs.existsSync(INDEX) && !refresh ? JSON.parse(fs.readFileSync(INDEX, 'utf8')) : { teams: [], leagues: [] };
  const haveTeam = new Set(index.teams.map((t) => t.slug));
  const haveLeague = new Set(index.leagues.map((l) => l.slug));
  const save = () => fs.writeFileSync(INDEX, JSON.stringify(index));
  const missing = [];

  for (const [id, name, sport, ...aliases] of LEAGUES) {
    const s = slug(name);
    if (haveLeague.has(s)) continue;
    const data = await api('lookupleague.php', { id });
    const l = data && data.leagues && data.leagues[0];
    if (!l || !l.strBadge) { missing.push(`league ${name}`); continue; }
    if (await download(l.strBadge, path.join(OUT, 'league', `${s}.png`))) {
      index.leagues.push({ slug: s, name, sport, aliases: [...new Set([l.strLeague, ...aliases].filter(Boolean))] });
      save();
      console.log('league', name);
    } else missing.push(`league ${name} (download)`);
  }

  for (const [sport, list] of Object.entries(TEAMS)) {
    for (const [name, league, ...aliases] of list) {
      const s = slug(name);
      if (haveTeam.has(s)) continue;
      const data = await api('searchteams.php', { t: SEARCH[name] || name });
      const teams = (data && data.teams || []).filter((t) => t.strSport === sport && t.strBadge);
      const t = teams.find((x) => slug(x.strTeam) === s) || teams[0];
      if (!t) { missing.push(`team ${name}`); continue; }
      if (await download(t.strBadge, path.join(OUT, 'team', `${s}.png`))) {
        const alt = String(t.strTeamAlternate || '').split(',').map((x) => x.trim()).filter(Boolean);
        index.teams.push({ slug: s, name, sport, league, aliases: [...new Set([t.strTeam, ...alt, ...aliases].filter((x) => x && x !== name))] });
        save();
        console.log('team', name, '->', t.strTeam);
      } else missing.push(`team ${name} (download)`);
    }
  }
  console.log(`\n${index.teams.length} teams, ${index.leagues.length} leagues`);
  if (missing.length) console.log('Missing:', missing.join('; '));
})();
