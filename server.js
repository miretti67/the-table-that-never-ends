// The Table That Never Ends — a weird-uncle agent that lives on a Fly.io Sprite.
// Single dependency-free Node server: static frontend + JSON API + on-disk ledgers.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const llm = require('./llm');

const PORT = Number(process.env.PORT || 8080);
const CONTENT_DIR = process.env.CONTENT_DIR || path.join(__dirname, 'content');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const OFFSTAGE_MINUTES = Number(process.env.OFFSTAGE_MINUTES || 45);
for (const d of ['tables', 'ledger']) fs.mkdirSync(path.join(DATA_DIR, d), { recursive: true });

// ---------- content ----------
const readJson = (p, fallback = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } };
const airport = readJson(path.join(CONTENT_DIR, 'airport.json'));
const eventsDeck = readJson(path.join(CONTENT_DIR, 'events.json'), { events: [] }).events;
const template = readJson(path.join(CONTENT_DIR, 'template.json'));

// The 10 most populous countries per continent (matches pinecone's scoring map).
const WORLD = {
  Africa: ['Nigeria', 'Ethiopia', 'Egypt', 'Democratic Republic of the Congo', 'Tanzania', 'South Africa', 'Kenya', 'Uganda', 'Sudan', 'Algeria'],
  Asia: ['India', 'China', 'Indonesia', 'Pakistan', 'Bangladesh', 'Japan', 'Philippines', 'Vietnam', 'Iran', 'Turkey'],
  Europe: ['Russia', 'Germany', 'United Kingdom', 'France', 'Italy', 'Spain', 'Poland', 'Ukraine', 'Romania', 'Netherlands'],
  'North America': ['United States', 'Mexico', 'Canada', 'Guatemala', 'Haiti', 'Honduras', 'Cuba', 'Dominican Republic', 'Nicaragua', 'El Salvador'],
  'South America': ['Brazil', 'Colombia', 'Argentina', 'Peru', 'Venezuela', 'Chile', 'Ecuador', 'Bolivia', 'Paraguay', 'Uruguay'],
  Oceania: ['Australia', 'Papua New Guinea', 'New Zealand', 'Fiji', 'Solomon Islands', 'Vanuatu', 'Samoa', 'Kiribati', 'Micronesia', 'Tonga'],
};
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const COUNTRIES = {};
for (const [continent, names] of Object.entries(WORLD)) for (const name of names) COUNTRIES[slugify(name)] = { slug: slugify(name), name, continent, tier: 'light' };
// pinecone's index.json is the source of truth for which countries are in each pool and their tier
// (demo / polished / light). Re-read it on every stamp so new sheets show up without a restart.
function refreshWorld() {
  const idx = readJson(path.join(CONTENT_DIR, 'index.json'));
  if (!idx?.continents) return;
  for (const [continent, list] of Object.entries(idx.continents)) {
    if (!WORLD[continent]) WORLD[continent] = [];
    for (const e of list || []) {
      const slug = e.slug || slugify(e.name);
      if (!WORLD[continent].some((n) => slugify(n) === slug)) WORLD[continent].push(e.name);
      COUNTRIES[slug] = { ...(COUNTRIES[slug] || {}), slug, name: e.name, continent, tier: e.tier || (e.isDemoTable ? 'demo' : COUNTRIES[slug]?.tier || 'light'), file: e.file };
    }
  }
}
refreshWorld();

function loadTable(slug) {
  const f = COUNTRIES[slug]?.file;
  return (f && readJson(path.join(CONTENT_DIR, f))) || readJson(path.join(CONTENT_DIR, `${slug}.json`)) || readJson(path.join(DATA_DIR, 'tables', `${slug}.json`));
}

// ---------- ledger (the never-ending part) ----------
const ledgerPath = (slug) => path.join(DATA_DIR, 'ledger', `${slug}.json`);
const getLedger = (slug) => readJson(ledgerPath(slug), { slug, guests: [], happenings: [] });
function saveLedger(slug, l) { fs.writeFileSync(ledgerPath(slug), JSON.stringify(l, null, 2)); }
function allLedgers() {
  return fs.readdirSync(path.join(DATA_DIR, 'ledger')).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(DATA_DIR, 'ledger', f))).filter(Boolean);
}
function crossTableGossip(slug) {
  const others = allLedgers().filter((l) => l.slug !== slug && l.guests.length);
  if (!others.length) return null;
  const l = others[Math.floor(Math.random() * others.length)];
  const g = l.guests[l.guests.length - 1];
  return { country: COUNTRIES[l.slug]?.name || l.slug, guest: g.name, fate: g.fate, gossip: g.gossipForNextGuest };
}

// ---------- guests (returning visitors) ----------
fs.mkdirSync(path.join(DATA_DIR, 'guests'), { recursive: true });
const guestPath = (id) => path.join(DATA_DIR, 'guests', `${id}.json`);
const getGuest = (id) => (/^[\w-]{6,40}$/.test(id || '') ? readJson(guestPath(id)) : null);
function saveGuest(id, fn) { const g = fn(getGuest(id) || { visits: [] }); fs.writeFileSync(guestPath(id), JSON.stringify(g, null, 2)); return g; }
function timeline(slug, limit = 30) {
  const l = getLedger(slug);
  return [...l.guests.map((g) => ({ kind: 'guest', at: g.at, text: `${g.name} (${g.role}) came to dinner. ${g.verdict}`, fate: g.fate, stamp: g.stamp })),
    ...l.happenings.map((h) => ({ kind: 'happening', at: h.at, text: h.text }))].sort((a, b) => a.at.localeCompare(b.at)).slice(-limit);
}

