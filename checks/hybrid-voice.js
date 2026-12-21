// Local-only WebRTC and ElevenLabs. The browser decodes and plays the MP3 itself.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const url = 'https://example.test/doran-call/';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const picks = { mari: 'voice-3', songi: 'voice-2', parang: 'voice-4', santa: 'voice-1' };
// One self-contained 440 Hz test tone frame at 44.1 kHz, generated without a bit reservoir.
const frame = Buffer.from('//sSxAADxNAfGg17IkChhCLBr2hIMMLMOWMgzNX2MIAZ8z4dIzPEGVMHEGYwkQwI2iTnqA0zNZ4z+n7EzzIBDYpT2ZDEXFnN5S0k3ZRazEYB4PnTNe9NE2NDvMWTa5T4A5+31JiCmooA', 'base64');

function fakeCall() {
  const rtc = window.rtc = { sent: [], device: [], plays: 0, remote: 0 };
  navigator.mediaDevices.getUserMedia = async () => {
    rtc.ctx = new AudioContext();
    return rtc.ctx.createMediaStreamDestination().stream;
  };
  window.RTCPeerConnection = class {
    addTrack(track) { rtc.mic = track; }
    createDataChannel() {
      return rtc.line = {
        readyState: 'connecting',
        send(data) { rtc.sent.push(JSON.parse(data)); },
        close() { this.readyState = 'closed'; },
      };
    }
    async createOffer() { return { type: 'offer', sdp: 'v=0 fake-offer' }; }
    async setLocalDescription() {}
    async setRemoteDescription() {
      const stream = rtc.ctx.createMediaStreamDestination().stream;
      this.ontrack?.({ streams: [stream], track: stream.getAudioTracks()[0] });
      rtc.line.readyState = 'open';
      rtc.line.onopen();
    }
    close() { rtc.ctx.close(); }
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (this.srcObject) rtc.remote++;
    else if (this.src.startsWith('blob:')) {
      rtc.player = this;
      this.addEventListener('playing', () => rtc.plays++, { once: true });
    }
    return play.call(this);
  };
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window, 'speechSynthesis', { value: {
    getVoices: () => [], cancel() {},
    speak(u) {
      if (u.text.trim()) rtc.device.push(u.text);
      setTimeout(() => u.onstart?.(), 0);
      setTimeout(() => u.onend?.(), 120);
    },
  } });
}

