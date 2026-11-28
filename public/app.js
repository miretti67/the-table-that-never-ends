// The Table That Never Ends — frontend (no framework, phone-first)
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const params = new URLSearchParams(location.search);
const FAST = params.has('fast');
const st = { answers: {}, qIdx: 0, mode: 'chat', busy: false, lastAct: Date.now() };
const COLORS = { uncle: '#8e2a2f', elder: '#7a5a1e', host: '#b0532a', cousin: '#2f6f8f', inlaw: '#6b3f8f', kid: '#2f7a4b', guest: '#d8b46a' };
const SEAT_POS = { uncle: [50, 4], elder: [13, 30], host: [87, 30], cousin: [10, 72], inlaw: [90, 72], kid: [30, 93], guest: [70, 93] };

async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  $(id).classList.add('active');
  window.scrollTo(0, 0);
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (t) => esc(t).replace(/\*([^*]+)\*/g, '<span class="em">$1</span>');
async function typeInto(el, text, speed = 16) {
  el.classList.remove('done'); el.textContent = '';
  if (FAST) { el.textContent = text; el.classList.add('done'); return; }
  for (let i = 0; i < text.length; i++) { el.textContent += text[i]; await sleep(speed); }
  el.classList.add('done');
}
function loading(on, text) { $('#loading').classList.toggle('hidden', !on); if (text) $('#loading-text').textContent = text; }

// ---------------- cover ----------------
const prev = JSON.parse(localStorage.getItem('ttne-prev') || 'null');
if (prev) { $('#guest-name').value = prev.name; $('#returning').textContent = `Welcome back, ${prev.name}. The ${prev.country} table still talks about you.`; }
$('#btn-start').onclick = async () => {
  st.name = $('#guest-name').value.trim() || 'Guest';
  st.air = await api('/api/airport');
  st.qs = [...st.air.questions, { id: 'continent', prompt: 'Last one. Which way is your heart pointing tonight?', note: 'The stamp only comes down at the end. Point it, or let it decide.', continent: true }];
  st.qIdx = 0;
  $('#stamps-row').innerHTML = st.qs.map((_, i) => `<span class="mini" id="mini${i}">${i + 1}</span>`).join('');
  show('#s-interview');
  renderQ(true);
};
api('/api/ledger').then((l) => {
  const n = l.tables.reduce((a, t) => a + t.guests.length, 0);
  if (n) $('#cover-stats').textContent = `${n} guest${n > 1 ? 's' : ''} so far across ${l.tables.length} table${l.tables.length > 1 ? 's' : ''}.\nThe ledger is still open.`;
}).catch(() => {});
$('#guest-name').addEventListener('keydown', (e) => e.key === 'Enter' && $('#btn-start').click());