// ---------- airport scoring ----------
function scoreCountries(answers, customFood, customDrama) {
  const scores = {};
  const add = (w) => { for (const [k, v] of Object.entries(w || {})) if (COUNTRIES[k]) scores[k] = (scores[k] || 0) + v; };
  const q = Object.fromEntries(airport.questions.map((x) => [x.id, x]));
  for (const qid of ['comfort_food', 'handle_drama']) {
    const a = q[qid].answers.find((x) => x.id === answers[qid]);
    if (a) add(a.weights);
  }
  if (customFood) {
    const t = customFood.toLowerCase();
    let hit = false;
    for (const k of airport.scoring.customFoodKeywords) if (t.includes(k.keyword)) { add(k.weights); hit = true; }
    if (!hit) {
      const words = t.split(/\W+/).filter((w) => w.length >= 4);
      for (const slug of Object.keys(COUNTRIES)) {
        const tb = loadTable(slug);
        if (tb && words.some((w) => JSON.stringify(tb.dishes || []).toLowerCase().includes(w))) add({ [slug]: 1 });
      }
    }
  }
  if (customDrama) {
    const t = customDrama.toLowerCase();
    for (const k of airport.scoring.customDramaKeywords || []) if (t.includes(k.keyword)) { add(q.handle_drama.answers.find((x) => x.id === k.useAnswerId)?.weights); break; }
  }
  return scores;
}
const pickMax = (entries) => {
  const max = Math.max(...entries.map((e) => e[1]));
  const tied = entries.filter((e) => e[1] === max);
  return tied[Math.floor(Math.random() * tied.length)][0];
};
function pickCountry(scores, continent) {
  let cont = continent && WORLD[continent] ? continent : null;
  if (!cont) {
    const totals = Object.keys(WORLD).map((c) => [c, WORLD[c].reduce((s, n) => s + (scores[slugify(n)] || 0), 0)]);
    cont = pickMax(totals);
  }
  return pickMax(WORLD[cont].map((n) => [slugify(n), scores[slugify(n)] || 0]));
}

// ---------- table generation for countries without a hand-written sheet ----------
const generating = new Map();
async function ensureTable(slug) {
  const t = loadTable(slug);
  if (t) return t;
  if (generating.has(slug)) return generating.get(slug);
  const p = (async () => {
    const c = COUNTRIES[slug];
    const tpl = JSON.stringify(template);
    const sys = `You write culture sheets for a dinner-party game. Write one JSON object for ONE family in ${c.name} (${c.continent}) at their most important family holiday meal. Follow this schema exactly (same keys, same 5 familyRoles ids in order: elder, host, cousin, inlaw, kid; same 4 bigMoments ids in order: seating, toast, secret, dessert, each with exactly 3 choices). Drop every _comment field. Be specific and real: real dishes, real kinship words, real manners, names that fit. Warm and funny, never stereotyped or mocking; tease people, not the country. weirdUncle is a local face of the same Weird Uncle (honorific = what the family calls him, e.g. 'Tío Rolo'; use that same name inside bigMoments) who visits every table and keeps a ledger. Keep each persona, secret and voiceNotes to 1-2 sentences. Give 5-7 dishes and 3 openingLines per role. bigMoments: each prompt is 2-3 full sentences of scene (in English) ending with a short quoted line from the weird uncle; each of the 3 choices is something THE GUEST can do, written in English as an imperative action of 10-25 words naming relatives (e.g. 'Greet the grandmother first, then sit beside her and let her inspect you.'). Never write choices as lines spoken by relatives. Write in English with natural local words sprinkled in. Schema: ${tpl}`;
    const out = await llm.chatJson([{ role: 'system', content: sys }, { role: 'user', content: `slug: ${slug}, name: ${c.name}, continent: ${c.continent}. JSON only.` }], { maxTokens: 4500, temperature: 0.8, timeoutMs: 60000 });
    const table = normaliseTable(out, c);
    fs.writeFileSync(path.join(DATA_DIR, 'tables', `${slug}.json`), JSON.stringify(table, null, 2));
    return table;
  })().finally(() => generating.delete(slug));
  generating.set(slug, p);
  return p;
}
function normaliseTable(t, c) {
  t = t && typeof t === 'object' ? t : {};
  const ids = ['elder', 'host', 'cousin', 'inlaw', 'kid'];
  const defaults = { elder: ['The Elder', 'Grandmother', 78], host: ['The Host', 'Auntie', 52], cousin: ['The Cousin Back from Abroad', 'Cousin', 27], inlaw: ['The New In-Law', 'The in-law', 30], kid: ['The Kid', 'The kid', 10] };
  const roles = Array.isArray(t.familyRoles) ? t.familyRoles : [];
  t.familyRoles = ids.map((id, i) => {
    const r = roles.find((x) => x && x.id === id) || roles[i] || {};
    return { id, title: r.title || defaults[id][0], suggestedName: r.suggestedName || defaults[id][1], age: r.age || defaults[id][2], persona: r.persona || '', secret: r.secret || '', voiceNotes: r.voiceNotes || '', openingLines: (r.openingLines || []).filter(Boolean) };
  });
  t.slug = c.slug; t.name = c.name; t.continent = c.continent; t.generated = true;
  t.holiday = t.holiday || { name: 'the family holiday', localName: '', when: '', summary: '' };
  t.dishes = Array.isArray(t.dishes) && t.dishes.length ? t.dishes : [{ name: 'the family dish', notes: '' }];
  t.weirdUncle = t.weirdUncle || {};
  t.weirdUncle.localName = t.weirdUncle.localName || 'Uncle B'; t.weirdUncle.honorific = t.weirdUncle.honorific || t.weirdUncle.localName;
  const beats = ['seating', 'toast', 'secret', 'dessert'];
  const bm = Array.isArray(t.bigMoments) ? t.bigMoments : [];
  const fallbackPrompts = {
    seating: `${t.weirdUncle.honorific} taps your passport, then the back of a chair. "Sit. Choose carefully. Every seat here has a story."`,
    toast: `${t.weirdUncle.honorific} lifts a glass. "We toast the family, then we toast the rumours. You first."`,
    secret: 'The kid starts a sentence with "But I thought—" and the whole table goes quiet.',
    dessert: `Dessert arrives and nobody touches it. ${t.weirdUncle.honorific} uncaps his pen. "Pick a side, or make peace."`,
  };
  t.bigMoments = beats.map((id, i) => {
    const b = bm.find((x) => x && x.id === id) || bm[i] || {};
    const choices = (b.choices || []).filter(Boolean).slice(0, 3);
    return { id, beat: b.beat || id, prompt: b.prompt || fallbackPrompts[id], choices: choices.length >= 2 ? choices : ['Keep the peace.', 'Tell the truth.', 'Make a joke and pass the food.'], saySomethingElse: true };
  });
  t.llmNotes = t.llmNotes || {};
  return t;
}

