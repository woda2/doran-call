// The bubble transparency setting: slider, preview, saving, and how the call screen looks at several values.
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
  await new Promise((ok) => srv.listen(8792, ok));
  const browser = await chromium.launch();
  const out = {}, errs = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR', hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(MOCK);
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.goto('http://localhost:8792/');
  const vars = () => page.evaluate(() => [document.documentElement.style.getPropertyValue('--bub-a'), document.documentElement.style.getPropertyValue('--bub-t')]);
  out.first = await vars();
  for (const v of [0, 40, 70, 100]) {
    await page.click('#btnSettings');
    if (v === 0) out.formStart = await page.evaluate(() => [document.getElementById('setBubble').value, document.getElementById('bubbleNum').textContent, !!document.querySelector('#bubblePic svg')]);
    await page.evaluate((v) => { const s = document.getElementById('setBubble'); s.value = String(v); s.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    out['form' + v] = await page.evaluate(() => [document.getElementById('bubbleNum').textContent, document.getElementById('bubbleTry').style.getPropertyValue('--bub-a'), getComputedStyle(document.querySelector('#bubbleTry .cap-friend')).backgroundColor]);
    if (v === 70) { await page.locator('#bubbleTry').scrollIntoViewIfNeeded(); await page.screenshot({ path: 'bubble-settings.png' }); }
    await page.click('#btnSaveSettings');
    out['saved' + v] = [await vars(), await page.evaluate(() => JSON.parse(localStorage.getItem('doran.settings.v1')).bubble)];
    await page.click('.friend-card');
    await page.click('#btnAccept', { force: true });
    await page.waitForTimeout(1500);
    out['call' + v] = await page.evaluate(() => getComputedStyle(document.getElementById('capFriend')).backgroundColor);
    await page.screenshot({ path: `bubble-call-${v}.png` });
    await page.click('#btnHang'); await page.waitForTimeout(300);
    if (await page.locator('#scrEnd:not([hidden])').count() === 0) { await page.click('#btnHang', { force: true }).catch(() => {}); }
    await page.waitForSelector('#scrEnd:not([hidden])', { timeout: 15000 });
    await page.click('#btnHome');
  }
  await page.reload(); out.afterReload = await vars();
  // leaving settings without saving keeps the saved value on the call screen
  console.log(JSON.stringify(out, null, 1)); console.log(errs.length ? 'ERRORS ' + errs.join(' | ') : 'no errors');
  await browser.close(); srv.close();
})();