// ---------------- interview ----------------
async function renderQ(first) {
  const q = st.qs[st.qIdx];
  $('#q-count').textContent = `${st.qIdx + 1} / ${st.qs.length}`;
  $('#q-prompt').textContent = q.prompt;
  $('#q-note').textContent = q.note || '';
  $('#q-custom').classList.add('hidden');
  const box = $('#q-answers');
  box.className = q.continent ? 'answers cont-grid' : 'answers';
  if (q.continent) {
    const sub = { Africa: '10 tables', Asia: '10 tables', Europe: '10 tables', 'North America': '10 tables', 'South America': '10 tables', Oceania: '10 tables' };
    box.innerHTML = st.air.continents.map((c, i) => `<button class="answer" data-v="${esc(c)}" style="animation-delay:${i * 40}ms"><b>${esc(c)}</b><small>${sub[c]}</small></button>`).join('') +
      `<button class="answer wide" data-v="" style="animation-delay:260ms"><b>Let the stamp decide</b><small>your answers point somewhere</small></button>`;
  } else {
    box.innerHTML = q.answers.map((a, i) => `<button class="answer" data-v="${a.id}" style="animation-delay:${i * 45}ms"><span class="tick"></span>${esc(a.label)}</button>`).join('') +
      (q.allowCustom ? `<button class="answer custom-btn" data-custom="1" style="animation-delay:${q.answers.length * 45}ms"><span class="tick">✎</span>Say something else</button>` : '');
  }
  box.querySelectorAll('.answer').forEach((b) => b.onclick = () => pick(b, q));
  const line = first ? `${st.air.officer.intro}` : ['Noted.', 'Hm. That tracks.', 'I have seen worse. Not often.', 'The family will love that. Or not.', 'Writing that down in pen.', 'Interesting choice for this time of year.'][st.qIdx % 6];
  typeInto($('#officer-line'), line, 14);
}
async function pick(btn, q) {
  if (btn.dataset.custom) {
    $('#q-custom').classList.remove('hidden');
    const inp = $('#q-custom-input'); inp.placeholder = q.customPrompt || 'Type it'; inp.focus();
    $('#q-custom').onsubmit = (e) => { e.preventDefault(); const v = inp.value.trim(); if (!v) return; if (q.id === 'comfort_food') st.customFood = v; else st.customDrama = v; inp.value = ''; advance(btn); };
    return;
  }
  if (q.continent) st.continent = btn.dataset.v || null; else st.answers[q.id] = btn.dataset.v;
  advance(btn);
}
async function advance(btn) {
  btn.classList.add('picked'); btn.querySelector('.tick') && (btn.querySelector('.tick').textContent = '✓');
  $(`#mini${st.qIdx}`).classList.add('done');
  await sleep(FAST ? 50 : 380);
  st.qIdx++;
  if (st.qIdx < st.qs.length) return renderQ();
  doStamp();
}

// ---------------- passport stamp ----------------
async function doStamp() {
  const body = { name: st.name, answers: st.answers, customFood: st.customFood, customDrama: st.customDrama, continent: st.continent };
  if (params.get('country')) body.forceCountry = params.get('country');
  const r = await api('/api/stamp', body);
  st.sid = r.sid; st.passport = r.passport;
  show('#s-stamp');
  const p = r.passport;
  $('#pp-no').textContent = p.number;
  $('#btn-door').classList.add('hidden');
  $('#big-stamp').classList.remove('slam'); document.querySelectorAll('.ink-dot').forEach((d) => d.remove());
  $('#stamp-line').textContent = '';
  for (const [id, v] of [['#pp-name', st.name], ['#pp-role', p.role], ['#pp-age', p.age], ['#pp-secret', p.secret], ['#pp-gossip', p.gossip]]) await typeInto($(id), v, 18);
  const code = p.country.slice(0, 3).toUpperCase();
  $('#pp-mrz').textContent = `P<${code}<<${st.name.toUpperCase().replace(/\W/g, '<')}<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<`.slice(0, 36) + '\n' + `${p.number}<${code}<<DINNER<ONLY<<<<<<<<<<<<<<<<<<<<<<`.slice(0, 36);
  await sleep(FAST ? 0 : 500);
  $('#st-continent').textContent = p.continent.toUpperCase();
  $('#st-country').textContent = p.country;
  $('#st-country').style.fontSize = p.country.length > 14 ? '20px' : p.country.length > 9 ? '25px' : '';
  const s = $('#big-stamp'); s.classList.add('slam');
  const page = $('#datapage'); page.classList.remove('shake'); void page.offsetWidth; page.classList.add('shake');
  if (navigator.vibrate) navigator.vibrate(40);
  const zone = $('.stamp-zone');
  for (let i = 0; i < 7; i++) { const d = document.createElement('i'); d.className = 'ink-dot'; const sz = 3 + Math.random() * 7; Object.assign(d.style, { width: sz + 'px', height: sz + 'px', left: 25 + Math.random() * 50 + '%', top: 10 + Math.random() * 80 + '%' }); zone.appendChild(d); }
  await sleep(FAST ? 0 : 800);
  await typeInto($('#stamp-line'), r.stampLine, 14);
  $('#btn-door').classList.remove('hidden');
}
$('#btn-door').onclick = async () => {
  loading(true, `The ${st.passport.country} family is setting the table…`);
  try {
    const r = await api('/api/begin', { sid: st.sid });
    st.table = r.table;
    loading(false);
    show('#s-dinner');
    buildRoom(r);
    await addNarr(r.narration);
    if (r.ledger.happenings?.length) await addNarr(`While nobody was visiting: ${r.ledger.happenings[0]}`, 'event');
    await playLines(r.lines);
    await enterBeat(r.beat);
    armIdle();
  } catch (e) { loading(true, 'The door is stuck. ' + e.message); setTimeout(() => loading(false), 2500); }
};

