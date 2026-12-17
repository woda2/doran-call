// OpenAI live voice line: a mocked WebRTC connection and mocked api.openai.com. Checks the whole call and the failure paths.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs');
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(fs.readFileSync(require('path').join(__dirname, '..', 'index.html'))); });
const MOCK = `
window.__spoken = []; window.__heard = [];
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
// clock skew for the time-limit check
{ const real = Date.now.bind(Date); let skew = 0; Date.now = () => real() + skew; window.__skew = (ms) => { skew += ms; }; }
// microphone: the real fake-device stream, remembered so the test can look at the track
{ const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { if (window.__micDenied) throw new DOMException('denied', 'NotAllowedError'); const s = await g(c); window.__mic = s; return s; }; }
// the line itself
window.__rtc = { sent: [], pcs: [], ctx: null, gain: null,
  emit(ev) { const pc = this.pcs[this.pcs.length - 1]; if (pc && pc._dc && pc._dc.onmessage) pc._dc.onmessage({ data: JSON.stringify(ev) }); },
  loud(v) { if (this.gain) this.gain.gain.value = v; } };
class FakeDC { constructor() { this.readyState = 'connecting'; } send(s) { window.__rtc.sent.push(JSON.parse(s)); } close() { this.readyState = 'closed'; } }
class FakePC {
  constructor() { this.connectionState = 'new'; this.closed = false; window.__rtc.pcs.push(this); }
  addTrack(t) { this._track = t; }
  createDataChannel(name) { this._dc = new FakeDC(); this._dc.label = name; return this._dc; }
  async createOffer() { return { type: 'offer', sdp: 'v=0 fake-offer' }; }
  async setLocalDescription(d) { this.localDescription = d; }
  async setRemoteDescription(d) { this.remoteDescription = d; const me = this;
    setTimeout(() => { if (me.closed) return; me.connectionState = 'connected';
      try { const ctx = window.__rtc.ctx || (window.__rtc.ctx = new AudioContext()); const osc = ctx.createOscillator(), g = ctx.createGain(), dest = ctx.createMediaStreamDestination();
        g.gain.value = 0; osc.frequency.value = 220; osc.connect(g); g.connect(dest); osc.start(); window.__rtc.gain = g;
        me.ontrack && me.ontrack({ streams: [dest.stream], track: dest.stream.getAudioTracks()[0] }); } catch (e) { window.__rtc.err = String(e); }
      me._dc.readyState = 'open'; me._dc.onopen && me._dc.onopen(); }, 60); }
  close() { this.closed = true; this.connectionState = 'closed'; }
}
window.RTCPeerConnection = FakePC;
`;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const json = (status, body) => ({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });

