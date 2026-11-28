// Phone-width playthrough + screenshots. Usage: node scripts/shots.js [baseUrl]
// Needs puppeteer-core (npm i puppeteer-core) and Chrome at CHROME_PATH.
const puppeteer = require(process.env.PUPPETEER_PATH || 'puppeteer-core');
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:8080';
const OUT = __dirname + '/../shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()));
  await page.evaluateOnNewDocument(() => localStorage.clear());
  await page.goto(`${BASE}/?country=nigeria`, { waitUntil: 'networkidle0' });
  await page.type('#guest-name', process.env.SHOT_NAME || 'Elijah');
  await sleep(600);
  await page.screenshot({ path: `${OUT}/01-cover.png` });
  await page.click('#btn-start');
  const picks = ['live_chicken', 'black_sheep', 'young_adult', 'went_viral', null, 'laugh_it_off', 'Africa'];
  for (let i = 0; i < picks.length; i++) {
    await page.waitForFunction((n) => document.querySelector('#q-count').textContent.startsWith(n + ' '), {}, i + 1);
    await sleep(i === 0 ? 2600 : 900);
    if (i === 0 || i === 4) await page.screenshot({ path: `${OUT}/02-airport${i === 4 ? '-custom' : ''}.png` });
    if (picks[i] === null) {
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
