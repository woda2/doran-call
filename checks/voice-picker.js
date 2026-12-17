// Voice picker, gentler tone, the "AI off" label, and the new talk rules in the request.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('http'), fs = require('fs');
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(fs.readFileSync(require('path').join(__dirname, '..', 'index.html'))); });
const MOCK = `
window.__spoken = [];
class S { start() { const me = this; setTimeout(() => { if (me._dead) return; me.onresult && me.onresult({ results: [Object.assign([{ transcript: '하늘은 왜 파래?' }], { isFinal: true })] }); setTimeout(() => { if (!me._dead) me.onend && me.onend(); }, 50); }, 300); } stop() {} abort() { this._dead = true; } }
window.SpeechRecognition = S; window.webkitSpeechRecognition = S;
class U { constructor(t) { this.text = t; } }
window.SpeechSynthesisUtterance = U;
const voices = [{ name: 'Samsung Korean', voiceURI: 'sam-ko', lang: 'ko_KR', localService: true }, { name: 'Google 한국의', voiceURI: 'goo-ko', lang: 'ko-KR', localService: false }, { name: 'English', voiceURI: 'en', lang: 'en-US', localService: true }];
const synth = { speaking: false, pending: false, _u: null, getVoices() { return voices; }, addEventListener() {},
  speak(u) { this._u = u; this.speaking = true; window.__spoken.push({ t: u.text, voice: u.voice && u.voice.voiceURI, pitch: u.pitch, rate: u.rate });
    setTimeout(() => { if (this._u === u) u.onstart && u.onstart(); }, 30);
    setTimeout(() => { if (this._u === u) { this.speaking = false; this._u = null; u.onend && u.onend(); } }, 500); },
  cancel() { this.speaking = false; this._u = null; } };
Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
`;
(async () => {
  await new Promise((ok) => srv.listen(8768, ok));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR' });
  const page = await ctx.newPage();
  const errors = []; let sys = '';
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.addInitScript(MOCK);
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('https://api.anthropic.com/**', async (route) => {
    const rq = route.request(); const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (rq.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (rq.method() === 'GET') return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ id: 'm', type: 'model', display_name: 'm', created_at: '2026-01-01T00:00:00Z' }) });
    const body = rq.postDataJSON(); sys = body.system;
    return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ id: 'msg', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: '{"face":"curious","say":"햇빛이 하늘에서 파란빛으로 퍼져서 그래. 너는 무슨 색이 좋아?"}' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }) });
  });
  await page.goto('http://localhost:8768/');
  const r = {};
  // 1) no key: the call screen says the AI is off
  await page.click('.friend-card'); await page.click('#btnAccept', { force: true }); await page.waitForTimeout(300);
  r.subNoKey = await page.textContent('#scrCall .id .sub');
  r.autoVoice = await page.evaluate(() => window.__spoken[0]);
  assert.match(r.autoVoice.t, /마리/);
  assert(r.autoVoice.t.length <= 24 && r.autoVoice.t.split(/[.!?]+/).filter(s => s.trim()).length <= 2,
    'The first greeting should be short enough for a child');
  await page.click('#btnHang'); await page.waitForSelector('#scrEnd:not([hidden])', { timeout: 15000 }); await page.click('#btnHome');
  // 2) settings: voice list, preview, pick, key
  await page.click('#btnSettings'); await page.evaluate(() => { document.getElementById('moreWays').open = true; });
  r.voiceOptions = await page.$$eval('#setVoice option', (os) => os.map((o) => o.value + '|' + o.textContent));
  await page.selectOption('#setVoice', 'sam-ko'); await page.click('#btnTryVoice'); await page.waitForTimeout(100);
  r.preview = await page.evaluate(() => window.__spoken[window.__spoken.length - 1]);
  await page.screenshot({ path: 'settings3.png', fullPage: true });
  r.setScroll = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  await page.fill('#setKey', 'sk-ant-test-0000'); await page.click('#btnSaveSettings');
  r.storedVoice = await page.evaluate(() => localStorage.getItem('doran.voice.v1'));
  // 3) with key: label, chosen voice, a question gets sent with the new rules
  await page.click('.friend-card >> nth=1'); await page.click('#btnAccept', { force: true }); await page.waitForTimeout(900);
  r.subKey = await page.textContent('#scrCall .id .sub');
  await page.click('#btnMic'); await page.waitForTimeout(1500);
  r.lastSpoken = await page.evaluate(() => window.__spoken[window.__spoken.length - 1]);
  // Inspect the actual instructions sent to the mocked Claude endpoint at the default age of five.
  r.rules = [/물음.*먼저.*답/, /(물음|질문).*하나.*기다/, /아는 만큼.*바르게/].map(re => re.test(sys));
  assert(r.rules.every(Boolean), 'Answer first, ask one question at a time and wait');
  assert.match(sys, /한\s*문장.*두\s*문장/);
  assert.match(sys, /(열다섯|15)\s*글자/);
  assert.match(sys, /전화번호.*묻지/);
  assert.match(sys, /선생님.*말해/);
  r.reopen = await (async () => { await page.click('#btnHang'); await page.waitForSelector('#scrEnd:not([hidden])', { timeout: 15000 }); await page.click('#btnHome'); await page.click('#btnSettings'); await page.evaluate(() => { document.getElementById('moreWays').open = true; }); return page.$eval('#setVoice', (e) => e.value); })();
  r.errors = errors;
  console.log(JSON.stringify(r, null, 1));
  await browser.close(); srv.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