(async () => {
  await new Promise((ok) => srv.listen(8770, ok));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const out = {}; const fails = [];
  const check = (mode, name, ok, detail) => { if (!ok) fails.push(`${mode}: ${name}` + (detail !== undefined ? ' -> ' + JSON.stringify(detail) : '')); };
  function checkChildSpeech(mode, rules, lengthGuide) {
    check(mode, 'age-specific sentence length', lengthGuide.test(rules));
    check(mode, 'one or two short sentences', /한\s*문장.*두\s*문장/.test(rules) && !/(두세|네다섯)\s*문장/.test(rules));
    check(mode, 'one question and time to answer', /(물음|질문).*하나.*기다/.test(rules));
    check(mode, 'short story turns', /이야기.*(장면|짧게\s*나눠|조금씩)/.test(rules));
    check(mode, 'safety instructions retained', /전화번호.*묻지/.test(rules) && /선생님.*말해/.test(rules));
  }

  async function open(mode, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR', permissions: ['microphone'] });
    const page = await ctx.newPage();
    const errors = [], api = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 40[014]/.test(m.text())) errors.push('console: ' + m.text()); });
    await page.addInitScript(MOCK);
    await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await page.route('https://api.openai.com/**', async (route) => {
      const rq = route.request();
      if (rq.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const u = new URL(rq.url()), h = rq.headers();
      let body = null; try { body = rq.postDataJSON(); } catch (e) { body = rq.postData(); }
      api.push({ m: rq.method(), path: u.pathname, auth: h['authorization'], type: h['content-type'], body });
      if (opts.badKey) return route.fulfill(json(401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } }));
      if (u.pathname === '/v1/models') return route.fulfill(json(200, { data: opts.models || [{ id: 'gpt-realtime-2.1-mini', created: 300 }, { id: 'gpt-realtime-2.1', created: 300 }, { id: 'gpt-realtime-mini', created: 100 }, { id: 'gpt-realtime-translate', created: 400 }, { id: 'gpt-5.5', created: 500 }] }));
      if (u.pathname === '/v1/realtime/client_secrets') {
        if (opts.noPass) return route.abort('failed');
        const model = body.session.model;
        if (opts.unknown && opts.unknown.includes(model)) return route.fulfill(json(404, { error: { message: `The model ${model} does not exist`, type: 'invalid_request_error', code: 'model_not_found' } }));
        if (opts.noCaptions && body.session.audio.input.transcription) return route.fulfill(json(400, { error: { message: 'Unknown transcription model', type: 'invalid_request_error', code: 'invalid_value' } }));
        return route.fulfill(json(200, { value: 'ek_test_' + model, expires_at: 1, session: body.session }));
      }
      if (u.pathname === '/v1/realtime/calls') return route.fulfill({ status: 201, headers: cors, contentType: 'application/sdp', body: 'v=0 fake-answer' });
      return route.fulfill(json(404, { error: { message: 'no such path' } }));
    });
    await page.goto('http://localhost:8770/');
    const st = () => page.evaluate(() => document.getElementById('scrCall').dataset.state);
    const until = (s, ms = 4000) => page.waitForFunction((x) => document.getElementById('scrCall').dataset.state === x, s, { timeout: ms });
    const emit = (ev) => page.evaluate((e) => window.__rtc.emit(e), ev);
    const sent = () => page.evaluate(() => window.__rtc.sent);
    const say = async (text, { buf = true, id = 'r' } = {}) => { // one spoken answer from the friend
      await emit({ type: 'response.created', response: { id } });
      if (buf) await emit({ type: 'output_audio_buffer.started' });
      const half = Math.ceil(text.length / 2);
      await emit({ type: 'response.output_audio_transcript.delta', delta: text.slice(0, half) });
      await emit({ type: 'response.output_audio_transcript.delta', delta: text.slice(half) });
      await emit({ type: 'response.output_audio_transcript.done', transcript: text });
      await emit({ type: 'response.done', response: { id, status: 'completed' } });
    };
    return { ctx, page, errors, api, st, until, emit, sent, say };
  }
  async function saveKey(t, extra) {
    await t.page.click('#btnSettings');
    await t.page.fill('#setName', '하늘');
    await t.page.fill('#setOaKey', 'sk-test-openai');
    if (extra) await extra();
    await t.page.click('#btnSaveSettings');
    await t.page.waitForTimeout(300);
  }
  const mic = (t) => t.page.evaluate(() => { const tr = window.__mic && window.__mic.getAudioTracks()[0]; return tr ? { enabled: tr.enabled, state: tr.readyState } : null; });

  /* ---------- main: tap to talk ---------- */
  {
    const mode = 'main', t = await open(mode), r = {};
    await saveKey(t, () => t.page.selectOption('#setAge', '4'));
    r.status = await t.page.$$eval('#statusList li', (ls) => ls.map((l) => l.textContent));
    r.notice = await t.page.evaluate(() => document.getElementById('noticeLine').hidden);
    check(mode, 'status says live voice', /OpenAI 실시간 음성/.test(r.status[0]), r.status);
    await t.page.screenshot({ path: 'home-oa.png' });
    await t.page.click('.friend-card'); await t.page.waitForTimeout(300);
    await t.page.click('#btnAccept', { force: true });
    r.hintConnecting = await t.page.textContent('#hint');
    check(mode, 'connecting hint', /연결하고 있어요/.test(r.hintConnecting), r.hintConnecting);
    await t.page.waitForFunction(() => window.__rtc.sent.length >= 2);
    let s = await t.sent();
    r.greetAsk = s[0].item.content[0].text; r.sub = await t.page.textContent('#scrCall .id .sub');
    check(mode, 'greeting note sent', s[0].type === 'conversation.item.create' && /^\(전화가 방금 연결됐어/.test(r.greetAsk) && s[1].type === 'response.create', s.slice(0, 2));
    check(mode, 'mic off while connecting', (await mic(t)).enabled === false);
    const secret = t.api.find((x) => x.path === '/v1/realtime/client_secrets'), callReq = t.api.find((x) => x.path === '/v1/realtime/calls');
    r.session = { model: secret.body.session.model, type: secret.body.session.type, voice: secret.body.session.audio.output.voice, vad: secret.body.session.audio.input.turn_detection, text: secret.body.session.audio.input.transcription, expires: secret.body.expires_after, rulesLen: secret.body.session.instructions.length };
    r.rulesHead = secret.body.session.instructions.slice(0, 260);
    check(mode, 'secret uses the real key', secret.auth === 'Bearer sk-test-openai');
    check(mode, 'call uses the pass, sdp body', callReq.auth === 'Bearer ek_test_gpt-realtime-2.1-mini' && /application\/sdp/.test(callReq.type) && callReq.body === 'v=0 fake-offer', callReq);
    check(mode, 'spoken rules', !/답하는 모양/.test(secret.body.session.instructions) && /쪽지/.test(secret.body.session.instructions) && /하늘/.test(secret.body.session.instructions));
    check(mode, 'preserves the start and gives younger children a longer pause', r.session.vad.prefix_padding_ms === 450 && r.session.vad.silence_duration_ms === 800);
    checkChildSpeech(mode, secret.body.session.instructions, /(열|10)\s*글자/);
    await t.page.evaluate(() => window.__rtc.loud(0.5));
    await t.say('안녕, 하늘아! 나는 마리야. 오늘 뭐 하고 놀았어?');
    r.afterGreet = await t.st(); check(mode, 'speaking after greeting', r.afterGreet === 'speaking', r.afterGreet);
    await t.page.waitForTimeout(700);
    r.capMid = await t.page.evaluate(() => [document.getElementById('capSaid').textContent.length, document.getElementById('capRest').textContent.length]);
    check(mode, 'caption reveals over time', r.capMid[0] > 0 && r.capMid[1] > 0, r.capMid);
    r.mouth = await t.page.evaluate(() => new Promise((ok) => { const seen = new Set(); let n = 0; const tick = () => { const p = document.querySelector('#stage .m-fill'); if (p) seen.add(p.getAttribute('d') || p.getAttribute('ry') || p.outerHTML.length); if (++n < 20) requestAnimationFrame(tick); else ok(seen.size); }; tick(); }));
    check(mode, 'mouth moves', r.mouth > 3, r.mouth);
    await t.page.screenshot({ path: 'call-oa.png' });
    await t.page.evaluate(() => window.__rtc.loud(0));
    await t.emit({ type: 'output_audio_buffer.stopped' });
    r.idle = [await t.st(), await t.page.textContent('#hint')];
    check(mode, 'idle after greeting', r.idle[0] === 'idle' && /노란 버튼/.test(r.idle[1]), r.idle);
    // child's turn
    await t.page.click('#btnMic');
    check(mode, 'listening, mic on', (await t.st()) === 'listening' && (await mic(t)).enabled === true);
    await t.emit({ type: 'input_audio_buffer.speech_started' });
    await t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'item_1' });
    check(mode, 'thinking, mic off', (await t.st()) === 'thinking' && (await mic(t)).enabled === false);
    await t.emit({ type: 'response.created', response: { id: 'r2' } });
    await t.emit({ type: 'output_audio_buffer.started' });
    await t.emit({ type: 'response.output_audio_transcript.delta', delta: '우와, 눈사람!' });
    await t.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'item_1', transcript: '오늘 눈사람 만들었어' });
    r.capMe = await t.page.textContent('#capMe'); check(mode, 'child words shown', r.capMe === '오늘 눈사람 만들었어', r.capMe);
    await t.emit({ type: 'response.output_audio_transcript.done', transcript: '우와, 눈사람! 정말 멋지다. 눈사람 이름은 뭐야?' });
    await t.emit({ type: 'response.done', response: { status: 'completed' } });
    await t.emit({ type: 'output_audio_buffer.stopped' });
    check(mode, 'idle after answer', (await t.st()) === 'idle');
    // typed words
    await t.page.click('#btnKeys'); await t.page.fill('#txtSay', '노래 불러 줘'); await t.page.press('#txtSay', 'Enter');
    s = await t.sent(); const typed = s.slice(-2);
    check(mode, 'typed words sent', typed[0].type === 'conversation.item.create' && typed[0].item.content[0].text === '노래 불러 줘' && typed[1].type === 'response.create' && (await t.st()) === 'thinking', typed);
    // barge-in: tap while the friend is still talking
    await t.emit({ type: 'response.created', response: { id: 'r3' } });
    await t.emit({ type: 'output_audio_buffer.started' });
    await t.emit({ type: 'response.output_audio_transcript.delta', delta: '랄랄라, 바닷속' });
    check(mode, 'speaking the song', (await t.st()) === 'speaking');
    const n0 = (await t.sent()).length;
    await t.page.click('#btnToVoice');
    s = (await t.sent()).slice(n0).map((x) => x.type);
    check(mode, 'barge-in cancels', s.includes('response.cancel') && s.includes('output_audio_buffer.clear') && (await t.st()) === 'listening' && (await mic(t)).enabled === true, s);
    await t.emit({ type: 'response.output_audio_transcript.delta', delta: ' 물고기들이' });
    await t.emit({ type: 'output_audio_buffer.cleared' });
    await t.emit({ type: 'response.done', response: { status: 'cancelled' } });
    check(mode, 'late words do not steal the turn', (await t.st()) === 'listening' && (await mic(t)).enabled === true, await t.st());
    await t.emit({ type: 'input_audio_buffer.speech_started' });
    await t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'item_2' });
    await t.emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'item_2', transcript: '상어는 뭐 먹어?' });
    await t.say('상어는 작은 물고기를 먹어.', { id: 'r4' });
    await t.emit({ type: 'response.output_audio_transcript.done', response_id: 'r3', transcript: '늦게 온 노래' });
    await t.emit({ type: 'output_audio_buffer.cleared', response_id: 'r3' });
    check(mode, 'previous response cannot end the next answer', (await t.st()) === 'speaking' && !(await mic(t)).enabled);
    check(mode, 'previous caption stays cleared', (await t.page.textContent('#capFriend')).includes('작은 물고기'));
    await t.emit({ type: 'output_audio_buffer.stopped', response_id: 'r4' });
    check(mode, 'idle again', (await t.st()) === 'idle');
    // hang up
    const n1 = (await t.sent()).length;
    await t.page.click('#btnHang');
    s = (await t.sent()).slice(n1);
    r.byeAsk = s.find((x) => x.type === 'conversation.item.create').item.content[0].text;
    check(mode, 'farewell asked', (await t.st()) === 'ending' && /작별 인사/.test(r.byeAsk) && s.some((x) => x.type === 'response.create'), s);
    await t.say('오늘 정말 즐거웠어. 우리 약속 꼭 지키자. 안녕!'); await t.emit({ type: 'output_audio_buffer.stopped' });
    await t.page.waitForSelector('#scrEnd:not([hidden])', { timeout: 3000 });
    r.promise = await t.page.textContent('#endPromise');
    check(mode, 'promise matches the farewell', r.byeAsk.includes(r.promise), [r.promise, r.byeAsk]);
    r.log = await t.page.$$eval('#logList li', (ls) => ls.map((l) => l.textContent));
    check(mode, 'log in order', r.log.length === 7 && /눈사람 만들었어/.test(r.log[1]) && /노래 불러 줘/.test(r.log[3]) && /상어는 뭐 먹어/.test(r.log[4]), r.log);
    r.closed = await t.page.evaluate(() => ({ pc: window.__rtc.pcs.map((p) => p.closed), mic: window.__mic.getAudioTracks()[0].readyState, src: !!document.querySelector('audio') }));
    check(mode, 'line and mic released', r.closed.pc.every(Boolean) && r.closed.mic === 'ended', r.closed);
    await t.page.screenshot({ path: 'end-oa.png' });
    r.errors = t.errors; check(mode, 'no page errors', !t.errors.length, t.errors);
    out[mode] = r; await t.ctx.close();
  }

  /* ---------- hands-free, no playback events, time limit ---------- */
  {
    const mode = 'auto', t = await open(mode), r = {};
    await saveKey(t, async () => {
      await t.page.selectOption('#setAge', '7');
      await t.page.selectOption('#setTalk', 'auto');
      await t.page.selectOption('#oaVoice_mari', 'sage');
      await t.page.selectOption('#setOaModel', 'smart');
    });
    await t.page.click('.friend-card'); await t.page.waitForTimeout(200); await t.page.click('#btnAccept', { force: true });
    await t.page.waitForFunction(() => window.__rtc.sent.length >= 2);
    const secret = t.api.find((x) => x.path === '/v1/realtime/client_secrets');
    r.session = [secret.body.session.model, secret.body.session.audio.output.voice];
    check(mode, 'smart model and chosen voice', r.session[0] === 'gpt-realtime-2.1' && r.session[1] === 'sage', r.session);
    check(mode, 'shorter pause for older children', secret.body.session.audio.input.turn_detection.silence_duration_ms === 700);
    checkChildSpeech(mode, secret.body.session.instructions, /(스무|20)\s*글자/);
    await t.page.evaluate(() => window.__rtc.loud(0.5));
    await t.say('안녕! 오늘 뭐 했어?', { buf: false });
    check(mode, 'speaking without playback events', (await t.st()) === 'speaking');
    await t.page.waitForTimeout(600);
    check(mode, 'still speaking while sound goes on', (await t.st()) === 'speaking');
    await t.page.evaluate(() => window.__rtc.loud(0));
    await t.until('listening', 4000);
    check(mode, 'listens by itself, mic on', (await mic(t)).enabled === true);
    // The phone reports the start but loses the stop event. Each turn
    // independently checks the sound, including the pause before it begins.
    await t.emit({ type: 'input_audio_buffer.speech_started' });
    await t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'before_delay' });
    await t.say('물고기가 우리한테 인사하러 왔어!', { id: 'missing_stop' });
    await t.page.waitForTimeout(850);
    check(mode, 'does not mistake pre-playback silence for the end', (await t.st()) === 'speaking' && !(await mic(t)).enabled);
    await t.page.evaluate(() => window.__rtc.loud(0.5));
    await t.page.waitForTimeout(450);
    await t.page.evaluate(() => window.__rtc.loud(0));
    await t.until('listening', 2200);
    check(mode, 'returns to listening even with a missing stop event', (await mic(t)).enabled === true);
    await t.emit({ type: 'input_audio_buffer.speech_started' });
    await t.page.click('#btnKeys');
    await t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'discarded' });
    check(mode, 'switching to typing discards unsubmitted speech', (await t.st()) === 'idle' && !(await mic(t)).enabled
      && (await t.sent()).some(e => e.type === 'input_audio_buffer.clear'));
    await t.page.click('#btnToVoice');
    await t.emit({ type: 'input_audio_buffer.speech_started' });
    await t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'hidden' });
    await t.say('같이 놀자!', { id: 'background' });
    await t.page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
    await t.emit({ type: 'output_audio_buffer.stopped', response_id: 'background' });
    check(mode, 'never opens the microphone in the background', (await t.st()) === 'idle' && !(await mic(t)).enabled);
    await t.page.evaluate(() => { delete document.hidden; });
    await t.page.click('#btnMic');
    await t.emit({ type: 'input_audio_buffer.speech_started' });
    await t.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'a1' });
    await t.page.evaluate(() => window.__skew(6 * 60000)); // past the five minutes
    const n0 = (await t.sent()).length;
    await t.page.evaluate(() => window.__rtc.loud(0.5));
    await t.say('그랬구나!', { buf: false });
    await t.page.evaluate(() => window.__rtc.loud(0));
    await t.until('ending', 4000);
    const s = (await t.sent()).slice(n0);
    check(mode, 'time limit asks for the farewell', s.some((x) => x.type === 'conversation.item.create' && /통화를 끝낼 시간/.test(x.item.content[0].text)), s.map((x) => x.type));
    await t.page.evaluate(() => window.__rtc.loud(0.5));
    await t.say('오늘 즐거웠어. 안녕!', { buf: false });
    await t.page.evaluate(() => window.__rtc.loud(0));
    await t.page.waitForSelector('#scrEnd:not([hidden])', { timeout: 5000 });
    r.errors = t.errors; check(mode, 'no page errors', !t.errors.length, t.errors);
    out[mode] = r; await t.ctx.close();
  }

  /* ---------- model names: falls through unknown names, and captions option turned down ---------- */
  {
    const mode = 'models', t = await open(mode, { models: [{ id: 'gpt-realtime-3-mini', created: 900 }, { id: 'gpt-realtime-mini', created: 100 }, { id: 'gpt-realtime-whisper', created: 950 }], unknown: ['gpt-realtime-3-mini'], noCaptions: true }), r = {};
    await saveKey(t);
    await t.page.click('.friend-card'); await t.page.waitForTimeout(200); await t.page.click('#btnAccept', { force: true });
    await t.page.waitForFunction(() => window.__rtc.sent.length >= 2);
    r.tried = t.api.filter((x) => x.path === '/v1/realtime/client_secrets').map((x) => x.body.session.model + (x.body.session.audio.input.transcription ? '+text' : ''));
    r.call = t.api.find((x) => x.path === '/v1/realtime/calls').auth;
    check(mode, 'order of names tried', JSON.stringify(r.tried) === JSON.stringify(['gpt-realtime-mini+text', 'gpt-realtime-mini']) && r.call === 'Bearer ek_test_gpt-realtime-mini', r);
    r.found = await t.page.evaluate(() => localStorage.getItem('doran.oafound.v1'));
    await t.page.click('#btnHang'); check(mode, 'first press starts the goodbye', (await t.st()) === 'ending');
    await t.page.click('#btnHang'); await t.page.waitForSelector('#scrEnd:not([hidden])', { timeout: 3000 }); // a second press ends at once
    r.errors = t.errors; check(mode, 'no page errors', !t.errors.length, t.errors);
    out[mode] = r; await t.ctx.close();
  }
  {
    const mode = 'newname', t = await open(mode, { models: [{ id: 'gpt-realtime-3-mini', created: 900 }, { id: 'gpt-realtime-3', created: 900 }], unknown: ['gpt-realtime-2.1-mini', 'gpt-realtime-mini'] }), r = {};
    await saveKey(t);
    await t.page.click('.friend-card'); await t.page.waitForTimeout(200); await t.page.click('#btnAccept', { force: true });
    await t.page.waitForFunction(() => window.__rtc.sent.length >= 2);
    r.tried = t.api.filter((x) => x.path === '/v1/realtime/client_secrets').map((x) => x.body.session.model);
    check(mode, 'uses the name the key lists', r.tried[0] === 'gpt-realtime-3-mini' && r.tried.length === 1, r.tried);
    out[mode] = r; await t.ctx.close();
  }

  /* ---------- the pass cannot be asked for from a page: offer and settings go together with the key ---------- */
  {
    const mode = 'direct', t = await open(mode, { noPass: true }), r = {};
    await saveKey(t);
    await t.page.click('.friend-card'); await t.page.waitForTimeout(200); await t.page.click('#btnAccept', { force: true });
    await t.page.waitForFunction(() => window.__rtc.sent.length >= 2, null, { timeout: 5000 });
    const c = t.api.find((x) => x.path === '/v1/realtime/calls');
    r.call = { auth: c.auth, type: String(c.type).slice(0, 19), hasSdp: /name="sdp"[\s\S]*v=0 fake-offer/.test(String(c.body)), hasSession: /name="session"[\s\S]*"type":"realtime"[\s\S]*gpt-realtime-2.1-mini/.test(String(c.body)) };
    check(mode, 'direct call carries key, offer and settings', c.auth === 'Bearer sk-test-openai' && /multipart\/form-data/.test(c.type) && r.call.hasSdp && r.call.hasSession, r.call);
    await t.say('안녕!'); await t.emit({ type: 'output_audio_buffer.stopped' });
    check(mode, 'call runs', (await t.st()) === 'idle');
    r.errors = t.errors.filter((e) => !/ERR_FAILED|Failed to load resource/.test(e)); check(mode, 'no page errors', !r.errors.length, r.errors);
    out[mode] = r; await t.ctx.close();
  }

  /* ---------- failures fall back to the ordinary call ---------- */
  for (const mode of ['badkey', 'micdenied', 'quota', 'silent']) {
    const t = await open(mode, { badKey: mode === 'badkey' }), r = {};
    if (mode === 'micdenied') await t.page.evaluate(() => { window.__micDenied = true; });
    await saveKey(t);
    if (mode === 'micdenied') await t.page.evaluate(() => { window.__micDenied = true; });
    await t.page.click('.friend-card'); await t.page.waitForTimeout(200); await t.page.click('#btnAccept', { force: true });
    if (mode === 'quota') {
      await t.page.waitForFunction(() => window.__rtc.sent.length >= 2);
      await t.emit({ type: 'response.created', response: { id: 'q' } });
      await t.emit({ type: 'response.done', response: { status: 'failed', status_details: { type: 'failed', error: { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your current quota, please check your plan and billing details.' } } } });
    }
    if (mode === 'silent') { await t.page.waitForFunction(() => window.__rtc.sent.length >= 2); await t.page.waitForTimeout(15500); }
    await t.page.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 5000 });
    r.spoken = await t.page.evaluate(() => window.__spoken[0].slice(0, 14));
    r.sub = await t.page.textContent('#scrCall .id .sub');
    await t.until('idle', 4000);
    r.released = await t.page.evaluate(() => ({ pcs: window.__rtc.pcs.map((p) => p.closed), mic: window.__mic ? window.__mic.getAudioTracks()[0].readyState : 'none' }));
    check(mode, 'line released on fallback', r.released.pcs.every(Boolean) && r.released.mic !== 'live', r.released);
    await t.page.click('#btnHang'); await t.page.waitForSelector('#scrEnd:not([hidden])', { timeout: 8000 }); await t.page.click('#btnHome');
    r.notice = await t.page.textContent('#noticeLine');
    const want = { badkey: /키가 맞지 않아요/, micdenied: /마이크를 쓸 수 없어요/, quota: /크레딧이 없어요/, silent: /대답하지 않았어요/ }[mode];
    check(mode, 'reason shown at home', want.test(r.notice), r.notice);
    check(mode, 'call went on with the device voice', /AI 연결 실패/.test(r.sub) && r.spoken.length > 0, [r.sub, r.spoken]);
    r.errors = t.errors; check(mode, 'no page errors', !t.errors.length, t.errors);
    out[mode] = r; await t.ctx.close();
  }

  /* ---------- "연결 확인" and "들어 보기" ---------- */
  {
    const mode = 'probe', t = await open(mode), r = {};
    await t.page.click('#btnSettings');
    await t.page.click('#btnTestOa'); r.empty = await t.page.textContent('#oaState');
    await t.page.fill('#setOaKey', 'sk-test-openai');
    await t.page.selectOption('#oaVoice_songi', 'shimmer');
    await t.page.click('#oaTry_songi');
    await t.page.waitForFunction(() => window.__rtc.sent.length >= 2);
    r.during = [await t.page.textContent('#oaState'), await t.page.evaluate(() => document.getElementById('btnTestOa').disabled)];
    const s = await t.sent();
    r.ask = s[0].item.content[0].text;
    r.voice = t.api.find((x) => x.path === '/v1/realtime/client_secrets').body.session.audio.output.voice;
    check(mode, 'probe asks for a hello in the chosen voice', /나는 송이야/.test(r.ask) && r.voice === 'shimmer' && r.during[1] === true, r);
    await t.say('안녕! 나는 송이야. 만나서 반가워!'); await t.emit({ type: 'output_audio_buffer.stopped' });
    await t.page.waitForFunction(() => /연결됐어요/.test(document.getElementById('oaState').textContent), null, { timeout: 3000 });
    r.done = await t.page.textContent('#oaState');
    r.kept = await t.page.evaluate(() => [localStorage.getItem('doran.oakey.v1'), JSON.parse(localStorage.getItem('doran.oavoices.v1')).songi, document.getElementById('errLine').hidden]);
    check(mode, 'a passed check keeps the key', r.kept[0] === 'sk-test-openai' && r.kept[1] === 'shimmer' && r.kept[2] === true, r.kept);
    await t.page.tap ? 0 : 0;
    await t.page.click('#btnSaveTop'); await t.page.waitForTimeout(200);
    r.homeAfterTop = await t.page.evaluate(() => [!document.getElementById('scrHome').hidden, document.querySelector('#statusList li').textContent, document.querySelector('.ver').textContent]);
    check(mode, 'top save button returns home', r.homeAfterTop[0] === true && /OpenAI 실시간/.test(r.homeAfterTop[1]), r.homeAfterTop);
    await t.page.click('#btnSettings');
    r.after = await t.page.evaluate(() => ({ pc: window.__rtc.pcs.map((p) => p.closed), mic: window.__mic.getAudioTracks()[0].readyState, btn: document.getElementById('btnTestOa').disabled }));
    check(mode, 'probe closes the line', r.after.pc.every(Boolean) && r.after.mic === 'ended' && r.after.btn === false, r.after);
    await t.page.evaluate(() => document.getElementById('setOaKey').scrollIntoView());
    await t.page.screenshot({ path: 'settings-oa.png' });
    r.overflow = await t.page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    check(mode, 'settings fit the phone width', r.overflow === false);
    r.errors = t.errors; check(mode, 'no page errors', !t.errors.length, t.errors);
    out[mode] = r; await t.ctx.close();
  }
  {
    const mode = 'probebad', t = await open(mode, { badKey: true }), r = {};
    await t.page.click('#btnSettings'); await t.page.fill('#setOaKey', 'sk-wrong'); await t.page.click('#btnTestOa');
    await t.page.waitForFunction(() => /맞지 않아요/.test(document.getElementById('oaState').textContent), null, { timeout: 4000 });
    r.note = await t.page.textContent('#oaState');
    r.after = await t.page.evaluate(() => ({ mic: window.__mic.getAudioTracks()[0].readyState, btn: document.getElementById('btnTestOa').disabled }));
    check(mode, 'probe releases the mic after a bad key', r.after.mic === 'ended' && r.after.btn === false, r.after);
    out[mode] = r; await t.ctx.close();
  }

  console.log(JSON.stringify(out, null, 1));
  console.log(fails.length ? 'FAILED CHECKS:\n' + fails.join('\n') : 'ALL CHECKS PASSED');
  await browser.close(); srv.close();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