// ---------------- dinner ----------------
function buildRoom(r) {
  const t = r.table;
  $('#d-country').textContent = `${t.name}`;
  $('#d-holiday').textContent = `${(t.holiday.localName || t.holiday.name).toUpperCase()}${t.place ? ' · ' + t.place.toUpperCase() : ''}`;
  $('#dishes').innerHTML = t.dishes.slice(0, 5).map((d) => `<span class="dish">${esc(d.replace(/\s*\(.*?\)/, ''))}</span>`).join('');
  const seats = { ...t.cast, guest: { name: st.name } };
  $('#seats').innerHTML = Object.entries(SEAT_POS).map(([id, [x, y]]) => {
    const p = seats[id]; const nm = (p?.name || id).replace(/\s*\(.*?\)/, '');
    return `<div class="seat ${id}" id="seat-${id}" style="left:${x}%;top:${y}%;--clr:${COLORS[id]}"><div class="plate">${esc(initials(nm))}</div><span class="nm">${esc(id === 'guest' ? 'You' : nm)}</span></div>`;
  }).join('');
  const L = r.ledger;
  $('#ledger-strip').textContent = L.count ? `LEDGER · ${L.count} guest${L.count > 1 ? 's' : ''} before you · last: ${L.last.map((g) => `${g.name} (${g.fate})`).join(', ')}` : 'LEDGER · the chair beside you has been empty a long time';
  $('#chat').innerHTML = '';
}
const initials = (n) => n.replace(/^(Uncle|Aunty|Auntie|Mama|Papa|Grandpa|Grandma|Tía|Tio|Tío|Tia)\s+/i, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
function scrollChat() { const c = $('#chat'); c.scrollTop = c.scrollHeight; }
function addMsg(line) {
  const div = document.createElement('div');
  const who = line.speaker;
  div.className = `msg ${who === 'guest' ? 'guest' : ''}`;
  div.style.setProperty('--clr', COLORS[who] || '#777');
  const nm = (line.name || '').replace(/\s*\(.*?\)/, '');
  div.innerHTML = `<div class="av">${esc(initials(nm || 'Y'))}</div><div class="bubble">${who === 'guest' ? '' : `<span class="who">${esc(nm)}</span>`}${fmt(line.text)}</div>`;
  $('#chat').appendChild(div); scrollChat();
}
async function addNarr(text, kind = '') {
  const div = document.createElement('div'); div.className = `msg narr ${kind}`;
  div.innerHTML = `<div class="bubble">${fmt(text)}</div>`;
  $('#chat').appendChild(div); scrollChat();
  await sleep(FAST ? 50 : Math.min(1800, 500 + text.length * 8));
}
function typing(name, speaker) {
  removeTyping();
  const d = document.createElement('div'); d.className = 'typing'; d.id = 'typing';
  d.innerHTML = `<span class="dots"><i></i><i></i><i></i></span> ${esc(name)} ${name.includes('table') ? '' : 'is typing…'}`;
  $('#chat').appendChild(d); scrollChat();
  document.querySelectorAll('.seat').forEach((s) => s.classList.remove('speaking'));
  if (speaker) $(`#seat-${speaker}`)?.classList.add('speaking');
}
function removeTyping() { $('#typing')?.remove(); }
async function playLines(lines) {
  for (const l of lines) {
    typing((l.name || '').replace(/\s*\(.*?\)/, ''), l.speaker);
    await sleep(FAST ? 80 : Math.min(1500, 450 + l.text.length * 14));
    removeTyping(); addMsg(l);
    await sleep(FAST ? 30 : 250);
  }
  document.querySelectorAll('.seat').forEach((s) => s.classList.remove('speaking'));
}
async function enterBeat(b) {
  st.beat = b;
  if (!b) return;
  const pill = $('#d-round'); pill.textContent = `Round ${b.index + 1} / ${b.total}`; pill.classList.remove('bump'); void pill.offsetWidth; pill.classList.add('bump');
  if (b.index > 0 || true) await addNarr(b.prompt);
  if (b.event) await addNarr(`⚡ ${b.event.hook}`, 'event');
  renderChoices(b);
}
function renderChoices(b, pressing) {
  $('#moment').classList.toggle('pressing', !!pressing);
  $('#moment').classList.remove('collapsed');
  $('#moment-title').textContent = `✶ ${b.title.toUpperCase()} — YOUR MOVE (or just talk)`;
  $('#choices').innerHTML = b.choices.map((c, i) => `<button class="choice" style="animation-delay:${i * 50}ms">${esc(c)}</button>`).join('') + `<button class="choice else">Say something else…</button>`;
  $('#choices').querySelectorAll('.choice').forEach((btn, i) => btn.onclick = () => {
    if (st.busy) return;
    if (btn.classList.contains('else')) { setMode('custom'); return; }
    send(b.choices[i], 'choice');
  });
}
function setMode(m) {
  st.mode = m;
  $('#composer').classList.toggle('move', m === 'custom');
  $('#mode-tag').classList.toggle('hidden', m !== 'custom');
  $('#say').placeholder = m === 'custom' ? `Your move for "${st.beat?.title}"…` : 'Say something to the table…';
  if (m === 'custom') $('#say').focus();
}
$('#composer').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#say').value.trim(); if (!v || st.busy) return;
  $('#say').value = '';
  send(v, st.mode === 'custom' ? 'custom' : 'chat');
};
async function send(text, kind) {
  st.busy = true; st.lastAct = Date.now(); $('#composer').classList.add('busy');
  addMsg({ speaker: 'guest', text });
  if (kind !== 'chat') $('#moment').classList.add('collapsed');
  setMode('chat');
  typing('The table is murmuring…');
  try {
    const r = await api('/api/say', { sid: st.sid, text, kind });
    removeTyping();
    await playLines(r.lines);
    if (r.finished) return finish();
    if (kind !== 'chat') await enterBeat(r.beat);
    else if (r.pressing) renderChoices(r.beat, true);
  } catch (e) { removeTyping(); addNarr('(The room goes quiet for a second. Try again.)'); $('#moment').classList.remove('collapsed'); }
  finally { st.busy = false; st.lastAct = Date.now(); $('#composer').classList.remove('busy'); }
}
function armIdle() {
  clearInterval(st.idleTimer);
  st.idleTimer = setInterval(async () => {
    if (st.busy || st.done || !$('#s-dinner').classList.contains('active')) return;
    if (Date.now() - st.lastAct < 24000) return;
    st.lastAct = Date.now(); st.busy = true;
    try { const r = await api('/api/idle', { sid: st.sid }); await playLines(r.lines); } catch {}
    st.busy = false;
  }, 3000);
}

