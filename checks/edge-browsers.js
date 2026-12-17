// Edge cases: no speech recognition (in-app browser), a recognizer that never ends by itself, auto-start refused.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs');
const FILE = require('path').join(__dirname, '..', 'index.html');
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(fs.readFileSync(FILE)); });
const SYNTH = `
window.__spoken = [];
class FakeUtter { constructor(t) { this.text = t; } }
window.SpeechSynthesisUtterance = FakeUtter;
const synth = { speaking: false, pending: false, _u: null, getVoices() { return []; }, addEventListener() {},
  speak(u) { this._u = u; this.speaking = true; window.__spoken.push(u.text);
    setTimeout(() => { if (this._u === u) u.onstart && u.onstart(); }, 40);
    setTimeout(() => { if (this._u === u) { this.speaking = false; this._u = null; u.onend && u.onend(); } }, 600); },
  cancel() { this.speaking = false; this._u = null; } };
Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
`;
const SR = {
  none: `delete window.SpeechRecognition; delete window.webkitSpeechRecognition; Object.defineProperty(window,'SpeechRecognition',{value:undefined}); Object.defineProperty(window,'webkitSpeechRecognition',{value:undefined});`,
  // hears interim words, then never fires end unless stop() is called (and even then stays silent)
  stuck: `window.__stops = 0; class S { start() { const me = this; setTimeout(() => { if (!me._dead) me.onresult && me.onresult({ results: [Object.assign([{ transcript: '나 오늘 그림 그렸어' }], { isFinal: false })] }); }, 400); } stop() { window.__stops++; } abort() { this._dead = true; } } window.SpeechRecognition = S; window.webkitSpeechRecognition = S;`,
  // refuses unless started from a tap (the test marks taps)
  gesture: `window.__tap = false; window.__starts = []; class S { start() { const me = this, ok = window.__tap; window.__starts.push(ok); window.__tap = false;
      setTimeout(() => { if (me._dead) return; if (!ok) { me.onerror && me.onerror({ error: 'not-allowed' }); me.onend && me.onend(); return; }
        me.onresult && me.onresult({ results: [Object.assign([{ transcript: '안녕 마리야' }], { isFinal: true })] }); setTimeout(() => { if (!me._dead) me.onend && me.onend(); }, 50); }, 300); }
    stop() {} abort() { this._dead = true; } } window.SpeechRecognition = S; window.webkitSpeechRecognition = S;
    document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#btnMic')) window.__tap = true; }, true);`,
};
(async () => {
  await new Promise((ok) => srv.listen(8766, ok));
  const browser = await chromium.launch();
  const out = {};
  for (const kind of ['none', 'stuck', 'gesture']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR', colorScheme: kind === 'stuck' ? 'dark' : 'light' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.addInitScript("try{localStorage.setItem('doran.talk.v1','auto')}catch(e){}");
    await page.addInitScript(SYNTH + SR[kind]);
    await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await page.goto('http://localhost:8766/');
    const r = {};
    r.notice = await page.evaluate(() => { const n = document.getElementById('noticeLine'); return n.hidden ? null : n.textContent; });
    await page.screenshot({ path: `home-${kind}.png`, fullPage: true });
    r.homeScroll = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    await page.click('#btnSettings'); await page.evaluate(() => { document.getElementById('moreWays').open = true; });
    r.setScroll = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (kind === 'none') await page.screenshot({ path: 'settings2.png', fullPage: true });
    await page.click('#btnSaveSettings');
    await page.click('.friend-card >> nth=1');
    await page.click('#btnAccept', { force: true });
    const st = () => page.evaluate(() => document.getElementById('scrCall').dataset.state);
    const trace = []; let prev = ''; const t0 = Date.now();
    while (Date.now() - t0 < 6500) { const s = await st(); if (s !== prev) { trace.push(s + '@' + (Date.now() - t0)); prev = s; } await page.waitForTimeout(40); }
    r.trace = trace;
    r.mode = await page.evaluate(() => document.getElementById('scrCall').dataset.mode);
    r.hint = await page.textContent('#hint');
    r.chips = await page.evaluate(() => getComputedStyle(document.getElementById('chips')).display);
    await page.screenshot({ path: `call-${kind}.png` });
    if (kind === 'stuck') r.stops = await page.evaluate(() => window.__stops);
    if (kind === 'gesture') {
      await page.click('#btnMic'); await page.waitForTimeout(2500);
      r.starts = await page.evaluate(() => window.__starts);
      r.afterTap = await st();
    }
    r.spoken = await page.evaluate(() => window.__spoken.length);
    r.log = await page.evaluate(() => document.getElementById('capMe').textContent);
    r.errors = errors;
    out[kind] = r;
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); srv.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