(async () => {
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(10000);
    const errors = [], tts = [];
    let session, quota = false;
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(fakeCall);
    await page.route('**/*', route => {
      const req = route.request(), href = req.url(), u = new URL(href);
      if (href === url) return route.fulfill({ path: path.join(root, 'index.html') });
      if (href.startsWith(url + 'assets/')) return route.fulfill({ path: path.join(root, href.slice(url.length).split('?')[0]) });
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const json = (data, status = 200) => route.fulfill({ headers: cors, json: data, status });
      if (u.hostname === 'api.openai.com') {
        if (u.pathname === '/v1/models') return json({ data: [{ id: 'gpt-realtime-mini' }] });
        if (u.pathname === '/v1/realtime/client_secrets') {
          session = req.postDataJSON().session;
          return json({ value: 'local-pass', session });
        }
        if (u.pathname === '/v1/realtime/calls') return route.fulfill({ headers: cors, contentType: 'application/sdp', body: 'v=0 answer' });
      }
      if (u.hostname === 'api.elevenlabs.io') {
        if (u.pathname === '/v2/voices') return json({ voices: Object.values(picks).sort().map(id => ({ voice_id: id, name: id })) });
        const match = u.pathname.match(/^\/v1\/text-to-speech\/([^/]+)\/stream$/);
        if (match && req.method() === 'POST') {
          const { text, model_id, language_code } = req.postDataJSON();
          tts.push({ id: match[1], text, model_id, language_code, format: u.searchParams.get('output_format'), key: req.headers()['xi-api-key'] });
          if (quota) return json({ detail: { status: 'quota_exceeded', message: 'quota exceeded' } }, 401);
          const frames = text.includes('천천히') ? 315 : text.includes('기다려') ? 160 : 30;
          const body = Buffer.concat(Array(frames).fill(frame));
          return route.fulfill({ headers: cors, contentType: 'audio/mpeg', body });
        }
        errors.push('Unexpected ElevenLabs request: ' + u.pathname);
      }
      return route.fulfill({ body: '' });
    });
    const state = name => page.waitForSelector('#scrCall[data-state="' + name + '"]');
    const emit = (...events) => page.evaluate(events => {
      for (const event of events) rtc.line.onmessage({ data: JSON.stringify(event) });
    }, events);
    const created = id => ({ type: 'response.created', response: { id } });
    const delta = (id, text) => ({ type: 'response.output_text.delta', response_id: id, delta: text });
    const complete = (id, text) => ({ type: 'response.output_text.done', response_id: id, text });
    const done = (id, text) => ({ type: 'response.done', response: { id, status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] } });
    async function open(id, hybrid = true) {
      await page.goto(url);
      await page.tap('[data-friend="' + id + '"]');
      await page.tap('#btnAccept', { force: true });
      await page.waitForFunction(() => rtc.sent.some(e => e.type === 'response.create'));
      if (hybrid) {
        assert.deepEqual(session.output_modalities, ['text']);
        assert.match(session.instructions, /전화번호.*묻지/);
        assert.equal(await page.evaluate(() => rtc.remote), 0, 'playing OpenAI audio over ElevenLabs');
      }
    }

    await page.goto(url);
    await page.tap('#btnSettings');
    assert.equal(await page.inputValue('#setOaSpeech'), 'openai');
    await page.fill('#setOaKey', 'local-dialogue');
    await page.selectOption('#setOaSpeech', 'elevenlabs');
    await page.fill('#setElKey', 'local-speech');
    await page.tap('#btnLoadVoices');
    for (const [id, value] of Object.entries(picks)) await page.selectOption('#elVoice_' + id, value);
    await page.selectOption('#setElModel', 'quick');
    await page.tap('#btnSaveTop');
    assert.equal(await page.evaluate(() => localStorage.getItem('doran.oaspeech.v1')), 'elevenlabs');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('doran.elvoices.v1'))), picks);

    await open('mari');
    const first = '파란 물고기가 왔어!', second = '같이 인사할까?', full = first + ' ' + second;
    await emit(created('a'), delta('a', '(손을 흔들어!'), delta('a', ') 파란 물'), delta('a', '고기가 왔어!'));
    // Withhold the rest of the answer until the first sentence is actually playing.
    await page.waitForFunction(() => rtc.plays === 1);
    assert.deepEqual(tts.map(x => x.text), [first]);
    assert.equal(await page.evaluate(() => rtc.mic.enabled), false);
    const raw = '(손을 흔들어!) ' + full;
    await emit(delta('a', ' ' + second), complete('a', raw), done('a', raw));
    await state('idle');
    assert.deepEqual(tts.map(x => x.text), [first, second]);
    assert.equal(await page.evaluate(() => rtc.plays), 2);
    assert((await page.textContent('#capSaid')).endsWith(second));

    await page.tap('#btnMic');
    await state('listening');
    assert(await page.evaluate(() => rtc.mic.enabled));
    await emit({ type: 'input_audio_buffer.speech_started' },
      { type: 'input_audio_buffer.speech_stopped', item_id: 'child' },
      { type: 'conversation.item.input_audio_transcription.completed', item_id: 'child', transcript: '물고기 친구 보여 줘' },
      created('b'), delta('b', '잠깐 기다려 줘!'));
    await state('speaking');
    await page.waitForSelector('#stage [data-visit="playmates"]');
    await page.tap('#btnMic');
    await state('listening');
    assert(await page.evaluate(() => rtc.player.paused && rtc.mic.enabled));
    await emit(delta('b', ' 늦게 도착했어.'), complete('b', '잠깐 기다려 줘! 늦게 도착했어.'), done('b', '늦게 도착했어.'));
    await page.tap('#btnKeys');
    await page.fill('#txtSay', '안녕');
    await page.tap('#typeBar .send');
    assert(await page.evaluate(() => rtc.sent.some(e => e.item?.content[0]?.text === '안녕')));
    await emit(created('c'), complete('c', ''), done('c', '반가워!'));
    await state('idle');
    assert.equal(await page.textContent('#capSaid'), '반가워!');
    await page.tap('#btnHang2');
    await state('ending');
    await emit(created('d'), complete('d', '잘 자!'), done('d', '잘 자!'));
    await page.waitForSelector('#scrEnd:not([hidden])');
    assert.deepEqual(tts.map(x => x.text), [first, second, '잠깐 기다려 줘!', '반가워!', '잘 자!']);
    const log = await page.locator('#logList li > span:last-child').allTextContents();
    assert.equal(log.filter(line => line === full).length, 1);
    assert(log.includes('잘 자!') && !log.some(line => line.includes('늦게')));
    assert.deepEqual(await page.evaluate(() => [rtc.device, rtc.mic.readyState, rtc.line.readyState]), [[], 'ended', 'closed']);

    for (const id of ['songi', 'parang', 'santa']) {
      await open(id);
      await emit(created(id), complete(id, '안녕!'), done(id, '안녕!'));
      await state('idle');
      assert(await page.evaluate(() => rtc.plays > 0 && !rtc.device.length), id);
      assert.equal(tts.at(-1).id, picks[id]);
    }
    assert(tts.slice(0, 5).every(x => x.id === picks.mari));
    assert(tts.every(x => x.key === 'local-speech' && x.model_id === 'eleven_flash_v2_5' && x.format === 'mp3_44100_128'));
    assert(tts.every(x => x.language_code === 'ko'));
    quota = true;
    await page.tap('#btnKeys');
    await page.fill('#txtSay', '산타 할아버지!');
    await page.tap('#typeBar .send');
    await emit(created('failed'), complete('failed', '여기 있단다.'), done('failed', '여기 있단다.'));
    await state('idle');
    assert.deepEqual(await page.evaluate(() => rtc.device), ['여기 있단다.']);
    const total = tts.length;
    assert.equal(total, 9);
    await page.goto(url);
    await page.tap('#btnSettings');
    assert.equal(await page.inputValue('#setOaSpeech'), 'elevenlabs');
    assert.equal(await page.inputValue('#elVoice_santa'), picks.santa);
    await page.selectOption('#elVoice_santa', '');
    await page.selectOption('#setTalk', 'auto');
    await page.selectOption('#setElModel', 'rich');
    await page.tap('#btnSaveTop');
    await open('santa', false);
    assert(session.audio.output.voice, 'missing voice should keep regular OpenAI speech');
    assert.equal(await page.evaluate(() => rtc.remote), 1);
    assert.equal(tts.length, total);

    // A second clip may be ready for more than seven seconds while the first
    // plays. Keep the same speaker and wait until both are over to open the mic.
    quota = false;
    await open('songi');
    const long = '천천히 걸어 볼까?', tail = '뒤뚱뒤뚱!';
    await emit(created('walk'), delta('walk', long), complete('walk', long + ' ' + tail), done('walk', long + ' ' + tail));
    await state('speaking');
    await page.waitForFunction(() => rtc.player.currentTime > 1);
    assert.equal(await page.evaluate(() => rtc.mic.enabled), false);
    assert.deepEqual(tts.slice(total).map(x => x.text), [long, tail]);
    assert(tts.slice(total).every(x => x.id === picks.songi && x.model_id === 'eleven_multilingual_v2'));
    await page.waitForSelector('#scrCall[data-state="listening"]', { timeout: 18000 });
    assert.deepEqual(await page.evaluate(() => [rtc.mic.enabled, rtc.plays, rtc.device]), [true, 2, []]);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ errors, voices: picks, requests: tts.length, earlyPlayback: true,
      interruption: true, quotaFallback: 'device', unassignedVoice: 'openai', handsFree: true }));
  } finally { await browser.close(); }
})();