// ---------- prompts ----------
const SPEAKERS = ['uncle', 'elder', 'host', 'cousin', 'inlaw', 'kid'];
function cast(table) {
  const c = { uncle: { name: table.weirdUncle.honorific || table.weirdUncle.localName, title: 'The Weird Uncle (host of every table)' } };
  for (const r of table.familyRoles) c[r.id] = { name: r.suggestedName, title: r.title, age: r.age, intro: clip(r.persona, 120) };
  c.uncle.intro = clip(table.weirdUncle.howHeShowsUp, 120);
  return c;
}
const clip = (s, n) => (s && s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s || '');
function tableCard(t) {
  const roles = t.familyRoles.map((r) => `- ${r.id} = ${r.suggestedName} (${r.title}, ${r.age}): ${clip(r.persona, 220)} SECRET: ${clip(r.secret, 160)} VOICE: ${clip(r.voiceNotes, 160)}`).join('\n');
  const u = t.weirdUncle;
  return `TABLE: ${t.name} — ${t.holiday.name}${t.holiday.localName && t.holiday.localName !== t.holiday.name ? ` (${t.holiday.localName})` : ''}.
PLACE: ${clip(t.setting?.place ? `${t.setting.place}. ${t.setting.sensory}` : t.holiday.summary, 380)}
FOOD: ${t.dishes.slice(0, 6).map((d) => d.name).join(', ')}.
KIN WORDS: ${clip(JSON.stringify(t.kinshipTerms?.terms || {}), 220)}
MANNERS: ${clip((t.greetingsAndManners || []).join(' '), 260)}
DRAMA: ${clip((t.typicalDrama || []).join(' | '), 300)}
FAMILY:
${roles}
- uncle = ${u.honorific} (the Weird Uncle): ${clip(u.howHeShowsUp, 220)} ROAST: ${clip(u.roastStyle, 180)} He keeps a black ledger of every guest who ever sat here, at every table in the world.
LANGUAGE: ${clip(t.llmNotes.language, 260)}
TONE: ${clip(t.llmNotes.tone, 160)}
FILTER: ${clip(t.llmNotes.contentFilter, 300)}`;
}
function passportCard(s) {
  const p = s.passport;
  return `THE GUEST: "${s.name}". Role: ${p.roleText}. Feels like (a vibe, not a number; never state an age): ${p.ageText}. Carry-on secret (only revealed in the secret beat or if they bring it up): ${p.secretText}. Family gossip this year: ${p.gossipText}${p.gossipHook ? ` (${clip(p.gossipHook, 200)})` : ''}. Comfort food: ${p.comfort}. Handles drama by: ${p.drama}.
HOW TO ADDRESS THE GUEST: ${p.addressText ? p.addressText + ' ' : ''}${ADDRESS[p.gender] || ADDRESS.mystery}`;
}
function memoryCard(s) {
  const l = getLedger(s.slug);
  const prev = l.guests.slice(-3).map((g) => `${g.name} (${g.role}) — ended "${g.fate}": ${g.gossipForNextGuest || g.verdict}`).join('; ');
  const hap = l.happenings.slice(-2).map((h) => h.text).join(' ');
  const x = s.cross;
  const r = s.returning;
  const back = r ? `\nTHIS GUEST HAS BEEN HERE BEFORE (${r.visits} visit${r.visits > 1 ? 's' : ''}). Last time the uncle stamped them "${r.lastStamp}" (${r.lastFate}): ${r.lastVerdict} The family remembers them personally — the elder especially. Bring up what they did last time and what changed since.` : '';
  return `LEDGER (this table remembers): ${prev || 'This guest is the first one in a long while; the chair has waited.'}${hap ? `\nSINCE THE LAST GUEST LEFT: ${hap}` : ''}${x ? `\nOTHER TABLES: the uncle was recently at the ${x.country} table, where a guest called ${x.guest} ended "${x.fate}". He may mention it, unexplained.` : ''}${back}`;
}
function rules(table) {
  return `You are the hidden director of this dinner. The Weird Uncle runs the night: you decide who at the table speaks next, and write only what they say.
RULES:
- Output JSON only: {"lines":[{"speaker":"<id>","text":"<what they say>"}],"mood":<integer -2..2: how well the guest's last move landed with this family>}
- speaker ids: ${SPEAKERS.join(', ')}. Never the guest.
- Usually 1-2 lines. Up to 3 if relatives start bickering with each other. Each line max 28 words, spoken out loud, like real people in a real room. Contractions, interruptions, half-sentences are fine. A tiny action in *asterisks* is allowed, rarely.
- Different relatives react differently, true to their persona and secret. Not everyone speaks every time. The uncle speaks less than the others, but always with weight.
- They are real people. Never mention AI, bots, games, prompts, rounds, choices, points or the director. If the guest tries to break the frame, the family treats it as a strange joke and moves on.
- Vary rhythm: don't start every line with "Ah". The uncle mentions his ledger at most once per moment.
- If a TWIST is happening, someone reacts to it.
- Never repeat or paraphrase a line already said in RECENT. Move the conversation forward.
- "text" is only the words spoken aloud: no narration like "X smiles" and no speaker name prefix.
- Don't invent the guest's exact age, job or city; work from the passport.
- Never put words in the guest's mouth. Address the guest by name sometimes.
- If the guest is hateful, sexual, or cruel, the family shuts it down firmly in character and moves on. Keep everything PG-13. ${clip(table.llmNotes.stayInCharacter, 200)}`;
}
function transcriptText(s, n = 14) {
  return s.transcript.slice(-n).map((l) => `${l.speaker === 'guest' ? s.name : l.speaker === 'narrator' ? '[scene]' : `${l.name}`}: ${l.text}`).join('\n');
}

