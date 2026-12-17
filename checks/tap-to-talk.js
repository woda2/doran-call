// The older engine with the yellow button pressed for each turn: a whole call with and without a Claude key.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs');
const FILE = require('path').join(__dirname, '..', 'index.html');
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(fs.readFileSync(FILE)); });

// Fake ears and voice. heardQueue: what each listening turn "hears" ('' = silence).
const MOCK = `
window.__spoken = []; window.__srStarts = 0; window.__heardQueue = [];
class FakeSR {
  start() { window.__srStarts++; const me = this; this._dead = false;
    const said = window.__heardQueue.length ? window.__heardQueue.shift() : '';
    setTimeout(() => { if (me._dead) return;
      if (said) { me.onresult && me.onresult({ results: [Object.assign([{ transcript: said }], { isFinal: true })] }); }
      else { me.onerror && me.onerror({ error: 'no-speech' }); }
      setTimeout(() => { if (!me._dead) me.onend && me.onend(); }, 60);
    }, said ? 500 : 900);
  }
  stop() { const me = this; setTimeout(() => { if (!me._dead) me.onend && me.onend(); }, 30); }
  abort() { this._dead = true; }
}
window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
class FakeUtter { constructor(t) { this.text = t; } }
window.SpeechSynthesisUtterance = FakeUtter;
const synth = { speaking: false, pending: false, _u: null,
  getVoices() { return [{ name: 'Yuna', lang: 'ko-KR', localService: true }]; },
  addEventListener() {},
  speak(u) { this._u = u; this.speaking = true; window.__spoken.push(u.text);
    setTimeout(() => { if (this._u === u) u.onstart && u.onstart(); }, 40);
    setTimeout(() => { if (this._u === u) { this.speaking = false; this._u = null; u.onend && u.onend(); } }, 700); },
  cancel() { this.speaking = false; this._u = null; } };
Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
`;

