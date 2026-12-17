// AI voice: load voices, pick, preview, a call that plays fetched audio, and fallback to the device voice when the service fails.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs');
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(fs.readFileSync(require('path').join(__dirname, '..', 'index.html'))); });
function wav(sec) { const n = Math.round(8000 * sec), b = Buffer.alloc(44 + n, 128); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b; }
const MOCK = `
window.__spoken = []; window.__heard = ['오늘 눈사람 만들었어'];
class S { start() { const me = this; const said = window.__heard.shift() || ''; setTimeout(() => { if (me._dead) return; if (said) me.onresult && me.onresult({ results: [Object.assign([{ transcript: said }], { isFinal: true })] }); else me.onerror && me.onerror({ error: 'no-speech' }); setTimeout(() => { if (!me._dead) me.onend && me.onend(); }, 50); }, 300); } stop() {} abort() { this._dead = true; } }
window.SpeechRecognition = S; window.webkitSpeechRecognition = S;
class U { constructor(t) { this.text = t; this.volume = 1; } }
window.SpeechSynthesisUtterance = U;
const synth = { speaking: false, pending: false, _u: null, getVoices() { return [{ name: 'Yuna', voiceURI: 'yuna', lang: 'ko-KR', localService: true }]; }, addEventListener() {},
  speak(u) { this._u = u; this.speaking = true; if (u.text.trim()) window.__spoken.push(u.text);
    setTimeout(() => { if (this._u === u) u.onstart && u.onstart(); }, 30);
    setTimeout(() => { if (this._u === u) { this.speaking = false; this._u = null; u.onend && u.onend(); } }, 500); },
  cancel() { this.speaking = false; this._u = null; } };
Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
window.__played = [];
const _play = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () { window.__played.push(this.src.slice(0, 5) + (this.muted ? ':muted' : '')); return _play.call(this); };
`;
const VOICES = { voices: [
  { voice_id: 'v_en_f', name: 'Sarah', category: 'premade', labels: { gender: 'female', age: 'young', accent: 'american', language: 'en' } },
  { voice_id: 'v_ko_m', name: '준호', category: 'professional', labels: { gender: 'male', age: 'young', language: 'ko' } },
  { voice_id: 'v_ko_f1', name: '하나', category: 'professional', labels: { gender: 'female', age: 'young', language: 'ko' } },
  { voice_id: 'v_ko_f2', name: '보라', category: 'professional', labels: { gender: 'female', language: 'ko' }, verified_languages: [{ language: 'ko' }] },
], has_more: false, total_count: 4, next_page_token: null };
(async () => {
  await new Promise((ok) => srv.listen(8769, ok));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const out = {};
  for (const mode of ['ok', 'quota', 'savefirst']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR' });
    const page = await ctx.newPage();
    const errors = [], el = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) errors.push('console: ' + m.text()); });
    await page.addInitScript(MOCK);
    await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    await page.route('https://api.elevenlabs.io/**', async (route) => {
      const rq = route.request();
      if (rq.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const u = new URL(rq.url()), h = rq.headers();
      let body = null; try { body = rq.postDataJSON(); } catch (e) {}
      el.push({ m: rq.method(), path: u.pathname + u.search, key: h['xi-api-key'], model: body && body.model_id, text: body && body.text, extra: body ? Object.keys(body).filter((k) => !['text', 'model_id'].includes(k)) : [] });
      if (rq.method() === 'GET') return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(VOICES) });
      if (mode === 'quota' && el.filter((x) => x.m === 'POST').length > 1) return route.fulfill({ status: 401, headers: cors, contentType: 'application/json', body: JSON.stringify({ detail: { status: 'quota_exceeded', message: 'This request exceeds your quota of 10000.' } }) });
      return route.fulfill({ status: 200, headers: cors, contentType: 'audio/wav', body: wav(0.7) });
    });
    await page.goto('http://localhost:8769/');
    const r = {};
    await page.click('#btnSettings'); await page.evaluate(() => { document.getElementById('moreWays').open = true; });
    await page.fill('#setElKey', 'el-test-key');
    if (mode !== 'savefirst') {
      await page.click('#btnLoadVoices');
      await page.waitForFunction(() => !document.getElementById('elVoices').hidden);
      r.note = await page.textContent('#elState');
      r.options = await page.$$eval('#elVoice_mari option', (os) => os.map((o) => o.textContent));
      r.suggested = await page.evaluate(() => ['mari', 'songi', 'parang'].map((i) => document.getElementById('elVoice_' + i).value));
      if (mode === 'ok') {
        await page.selectOption('#elVoice_songi', 'v_ko_f2'); await page.click('#elTry_songi');
        await page.waitForFunction(() => window.__played.some((x) => x.startsWith('blob:')));
        await page.selectOption('#setElModel', 'quick');
        await page.evaluate(() => document.getElementById('elVoices').scrollIntoView());
        await page.screenshot({ path: 'settings-el.png' });
        r.setScroll = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      }
    }
    await page.click('#btnSaveSettings');
    await page.waitForTimeout(400);
    r.stored = await page.evaluate(() => ({ key: !!localStorage.getItem('doran.elkey.v1'), model: localStorage.getItem('doran.elmodel.v1'), voices: localStorage.getItem('doran.elvoices.v1') }));
    r.status = (await page.$$eval('#statusList li', (ls) => ls.map((l) => l.textContent)))[1];
    const before = el.length;
    await page.click('.friend-card >> nth=1');            // 송이
    await page.waitForTimeout(500);
    r.prefetchedDuringRing = el.slice(before).filter((x) => x.m === 'POST').length;
    await page.click('#btnAccept', { force: true });
    const st = () => page.evaluate(() => document.getElementById('scrCall').dataset.state);
    const trace = []; let prev = ''; const t0 = Date.now();
    const watch = async (ms) => { const e = Date.now() + ms; while (Date.now() < e) { const s = await st(); if (s !== prev) { trace.push(s + '@' + (Date.now() - t0)); prev = s; } await page.waitForTimeout(30); } };
    await watch(1600);
    r.capAfterGreeting = (await page.textContent('#capFriend')).slice(0, 12);
    await page.click('#btnMic'); await watch(2600);
    r.trace = trace;
    r.deviceSpoken = await page.evaluate(() => window.__spoken);
    r.played = await page.evaluate(() => window.__played);
    r.calls = el.map((x) => x.m + ' ' + x.path.replace(/\?.*/, '?…') + (x.model ? ' ' + x.model : '') + (x.text ? ' "' + x.text.slice(0, 10) + '"' : '') + (x.extra && x.extra.length ? ' +' + x.extra : ''));
    r.keyHeader = [...new Set(el.map((x) => x.key))];
    r.query = [...new Set(el.filter((x) => x.m === 'POST').map((x) => x.path.split('?')[1]))];
    await page.click('#btnHang'); await page.waitForSelector('#scrEnd:not([hidden])', { timeout: 20000 }); await page.click('#btnHome');
    r.statusAfter = (await page.$$eval('#statusList li', (ls) => ls.map((l) => l.textContent)))[1];
    r.errors = errors;
    out[mode] = r;
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); srv.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