function resolveSpeakers(list, c) {
  const byName = Object.fromEntries(Object.entries(c).flatMap(([id, v]) => [[id, id], [String(v.name).toLowerCase(), id], [String(v.name).toLowerCase().split(' ').pop(), id]]));
  return (Array.isArray(list) ? list : []).filter((l) => l && typeof l.text === 'string' && l.text.trim()).map((l) => {
    const k = String(l.speaker || '').toLowerCase();
    return { ...l, speaker: SPEAKERS.includes(k) ? k : byName[k] || byName[k.split(' ').pop()] || null };
  }).filter((l) => l.speaker);
}
async function direct(s, instruction, { maxTokens = 450 } = {}) {
  const table = s.table;
  const beat = table.bigMoments[s.beatIdx];
  const ev = s.events[beat?.id];
  const sys = `${rules(table)}\n\n${tableCard(table)}\n\n${passportCard(s)}\n\n${memoryCard(s)}`;
  const user = `CURRENT MOMENT: ${beat ? `${beat.beat} — ${clip(beat.prompt, 300)}` : 'goodbyes'}${ev ? `\nTWIST HAPPENING NOW: ${ev.name}: ${clip(ev.howItPlays, 220)} ${clip(ev.localNote, 220)}` : ''}\nRECENT:\n${transcriptText(s) || '(nothing yet)'}\n\nDIRECTION: ${instruction}`;
  const out = await llm.chatJson([{ role: 'system', content: sys }, { role: 'user', content: user }], { maxTokens });
  const c = cast(table);
  let lines = resolveSpeakers(out?.lines, c).slice(0, 3).map((l) => ({ speaker: l.speaker, name: c[l.speaker].name, text: sanitize(l.text) }));
  if (!lines.length) lines = mockLines(s);
  const mood = Math.max(-2, Math.min(2, Number(out?.mood) || 0));
  return { lines, mood };
}
function sanitize(t) {
  return t.replace(/\b(as an ai|language model|chatbot)\b/gi, '…').replace(/\s+/g, ' ').trim().slice(0, 320);
}
function mockLines(s) {
  const t = s.table; const c = cast(t);
  const r = t.familyRoles[Math.floor(Math.random() * 5)];
  const line = (r.openingLines || [])[Math.floor(Math.random() * (r.openingLines?.length || 1))] || `Sit, ${s.name}. Eat first, explain later.`;
  return [{ speaker: r.id, name: c[r.id].name, text: line }];
}