(async () => {
  await new Promise((ok) => srv.listen(8767, ok));
  const browser = await chromium.launch();
  const out = {};
  for (const mode of ['smart', 'nokey']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR' });
    const page = await ctx.newPage();
    const errors = [], reqs = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
        await page.addInitScript(MOCK);
    await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    let n = 0;
    await page.route('https://api.anthropic.com/**', async (route) => {
      const rq = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (rq.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const url = rq.url(), h = rq.headers();
      let body = null; try { body = rq.postDataJSON(); } catch (e) {}
      reqs.push({ method: rq.method(), url, hasKey: /^Bearer sk-ant-test-0000$/.test(h['authorization']||''), browserHdr: h['anthropic-dangerous-direct-browser-access'], beta: h['anthropic-beta'] || '', version: h['anthropic-version'], body });
      if (mode === 'badkey') return route.fulfill({ status: 401, headers: cors, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
      if (rq.method() === 'GET') return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ id: 'm', type: 'model', display_name: 'm', created_at: '2026-01-01T00:00:00Z' }) });
      n++;
      const last = body.messages[body.messages.length - 1].content;
      const bye = /통화를 끝낼 시간|통화 시간이 다 됐어/.test(last);
      if (mode === 'credit') return route.fulfill({ status: 400, headers: cors, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } }) });
      const text = bye ? '{"face":"love","say":"오늘 정말 즐거웠어. 다음에 또 만나자. 안녕!","promise":"자기 전에 양치하기"}'
        : /놀이터/.test(last) ? '{"face":"happy","say":"우와, 그랬구나! 나도 오늘 조개를 주웠어. 너는 뭐가 제일 좋았어?"}'
        : /미끄럼틀/.test(last) ? '{"face":"proud","say":"끝까지 해 봤구나. 정말 멋지다! 또 뭐 했어?"}' : '안녕!';
      return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }) });
    });
    await page.goto('http://localhost:8767/');
    const r = { mode };
    if (mode !== 'nokey') {
      await page.click('#btnSettings'); await page.evaluate(() => { document.getElementById('moreWays').open = true; });
      await page.fill('#setName', '하늘');
      await page.fill('#setKey', 'sk-ant-test-0000');
      if (mode === 'quick') await page.selectOption('#setSpeed', 'quick');
      await page.click('#btnTestKey');
      await page.waitForFunction(() => document.getElementById('keyState').textContent && !/확인하는 중/.test(document.getElementById('keyState').textContent));
      r.keyState = await page.textContent('#keyState');
      if (mode === 'smart') await page.screenshot({ path: 'settings.png', fullPage: true });
      await page.click('#btnSaveSettings');
    }
    r.status = await page.$$eval('#statusList li', (ls) => ls.map((l) => l.textContent));
    await page.evaluate(() => { window.__heardQueue = ['오늘 놀이터에서 놀았어', '', '', '나 미끄럼틀 혼자 탔어']; });
    await page.click('.friend-card');
    await page.click('#btnAccept', { force: true });
    const st = () => page.evaluate(() => document.getElementById('scrCall').dataset.state);
    const trace = []; let prev = ''; const t0 = Date.now();
    const watch = async (ms) => { const e = Date.now() + ms; while (Date.now() < e) { const s = await st(); if (s !== prev) { trace.push(s + '@' + (Date.now() - t0)); prev = s; } await page.waitForTimeout(40); } };
    await page.evaluate(() => { window.__heardQueue = ['오늘 놀이터에서 놀았어', '', '나 미끄럼틀 혼자 탔어']; });
    await watch(1800);                       // greeting, then it must wait for the button
    r.afterGreeting = await st(); r.srAfterGreeting = await page.evaluate(() => window.__srStarts);
    r.talkSetting = await page.evaluate(() => { const o = document.getElementById('setTalk'); return o.value; });
    await page.click('#btnMic'); await watch(2200);   // tap 1: heard -> reply -> wait again
    r.afterTurn1 = await st();
    await page.click('#btnMic'); await watch(1600);   // tap 2: silence -> back to waiting, no auto retry
    r.afterSilence = await st(); r.srAfterSilence = await page.evaluate(() => window.__srStarts);
    await page.click('#btnMic'); await watch(2200);   // tap 3: heard -> reply
    if (mode === 'smart') await page.screenshot({ path: 'call-tap.png' });
    r.trace = trace; r.srStarts = await page.evaluate(() => window.__srStarts);
    r.spoken = await page.evaluate(() => window.__spoken);
    r.hint = await page.textContent('#hint');
    r.hscroll = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    await page.click('#btnHang');
    await page.waitForSelector('#scrEnd:not([hidden])', { timeout: 15000 });
    r.promise = await page.textContent('#endPromise');
    r.log = await page.$$eval('#logList li', (ls) => ls.map((l) => l.textContent));
    if (mode === 'smart') await page.screenshot({ path: 'end.png', fullPage: true });
    await page.click('#btnHome'); r.statusAfter = (await page.$$eval('#statusList li', (ls) => ls.map((l) => l.textContent)))[0]; r.noticeAfter = await page.evaluate(() => { const n = document.getElementById('noticeLine'); return n.hidden ? null : n.textContent; });
    r.stored = await page.evaluate(() => ({ key: !!localStorage.getItem('doran.key.v1'), speed: localStorage.getItem('doran.speed.v1') }));
    r.reqs = reqs.map((q) => ({ m: q.method, path: new URL(q.url).pathname + new URL(q.url).search, key: q.hasKey, browserHdr: q.browserHdr, beta: q.beta, ver: q.version,
      model: q.body && q.body.model, thinking: q.body && q.body.thinking, out: q.body && q.body.output_config, fallbacks: q.body && q.body.fallbacks, cache: q.body && q.body.cache_control, max: q.body && q.body.max_tokens,
      sysLen: q.body && q.body.system && q.body.system.length, roles: q.body && q.body.messages && q.body.messages.map((m) => m.role).join(','), first: q.body && q.body.messages && q.body.messages[0].content.slice(0, 30) }));
    r.errors = errors;
    out[mode] = r;
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); srv.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
