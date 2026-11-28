// Phone-width playthrough + screenshots. Usage: node scripts/shots.js [baseUrl]
// Needs puppeteer-core (npm i puppeteer-core) and Chrome at CHROME_PATH.
const puppeteer = require(process.env.PUPPETEER_PATH || 'puppeteer-core');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:8080';
const OUT = process.env.SHOTS_OUT || (__dirname + '/../shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function returnVisit(page, browser) {
  await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await page.waitForSelector('#btn-return:not(.hidden)', { timeout: 10000 });
  await sleep(500);
  await page.screenshot({ path: `${OUT}/09-return-cover.png` });
  await page.click('#btn-return');
  await page.waitForSelector('#btn-door:not(.hidden)', { timeout: 60000 });
  await sleep(500);
  await page.screenshot({ path: `${OUT}/10-return-passport.png` });
  await page.click('#btn-door');
  await page.waitForSelector('#meet:not(.hidden) #btn-seat', { visible: true, timeout: 90000 });
  await sleep(900); await page.click('#btn-seat');
  await page.waitForSelector('#choices .choice', { visible: true, timeout: 90000 });
  await sleep(800);
  await page.screenshot({ path: `${OUT}/11-return-dinner.png` });
  const chat = await page.evaluate(() => [...document.querySelectorAll('#chat .msg')].map((m) => m.innerText.replace(/\n/g, ': ')).join('\n'));
  fs.writeFileSync(`${OUT}/transcript-return.txt`, chat);
  console.log('return done');
  await browser.close();
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const PART = process.env.PART || 'first'; // first = new guest playthrough; return = come back (run after a server restart)
  const PROFILE = '/tmp/ttne-shots-profile';
  if (PART === 'first') fs.rmSync(PROFILE, { recursive: true, force: true });
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'], userDataDir: PROFILE });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()));
  if (PART === 'return') return returnVisit(page, browser);
  await page.goto(`${BASE}/?country=nigeria`, { waitUntil: 'networkidle0' });
  await page.type('#guest-name', process.env.SHOT_NAME || 'Elijah');
  await sleep(600);
  await page.screenshot({ path: `${OUT}/01-cover.png` });
  await page.click('#btn-start');
  const qids = await page.evaluate(() => fetch('/api/airport').then((r) => r.json()).then((d) => d.questions.map((q) => q.id)));
  const byId = { photo: 'PHOTO', carry_on: 'live_chicken', family_role: 'black_sheep', age_felt: 'young_adult', address: process.env.ADDRESS || 'man', yearly_gossip: 'went_viral', comfort_food: null, handle_drama: 'laugh_it_off' };
  const picks = [...qids.map((id) => (id in byId ? byId[id] : 'FIRST')), 'Africa'];
  for (let i = 0; i < picks.length; i++) {
    await page.waitForFunction((n) => document.querySelector('#q-count').textContent.startsWith(n + ' '), {}, i + 1);
    await sleep(i === 0 ? 2600 : 900);
    if (i === 0) await page.screenshot({ path: `${OUT}/02-airport.png` });
    if (qids[i] === 'address' || qids[i] === 'photo') await page.screenshot({ path: `${OUT}/02b-airport-address.png` });
    if (picks[i] === 'PHOTO') {
      const tiles = await page.$$('.photo-grid .answer:not(.custom-btn)');
      await tiles[Number(process.env.PHOTO || 0)].click();
    } else if (picks[i] === 'FIRST') {
      await page.click('#q-answers .answer');
    } else if (picks[i] === null) {
      await page.click('.answer.custom-btn');
      await page.type('#q-custom-input', 'Party jollof with the burnt bottom bit');
      await sleep(300);
      await page.screenshot({ path: `${OUT}/02-airport-custom.png` });
      await page.click('#q-custom button');
    } else {
      await page.click(`.answer[data-v="${picks[i]}"]`);
    }
  }
  await page.waitForSelector('#btn-door:not(.hidden)', { timeout: 60000 });
  await sleep(500);
  await page.screenshot({ path: `${OUT}/03-passport-stamp.png` });
  await page.click('#btn-door');
  await page.waitForSelector('#meet:not(.hidden) #btn-seat', { visible: true, timeout: 90000 });
  await sleep(1200);
  await page.screenshot({ path: `${OUT}/03b-meet-the-family.png` });
  await page.click('#btn-seat');
  await page.waitForSelector('#choices .choice', { visible: true, timeout: 90000 });
  await sleep(800);
  await page.screenshot({ path: `${OUT}/04-dinner-arrival.png` });
  const waitIdle = async () => { await page.waitForFunction(() => !document.querySelector('#composer').classList.contains('busy') && !document.querySelector('#typing'), { timeout: 90000 }); await sleep(600); };
  // free chat, then the four big moments
  await page.type('#say', 'E ku odun Mama! Sorry I am late, the chicken would not get in the Uber.');
  await page.click('.send'); await sleep(400); await waitIdle();
  await page.screenshot({ path: `${OUT}/05-dinner-chat.png` });
  for (let beat = 0; beat < 4; beat++) {
    await page.waitForSelector('#moment:not(.collapsed) .choice', { visible: true, timeout: 90000 });
    await sleep(5000); // human pace, keeps us under free-tier rate limits
    if (beat === 1) {
      await page.click('.choice.else');
      await page.type('#say', 'To Aunty Shade’s jollof, and yes, the viral video was me. I was dancing for Mama.');
      await page.screenshot({ path: `${OUT}/06-dinner-say-something-else.png` });
      await page.click('.send');
    } else {
      const btns = await page.$$('#choices .choice:not(.else)');
      await btns[beat === 3 ? 1 : 0].click();
    }
    await sleep(400); await waitIdle();
    if (beat === 2) await page.screenshot({ path: `${OUT}/07-dinner-secret.png` });
  }
  await page.waitForSelector('#s-end.active', { timeout: 120000 });
  await sleep(1800);
  await page.screenshot({ path: `${OUT}/08-ending-card.png` });
  await page.screenshot({ path: `${OUT}/08-ending-card-full.png`, fullPage: true });
  const data = await page.$eval('#card', (c) => c.toDataURL('image/png'));
  fs.writeFileSync(`${OUT}/card-1200x675.png`, Buffer.from(data.split(',')[1], 'base64'));
  const chat = await page.evaluate(() => [...document.querySelectorAll('#chat .msg')].map((m) => m.innerText.replace(/\n/g, ': ')).join('\n'));
  fs.writeFileSync(`${OUT}/transcript.txt`, chat);
  console.log('done');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