// ---------- sessions ----------
const sessions = new Map();
const newId = () => crypto.randomBytes(9).toString('base64url');
// Airport questions in airport.json flow order. The passport-photo / gender step comes from
// airport.json when pinecone's version is there; otherwise we inject a fallback as step 1.
const FALLBACK_PHOTO = {
  id: 'photo', sets: 'gender', type: 'photo', prompt: 'Photo for the passport. Stand still.', officerNote: 'The family will go by the photo. Choose the one that is you.',
  allowCustom: false,
  answers: [
    { id: 'man', label: 'Man', silhouette: 'man', gender: 'man' },
    { id: 'woman', label: 'Woman', silhouette: 'woman', gender: 'woman' },
    { id: 'mystery', label: 'Mystery shadow', silhouette: 'mystery', gender: 'mystery' },
  ],
};
// pinecone's sheet calls this step `address` (sets: "address"); older/other versions may call it photo/gender.
const isPhotoQ = (q) => q && (['gender', 'address'].includes(q.sets) || q.type === 'photo' || /photo|gender|address/i.test(q.id));
// Gendered silhouettes only when the sheet asks for them; pinecone's current sheet says one plain silhouette for everyone.
const genderedArt = (q) => !!q && (q.type === 'photo' || q.passportPhoto?.genderedArt === true);
function airportQuestions() {
  const a = readJson(path.join(CONTENT_DIR, 'airport.json')) || airport;
  let qs = (a.questions || []).filter((q) => Array.isArray(q.answers) && q.answers.length);
  const flow = a.flow || [];
  qs.sort((x, y) => ((flow.indexOf(x.id) + 1 || 99) - (flow.indexOf(y.id) + 1 || 99)) || (x.order || 0) - (y.order || 0));
  if (!qs.some(isPhotoQ)) qs = [FALLBACK_PHOTO, ...qs];
  return { a, qs };
}
// man | woman | mystery, from whatever shape the photo answer has
function genderOf(ans, custom) {
  if (custom) return /\b(wom[ae]n|female|girl|she|lady|her)\b/i.test(custom) ? 'woman' : /\b(m[ae]n|male|boy|he|him|guy)\b/i.test(custom) ? 'man' : 'mystery';
  if (!ans) return 'mystery';
  const t = [ans.silhouette, ans.gender, ans.setsValue, ans.id, ans.label].filter(Boolean).join(' ').toLowerCase();
  if (/wom[ae]n|female|girl|\bshe\b|daughter|niece/.test(t)) return 'woman';
  if (/\bm[ae]n\b|male|\bboy\b|\bhe\b|\bson\b|nephew/.test(t)) return 'man';
  return 'mystery';
}
const ADDRESS = {
  man: 'The guest is a man (he/him). Relatives use male kin words for him: nephew, son, son-in-law, brother, "my brother", "my son", "young man" — in the table\'s own language where natural.',
  woman: 'The guest is a woman (she/her). Relatives use female kin words for her: niece, daughter, daughter-in-law, sister, "my sister", "my daughter", "young lady" — in the table\'s own language where natural.',
  mystery: 'The guest\'s passport photo is a mystery shadow. Relatives are not sure if the guest is a man or a woman and may guess differently or bicker about it (warmly, never crudely, never mocking). Until the guest says, use neutral words: "my dear", "my child", "this one", cousin, in-law, they/them.',
};
function answerText(qid, aid) {
  const q = airportQuestions().qs.find((x) => x.id === qid);
  const a = q?.answers.find((x) => x.id === aid);
  return a ? { label: a.label, long: a[q.sets] || a.label } : { label: aid || '—', long: aid || '' };
}
function drawEvents(table) {
  const n = [0, 1, 1, 2][Math.floor(Math.random() * 4)];
  const deck = [...eventsDeck].sort(() => Math.random() - 0.5).slice(0, n);
  const out = {}; const beats = ['seating', 'toast', 'secret', 'dessert'];
  for (const e of deck) {
    const ok = beats.filter((b) => (e.when || []).includes(b) || (e.when || []).includes('anytime')).filter((b) => !out[b]);
    if (!ok.length) continue;
    const b = ok[Math.floor(Math.random() * ok.length)];
    out[b] = { id: e.id, name: e.name, hook: e.hook, howItPlays: e.howItPlays, localNote: table.slug === 'nigeria' ? e.nigeriaNotes : e.cultureNotes?.[table.continent], choices: e.sampleChoices };
  }
  return out;
}
function publicTable(t) {
  return {
    slug: t.slug, name: t.name, continent: t.continent, tier: COUNTRIES[t.slug]?.tier || 'light', holiday: t.holiday, generated: !!t.generated,
    place: t.setting?.place || '', dishes: t.dishes.slice(0, 6).map((d) => d.name),
    cast: cast(t), seats: ['elder', 'host', 'cousin', 'inlaw', 'kid'],
  };
}
function beatPayload(s) {
  const b = s.table.bigMoments[s.beatIdx];
  if (!b) return null;
  return { index: s.beatIdx, total: s.table.bigMoments.length, id: b.id, title: b.beat, prompt: b.prompt, choices: b.choices.slice(0, 3), event: s.events[b.id] ? { name: s.events[b.id].name, hook: s.events[b.id].hook } : null };
}