// ---------------- fate + card ----------------
async function finish() {
  st.done = true; clearInterval(st.idleTimer);
  $('#moment').classList.add('collapsed');
  typing(`${st.table.cast.uncle.name.replace(/\s*\(.*?\)/, '')} is writing in the ledger`, 'uncle');
  const f = await api('/api/fate', { sid: st.sid });
  removeTyping();
  await playLines(f.farewell);
  await sleep(FAST ? 100 : 1200);
  localStorage.setItem('ttne-prev', JSON.stringify({ name: st.name, country: f.passport.country }));
  show('#s-end');
  const titles = { good: 'The family claimed you.', bad: 'You are on dish duty. Forever.', strange: 'Something strange happened at the table.' };
  $('#end-title').textContent = titles[f.fate];
  $('#end-verdict').textContent = `“${f.verdict}” — ${f.table.cast.uncle.name.replace(/\s*\(.*?\)/, '')}`;
  await drawCard(f);
  const fatePhrase = { good: 'claimed me as family', bad: 'put me on dish duty forever', strange: 'did something I cannot explain' }[f.fate];
  $('#btn-share').href = `https://x.com/intent/post?text=${encodeURIComponent(`I got stamped into a ${f.passport.country} ${f.table.holiday.name} dinner and the family ${fatePhrase}. Guest #${f.guestNumber} at a table that never ends. Built on @flydotio Sprites #Hacksgiving`)}`;
  const led = await api('/api/ledger');
  $('#ledger-list').innerHTML = led.tables.map((t) => `<div class="ledger-entry"><b>${esc(t.country)}</b>${t.guests.slice(0, 4).map((g) => `<br>· ${esc(g.name)}, ${esc(g.role)} — <i>${esc(g.stamp || g.fate)}</i>: ${esc(g.gossipForNextGuest || '')}`).join('')}${t.happenings[0] ? `<br><span class="dim">Since then: ${esc(t.happenings[0].text)}</span>` : ''}</div>`).join('') || '<p class="dim">Empty. You are the first.</p>';
}
$('#btn-again').onclick = () => { location.href = location.pathname + location.search; };

