// The in-call bubble slider: opens from the top bar, changes the bubble at once, saves, hides by itself.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs');
const FILE = require('path').join(__dirname, '..', 'index.html');
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(fs.readFileSync(FILE)); });
const MOCK = `
class FakeSR { start() { const me = this; setTimeout(() => { me.onerror && me.onerror({ error: 'no-speech' }); setTimeout(() => me.onend && me.onend(), 60); }, 4000); } stop() {} abort() {} }
window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
class FakeUtter { constructor(t) { this.text = t; } } window.SpeechSynthesisUtterance = FakeUtter;
const synth = { speaking: false, pending: false, _u: null, getVoices() { return [{ name: 'Yuna', lang: 'ko-KR', localService: true }]; }, addEventListener() {},
  speak(u) { this._u = u; this.speaking = true; setTimeout(() => { if (this._u === u) u.onstart && u.onstart(); }, 40); setTimeout(() => { if (this._u === u) { this.speaking = false; this._u = null; u.onend && u.onend(); } }, 2500); },
  cancel() { this.speaking = false; this._u = null; } };
Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });`;
(async () => {
  await new Promise((ok) => srv.listen(8793, ok));
  const browser = await chromium.launch();
  const out = {}, errs = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR', hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(MOCK);
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.goto('http://localhost:8793/');
  await page.click('.friend-card'); await page.click('#btnAccept', { force: true });
  await page.waitForTimeout(1500);
  const state = () => page.evaluate(() => ({ barHidden: document.getElementById('bubbleBar').hidden, expanded: document.getElementById('btnBubble').getAttribute('aria-expanded'),
    num: document.getElementById('liveBubbleNum').textContent, bg: getComputedStyle(document.getElementById('capFriend')).backgroundColor,
    saved: (JSON.parse(localStorage.getItem('doran.settings.v1') || '{}')).bubble, callState: document.getElementById('scrCall').dataset.state }));
  out.start = await state();
  out.topFits = await page.evaluate(() => { const t = document.querySelector('.call-top'); return { scroll: t.scrollWidth, client: t.clientWidth, name: document.getElementById('callName').getBoundingClientRect().width | 0 }; });
  await page.tap('#btnBubble'); out.opened = await state();
  // a real finger tap on the track, three quarters along
  const box = await page.locator('#liveBubble').boundingBox();
  await page.touchscreen.tap(box.x + box.width * 0.75, box.y + box.height / 2);
  await page.waitForTimeout(200); out.tapped = await state();
  await page.screenshot({ path: 'live-open.png' });
  await page.evaluate(() => { const s = document.getElementById('liveBubble'); s.value = '100'; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); });
  out.max = await state();
  await page.tap('#btnBubble'); out.closedByButton = await state();
  await page.tap('#btnBubble'); await page.waitForTimeout(5600); out.closedByItself = await state();
  // the call still works and the settings screen shows the same value afterwards
  await page.click('#btnHang'); await page.waitForTimeout(300);
  if (await page.locator('#scrEnd:not([hidden])').count() === 0) await page.click('#btnHang', { force: true }).catch(() => {});
  await page.waitForSelector('#scrEnd:not([hidden])', { timeout: 15000 });
  await page.click('#btnHome'); await page.click('#btnSettings');
  out.settingsShows = await page.evaluate(() => document.getElementById('setBubble').value);
  console.log(JSON.stringify(out, null, 1)); console.log(errs.length ? 'ERRORS ' + errs.join(' | ') : 'no errors');
  await browser.close(); srv.close();
})();