// ---------- API ----------
const api = {
  'GET /api/airport': () => {
    const { a, qs } = airportQuestions();
    return { officer: a.officer, setting: a.setting, continents: Object.keys(WORLD),
      questions: qs.map((q) => ({ id: q.id, prompt: q.prompt, note: q.officerNote, photo: isPhotoQ(q) && genderedArt(q), allowCustom: !!q.allowCustom, customLabel: q.customLabel, customPrompt: q.customPrompt,
        answers: q.answers.map((x) => ({ id: x.id, label: x.label, silhouette: isPhotoQ(q) && genderedArt(q) ? genderOf(x) : undefined })) })) };
  },

  'POST /api/stamp': async (b) => {
    refreshWorld();
    const answers = b.answers || {};
    const customs = { ...(b.customs || {}) };
    if (b.customFood) customs.comfort_food = b.customFood;
    if (b.customDrama) customs.handle_drama = b.customDrama;
    const name = clip(String(b.name || 'Guest').replace(/[<>]/g, '').trim() || 'Guest', 24);
    let slug = COUNTRIES[b.forceCountry] ? b.forceCountry : null;
    const scores = scoreCountries(answers, customs.comfort_food, customs.handle_drama);
    if (!slug) slug = pickCountry(scores, b.continent);
    const c = COUNTRIES[slug];
    const sec = answerText('carry_on', answers.carry_on), role = answerText('family_role', answers.family_role), age = answerText('age_felt', answers.age_felt), gos = answerText('yearly_gossip', answers.yearly_gossip);
    const comfort = customs.comfort_food || answerText('comfort_food', answers.comfort_food).label;
    const drama = customs.handle_drama || answerText('handle_drama', answers.handle_drama).label;
    const photoQ = airportQuestions().qs.find(isPhotoQ);
    const photoAns = photoQ?.answers.find((x) => x.id === answers[photoQ.id]);
    const gender = genderOf(photoAns, customs[photoQ?.id]);
    const gendered = genderedArt(photoQ);
    const genderLabel = customs[photoQ?.id] || (gendered ? { man: 'M', woman: 'F', mystery: '?' }[gender] : photoAns?.label || 'Let them guess');
    const addressText = customs[photoQ?.id] ? `The guest asked to be addressed like this: "${clip(customs[photoQ.id], 80)}". Respect it.` : photoAns?.address || '';
    const photo = gendered ? gender : 'plain';
    const guestId = /^[\w-]{6,40}$/.test(b.guestId || '') ? b.guestId : newId();
    const s = {
      id: newId(), guestId, name, slug, beatIdx: 0, chatInBeat: 0, idle: 0, mood: 0, transcript: [], startedAt: Date.now(), done: false,
      passport: { country: c.name, continent: c.continent, tier: c.tier, role: role.label, roleText: role.long, age: age.label, ageText: age.long, secret: sec.label, secretText: sec.long, gossip: gos.label, gossipKey: answers.yearly_gossip, gossipText: gos.long, comfort, drama, gender, genderLabel, addressText, photo, number: 'TN' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0') },
    };
    sessions.set(s.id, s);
    saveGuest(guestId, (g) => ({ ...g, id: guestId, name, answers, customs, gender, createdAt: g.createdAt || new Date().toISOString(), lastInterviewAt: new Date().toISOString() }));
    ensureTable(slug).catch((e) => console.error('table gen failed', e)); // warm up while the stamp animates
    s.catchUp = catchUp(slug).catch(() => {});
    return { sid: s.id, guestId, passport: s.passport, stampLine: airport.officer.stampLine.replace('{country}', c.name).replace('{continent}', c.continent).replace('{role}', role.label.toLowerCase().replace(/^the /, '')), hasSheet: !!loadTable(slug) };
  },

  // Returning visitor: same passport, same family, and they remember.
  'POST /api/return': async (b) => {
    const g = getGuest(b.guestId);
    const last = g?.visits?.[g.visits.length - 1];
    if (!last) throw httpErr(404, 'no previous visit');
    refreshWorld();
    const s = { ...structuredClone(last.session), id: newId(), guestId: g.id, beatIdx: 0, chatInBeat: 0, idle: 0, mood: 0, transcript: [], startedAt: Date.now(), done: false };
    s.returning = { visits: g.visits.length, lastFate: last.fate, lastStamp: last.stamp, lastVerdict: last.verdict, lastAt: last.at };
    sessions.set(s.id, s);
    s.catchUp = catchUp(s.slug, last.at).catch(() => {});
    const since = timeline(s.slug).filter((e) => e.at > last.at);
    return { sid: s.id, guestId: g.id, name: s.name, passport: s.passport, returning: s.returning, since };
  },
  'GET /api/guest': (b, url) => {
    const g = getGuest(url.searchParams.get('id'));
    if (!g) return { known: false };
    const last = g.visits?.[g.visits.length - 1];
    return { known: true, name: g.name, visits: g.visits?.length || 0, last: last && { country: last.session.passport.country, fate: last.fate, at: last.at } };
  },
  'GET /api/timeline': (b, url) => ({ slug: url.searchParams.get('slug'), events: timeline(url.searchParams.get('slug')) }),

  'POST /api/begin': async (b) => {
    const s = sessions.get(b.sid); if (!s) throw httpErr(404, 'no such guest');
    s.table = await ensureTable(s.slug);
    await Promise.race([s.catchUp, new Promise((r) => setTimeout(r, 4000))]);
    s.passport.gossipHook = s.table.gossipHooks?.[s.passport.gossipKey];
    s.events = drawEvents(s.table);
    s.cross = Math.random() < 0.85 ? crossTableGossip(s.slug) : null;
    const l = getLedger(s.slug);
    const narr = s.table.setting?.sensory || s.table.holiday.summary;
    s.transcript.push({ speaker: 'narrator', text: narr });
    const open = await direct(s, s.returning ? `The guest has come BACK. They walk in again. The elder or the uncle recognises them at once and says something specific about last time; another relative tells them one thing that happened since they left. 2 lines.` : `The guest has just walked in. The uncle roasts them from their passport (role, how old they feel, the gossip; never say a number for their age) in one line, warmly sharp. Then ONE relative greets them in their own way, possibly mentioning the last guest in the ledger or the gossip. 2 lines total.`);
    s.transcript.push(...open.lines);
    return {
      table: publicTable(s.table), narration: narr, lines: open.lines, beat: beatPayload(s), returning: s.returning || null,
      ledger: { count: l.guests.length, last: l.guests.slice(-3).reverse().map((g) => ({ name: g.name, fate: g.fate, role: g.role })), happenings: (s.returning ? l.happenings.filter((h) => h.at > s.returning.lastAt).slice(-3) : l.happenings.slice(-1)).map((h) => h.text) },
    };
  },

  'POST /api/say': async (b) => {
    const s = sessions.get(b.sid); if (!s || !s.table) throw httpErr(404, 'no such guest');
    if (s.done) throw httpErr(400, 'dinner is over');
    const text = clip(String(b.text || '').replace(/[<>]/g, ''), 300).trim();
    const beat = s.table.bigMoments[s.beatIdx];
    const isMove = b.kind === 'choice' || b.kind === 'custom';
    if (!text) throw httpErr(400, 'say something');
    s.transcript.push({ speaker: 'guest', text });
    s.idle = 0;
    if (!isMove) {
      s.chatInBeat++;
      const nudge = s.chatInBeat >= 3 ? ` The uncle should steer the room back toward the moment (${beat.beat}) and press the guest to make their move.` : '';
      const r = await direct(s, `The guest just said that (free conversation, not their big move). React naturally: whoever this would provoke answers. 1-2 lines.${nudge}`);
      s.transcript.push(...r.lines); s.mood += r.mood * 0.5;
      return { lines: r.lines, beat: beatPayload(s), pressing: s.chatInBeat >= 3 };
    }
    // a big move: react, then advance the story
    const last = s.beatIdx === s.table.bigMoments.length - 1;
    const r = await direct(s, `That was the guest's big move for "${beat.beat}". The family reacts for real: 2-3 lines, at least two different people, maybe arguing with each other. ${beat.id === 'secret' ? 'A secret (the guest\'s carry-on, the gossip, or a relative\'s own secret) comes out now.' : ''}${last ? ' The uncle has the final word and closes his ledger.' : ''}`, { maxTokens: 550 });
    s.transcript.push(...r.lines); s.mood += r.mood;
    s.beatIdx++; s.chatInBeat = 0;
    const next = beatPayload(s);
    if (next) s.transcript.push({ speaker: 'narrator', text: next.prompt });
    return { lines: r.lines, beat: next, finished: !next };
  },

  'POST /api/idle': async (b) => {
    const s = sessions.get(b.sid); if (!s || !s.table || s.done) return { lines: [] };
    if (s.idle >= 2) return { lines: [] };
    s.idle++;
    const r = await direct(s, `The guest has gone quiet. Two relatives talk to EACH OTHER (not to the guest) — a little side-argument or gossip true to their personas, maybe about the guest within earshot. 2 lines.`, { maxTokens: 350 });
    s.transcript.push(...r.lines);
    return { lines: r.lines };
  },

  'POST /api/fate': async (b) => {
    const s = sessions.get(b.sid); if (!s || !s.table) throw httpErr(404, 'no such guest');
    if (s.fate) return s.fate;
    const flav = s.table.endingFlavours || {};
    const sys = `You are the Weird Uncle of the ${s.table.name} table (${s.table.weirdUncle.honorific}), closing your ledger on tonight's guest. Decide their fate: "good" (the family claims them), "bad" (they get blamed; they will be doing dishes in every future story), or "strange" (something uncanny: they inherit the ledger, become the next weird uncle, or the airport sends them on). Use the dinner and the mood score (${s.mood.toFixed(1)}, range about -8..8; high leans good, low leans bad, near zero or very odd behaviour leans strange). Flavours: ${clip(JSON.stringify(flav), 700)}
Output JSON only: {"fate":"good|bad|strange","stamp":"<2-4 word stamp text in caps, e.g. CLAIMED BY FAMILY / ON DISH DUTY FOREVER / NEXT WEIRD UNCLE>","verdict":"<the uncle's ledger entry, max 22 words, first person>","farewell":[{"speaker":"<elder|host|cousin|inlaw|kid|uncle>","text":"<max 25 words>"}],"gossipForNextGuest":"<what this family will tell the NEXT guest about ${s.name}, max 25 words>"}. Farewell is 2 lines from 2 different people. PG-13, in character, never mention AI or games.`;
    const out = await llm.chatJson([{ role: 'system', content: sys + '\n\n' + passportCard(s) }, { role: 'user', content: `THE DINNER:\n${transcriptText(s, 40)}` }], { maxTokens: 600 });
    let fate = ['good', 'bad', 'strange'].includes(out?.fate) ? out.fate : (s.mood >= 2 ? 'good' : s.mood <= -2 ? 'bad' : 'strange');
    const c = cast(s.table);
    const defaults = { good: 'CLAIMED BY FAMILY', bad: 'ON DISH DUTY FOREVER', strange: 'NEXT WEIRD UNCLE' };
    const farewell = resolveSpeakers(out?.farewell, c).slice(0, 2).map((l) => ({ speaker: l.speaker, name: c[l.speaker].name, text: sanitize(l.text) }));
    const result = {
      fate, stamp: clip(String(out?.stamp || defaults[fate]).toUpperCase(), 28), verdict: sanitize(out?.verdict || `${s.name}. Sat. Ate. Will be discussed.`),
      farewell: farewell.length ? farewell : mockLines(s), gossipForNextGuest: sanitize(out?.gossipForNextGuest || `Ask us about ${s.name} later.`),
      passport: s.passport, table: publicTable(s.table), minutes: Math.round((Date.now() - s.startedAt) / 6000) / 10,
    };
    const l = getLedger(s.slug);
    l.guests.push({ guestId: s.guestId, returning: !!s.returning, name: s.name, gender: s.passport.gender, role: s.passport.role, age: s.passport.age, fate, stamp: result.stamp, verdict: result.verdict, gossipForNextGuest: result.gossipForNextGuest, at: new Date().toISOString() });
    result.guestNumber = l.guests.length;
    saveLedger(s.slug, l);
    s.fate = result; s.done = true;
    if (s.guestId) saveGuest(s.guestId, (g) => ({ ...g, visits: [...(g.visits || []), { slug: s.slug, at: new Date().toISOString(), fate, stamp: result.stamp, verdict: result.verdict, session: { name: s.name, slug: s.slug, passport: s.passport } }] }));
    result.timeline = timeline(s.slug, 12);
    return result;
  },

  'GET /api/ledger': () => ({ tables: allLedgers().map((l) => ({ slug: l.slug, country: COUNTRIES[l.slug]?.name, guests: l.guests.slice(-10).reverse(), happenings: l.happenings.slice(-5).reverse() })) }),
  'POST /api/offstage': async () => ({ happenings: await offstageTick() }),
  'GET /api/health': () => ({ ok: true, llm: llm.stats(), sheets: Object.keys(COUNTRIES).filter((s) => loadTable(s)).length, countries: Object.keys(COUNTRIES).length, tiers: Object.values(COUNTRIES).reduce((a, c) => ((a[c.tier] = (a[c.tier] || 0) + 1), a), {}), sessions: sessions.size }),
};

// ---------- the family keeps living when you're gone ----------
// Sprites pause when idle, so also catch a table up lazily when a new guest is stamped for it.
async function catchUp(slug, sinceIso) {
  const l = getLedger(slug);
  if (!l.guests.length || llm.isMock) return;
  if (sinceIso) { if (!l.happenings.some((h) => h.at > sinceIso)) await happenAt(l); return; }
  const last = Math.max(new Date(l.guests[l.guests.length - 1].at).getTime(), new Date(l.happenings[l.happenings.length - 1]?.at || 0).getTime());
  if (Date.now() - last < OFFSTAGE_MINUTES * 60000) return;
  await happenAt(l);
}
async function offstageTick() {
  const made = [];
  for (const l of allLedgers().filter((l) => l.guests.length).sort(() => Math.random() - 0.5).slice(0, 3)) { const h = await happenAt(l); if (h) made.push(h); }
  return made;
}
async function happenAt(l) {
  {
    const t = loadTable(l.slug); if (!t) return null;
    const g = l.guests[l.guests.length - 1];
    const x = crossTableGossip(l.slug);
    const out = await llm.chatJson([{ role: 'system', content: `${tableCard(t)}\n\nNobody is visiting this table right now, but the family's life goes on. Write ONE small thing that happened since the last guest, ${g.name} (${g.role}, ended "${g.fate}": ${g.verdict}), left. It can be petty, sweet or uncanny: a seat given away, a rumour that grew, a leftover argued over, the uncle writing something new${x ? `, or news the uncle brought from the ${x.country} table about ${x.guest}` : ''}. Output JSON {"text":"<one sentence, max 30 words, past tense, names the relatives>"}. PG-13.` }, { role: 'user', content: 'What happened?' }], { maxTokens: 200 });
    if (!out?.text) return null;
    const h = { text: sanitize(out.text), at: new Date().toISOString() };
    const fresh = getLedger(l.slug); fresh.happenings.push(h); fresh.happenings = fresh.happenings.slice(-30); saveLedger(l.slug, fresh);
    return { slug: l.slug, ...h };
  }
}
if (OFFSTAGE_MINUTES > 0 && !llm.isMock) setInterval(() => offstageTick().catch(() => {}), OFFSTAGE_MINUTES * 60000).unref();
setInterval(() => { const cut = Date.now() - 3 * 3600e3; for (const [k, s] of sessions) if (s.startedAt < cut) sessions.delete(k); }, 600e3).unref();

// ---------- http ----------
function httpErr(code, msg) { const e = new Error(msg); e.code = code; return e; }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const key = `${req.method} ${url.pathname}`;
  if (api[key]) {
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 20000) break; }
    const t0 = Date.now();
    try {
      const out = await api[key](body ? JSON.parse(body) : {}, url);
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(e.code || 500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: e.message }));
      if (!e.code) console.error(e);
    }
    if (url.pathname !== '/api/health') console.log(`${key} ${Date.now() - t0}ms`);
    return;
  }
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p === '/' || !path.extname(p)) p = '/index.html';
  const file = path.join(PUBLIC_DIR, p);
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(data);
  });
}).listen(PORT, () => console.log(`The Table That Never Ends — :${PORT} — LLM ${JSON.stringify(llm.stats())}`));