function wrap(ctx, text, x, y, maxW, lh, maxLines = 4) {
  const words = text.split(' '); let line = ''; let n = 0;
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { ctx.fillText(line, x, y); y += lh; line = w; if (++n >= maxLines - 1) { /* last line */ } } else line = t;
    if (n >= maxLines) break;
  }
  if (n < maxLines) ctx.fillText(line, x, y);
  return y + lh;
}
async function drawCard(f) {
  await document.fonts.ready;
  const c = $('#card'), x = c.getContext('2d'), W = 1200, H = 675, p = f.passport;
  const fc = { good: '#1f6b3a', bad: '#b3261e', strange: '#5b2a86' }[f.fate];
  x.fillStyle = '#2a0f12'; x.fillRect(0, 0, W, H);
  // page
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#f6eedb'); g.addColorStop(1, '#e6d6b6');
  x.fillStyle = g; roundRect(x, 28, 28, W - 56, H - 56, 22); x.fill();
  // guilloche
  x.save(); roundRect(x, 28, 28, W - 56, H - 56, 22); x.clip();
  x.strokeStyle = 'rgba(42,90,106,0.07)'; x.lineWidth = 1;
  for (let i = 0; i < 46; i++) { x.beginPath(); x.ellipse(W * 0.78, H * 0.5, 40 + i * 14, 20 + i * 9, i * 0.07, 0, Math.PI * 2); x.stroke(); }
  x.strokeStyle = 'rgba(138,106,58,0.08)';
  for (let i = 0; i < 30; i++) { x.beginPath(); x.ellipse(W * 0.1, H * 1.1, 60 + i * 16, 30 + i * 12, -0.3, 0, Math.PI * 2); x.stroke(); }
  x.restore();
  // header
  x.fillStyle = '#5a4a36'; x.font = '18px "Special Elite"'; x.textBaseline = 'alphabetic';
  x.fillText('PASSPORT · PASSEPORT · THE TABLE THAT NEVER ENDS', 64, 78);
  x.textAlign = 'right'; x.fillText(`No. ${p.number}`, W - 64, 78); x.textAlign = 'left';
  x.strokeStyle = 'rgba(29,26,22,0.25)'; x.setLineDash([6, 6]); x.beginPath(); x.moveTo(64, 96); x.lineTo(W - 64, 96); x.stroke(); x.setLineDash([]);
  // photo
  x.fillStyle = '#cfc2a5'; roundRect(x, 64, 122, 200, 250, 12); x.fill();
  x.fillStyle = 'rgba(90,74,54,0.55)'; x.beginPath(); x.arc(164, 210, 44, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.ellipse(164, 372, 84, 96, 0, Math.PI, 0); x.fill();
  x.fillStyle = '#5a4a36'; x.font = '16px "Special Elite"'; x.fillText(`GUEST #${f.guestNumber} AT THIS TABLE`, 64, 402);
  // fields
  const field = (label, val, y, size = 28) => { x.fillStyle = '#7a6650'; x.font = '15px "Special Elite"'; x.fillText(label.toUpperCase(), 300, y); x.fillStyle = '#1d1a16'; x.font = `600 ${size}px Inter`; x.fillText(val, 300, y + size + 4); };
  x.fillStyle = '#7a6650'; x.font = '15px "Special Elite"'; x.fillText('NAME', 300, 136);
  x.fillStyle = '#1d1a16'; x.font = '800 54px "Playfair Display"'; x.fillText(st.name, 300, 192);
  field('Table', `${p.country} · ${f.table.holiday.localName || f.table.holiday.name}`, 228, 26);
  field('Role', p.role, 300, 24);
  field('Rumour on file', p.gossip, 368, 24);
  // verdict
  x.fillStyle = '#3b3125'; x.font = 'italic 600 25px "Playfair Display"';
  const after = wrap(x, `“${f.verdict}”`, 64, 470, 640, 34, 3);
  x.font = '16px "Special Elite"'; x.fillStyle = '#7a6650'; x.fillText(`— ${f.table.cast.uncle.name.replace(/\s*\(.*?\)/, '')}, keeper of the ledger`, 64, Math.min(after + 2, 572));
  // MRZ
  x.font = '17px "Special Elite"'; x.fillStyle = 'rgba(29,26,22,0.6)';
  const code = p.country.slice(0, 3).toUpperCase(), nm = st.name.toUpperCase().replace(/\W/g, '<');
  x.fillText(`P<${code}<<${nm}<<${f.fate.toUpperCase()}<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<`.slice(0, 64), 64, 612);
  // stamp
  x.save(); x.translate(930, 300); x.rotate(-0.2);
  x.strokeStyle = fc; x.fillStyle = fc; x.globalAlpha = 0.88; x.lineWidth = 7;
  roundRect(x, -190, -120, 380, 240, 28); x.stroke(); x.lineWidth = 2.5; roundRect(x, -176, -106, 352, 212, 20); x.stroke();
  x.textAlign = 'center'; x.font = '20px "Special Elite"'; x.fillText(`${p.continent.toUpperCase()} · ${new Date().toISOString().slice(0, 10)}`, 0, -66);
  x.font = `800 ${p.country.length > 12 ? 30 : 40}px "Playfair Display"`; x.fillText(p.country.toUpperCase(), 0, -18);
  x.font = `800 ${f.stamp.length > 18 ? 26 : 32}px Inter`; x.fillText(f.stamp, 0, 34);
  x.font = '18px "Special Elite"'; x.fillText(`FATE: ${f.fate.toUpperCase()}`, 0, 80);
  x.restore();
  // ink texture: knock out speckles from the stamp
  x.save(); x.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 900; i++) { x.globalAlpha = Math.random() * 0.5; x.beginPath(); x.arc(720 + Math.random() * 420, 150 + Math.random() * 300, Math.random() * 2.4, 0, Math.PI * 2); x.fill(); }
  x.restore();
  x.save(); x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#f0e6cf'; x.fillRect(720, 150, 420, 300); x.restore();
  // footer
  x.fillStyle = '#2a0f12'; x.textAlign = 'right'; x.font = 'italic 800 32px "Playfair Display"'; x.fillText('The family will remember you.', W - 64, 560);
  x.font = '15px "Special Elite"'; x.fillStyle = '#7a6650'; x.fillText('BUILT ON FLY.IO SPRITES · #HACKSGIVING', W - 64, 612); x.textAlign = 'left';
  $('#btn-download').href = c.toDataURL('image/png');
}
function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
