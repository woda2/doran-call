// Local-only WebRTC and speech. Run with no argument for ElevenLabs, or
// "node hybrid-voice.js typecast" for Smart Emotion and guardian previews.
const { chromium, devices } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const url = 'https://example.test/doran-call/';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const provider = process.argv[2] || 'elevenlabs';
assert(['elevenlabs', 'typecast'].includes(provider));
const typecast = provider === 'typecast';
const voiceSelect = typecast ? '#tcVoice_' : '#elVoice_';
const speechHost = typecast ? 'api.typecast.ai' : 'api.elevenlabs.io';
const picks = typecast ? {
  mari: 'tc_5ffda44bcba8f6d3d46fc41f', songi: 'tc_6a98d65b0402016f616a7ac3',
  parang: 'tc_6747f7c4b4470b54ab8a06bc', santa: 'tc_6386d6c8e47053047c6af4c5',
} : { mari: 'voice-3', songi: 'voice-2', parang: 'voice-4', santa: 'voice-1' };
const names = { mari: '채린이', songi: '준우', parang: '김고트', santa: '산타할아버지' };
// One self-contained 440 Hz test tone frame at 44.1 kHz, generated without a bit reservoir.
const frame = Buffer.from('//sSxAADxNAfGg17IkChhCLBr2hIMMLMOWMgzNX2MIAZ8z4dIzPEGVMHEGYwkQwI2iTnqA0zNZ4z+n7EzzIBDYpT2ZDEXFnN5S0k3ZRazEYB4PnTNe9NE2NDvMWTa5T4A5+31JiCmooA', 'base64');

function fakeCall() {
  const rtc = window.rtc = { sent: [], device: [], plays: 0, remote: 0 };
  navigator.mediaDevices.getUserMedia = async ({ audio }) => {
    rtc.micOptions = audio;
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
      if (rtc.blockPlay) {
        rtc.blockPlay = false;
        rtc.blockedClip = this.src;
        return Promise.reject(new DOMException('Tap to play', 'NotAllowedError'));
      }
      this.addEventListener('playing', () => { rtc.playedClip = this.src; rtc.plays++; }, { once: true });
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
    // Exercise Typecast with Android's media default and ElevenLabs with desktop processing.
    const android = typecast;
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      userAgent: android ? devices['Pixel 7'].userAgent : undefined,
    });
    const expectedMic = { echoCancellation: !android, noiseSuppression: !android, autoGainControl: !android };
    page.setDefaultTimeout(10000);
    const errors = [], tts = [];
    let session, quota = false, previewing = false, previewError = false;
    const modelProbe = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(fakeCall);
    await page.route('**/*', route => {
      const req = route.request(), href = req.url(), u = new URL(href);
      const payload = req.postData() || '';
      if (href.includes('local-speech') || payload.includes('local-speech') ||
        (u.hostname !== speechHost && JSON.stringify(req.headers()).includes('local-speech'))) {
        errors.push('Voice key leaked outside the provider request header');
      }
      if (href === url) return route.fulfill({ path: path.join(root, 'index.html') });
      if (href.startsWith(url + 'assets/')) return route.fulfill({ path: path.join(root, href.slice(url.length).split('?')[0]) });
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const json = (data, status = 200) => route.fulfill({ headers: cors, json: data, status });
      const mp3 = text => {
        const frames = text.includes('천천히') ? 315 : text.includes('기다려') ? 160 : 30;
        const body = Buffer.concat(Array(frames).fill(frame));
        return route.fulfill({ headers: cors, contentType: 'audio/mpeg', body });
      };
      if (u.hostname === 'api.openai.com') {
        if (previewing) errors.push('Typecast previews must not use OpenAI');
        if (u.pathname === '/v1/models') return json({ data: [{ id: 'gpt-realtime-mini' }] });
        if (u.pathname === '/v1/realtime/client_secrets') {
          session = req.postDataJSON().session;
          return json({ value: 'local-pass', session });
        }
        if (u.pathname === '/v1/realtime/calls') return route.fulfill({ headers: cors, contentType: 'application/sdp', body: 'v=0 answer' });
      }
      if (u.hostname === 'api.typecast.ai') {
        if (!typecast || req.headers()['x-api-key'] !== 'local-speech' || req.headers().authorization ||
          /local-dialogue|물고기 친구 보여 줘|private-memo/.test(payload)) errors.push('Unexpected Typecast credentials or context');
        // Simulate one preset which supports only SSFM 3.1 in the preview.
        if (req.method() === 'GET' && u.pathname.startsWith('/v3/voices/')) {
          const voice_id = u.pathname.split('/').pop();
          const id = Object.keys(picks).find(id => picks[id] === voice_id);
          if (!id) return json({}, 404);
          modelProbe.push(id);
          return json({ voice_id, voice_name: { kor: names[id] }, models: [{ version: 'ssfm-v31', emotions: ['normal', 'happy'] }] });
        }
        if (u.pathname === '/v1/text-to-speech/stream' && req.method() === 'POST') {
          const { voice_id, text, model, language, prompt, output } = req.postDataJSON();
          const newer = previewing && voice_id === picks.santa;
          if (language !== 'kor' || prompt?.emotion_type !== 'smart' ||
            output?.audio_format !== 'mp3' || !text?.trim()) errors.push('Incorrect Smart Emotion request');
          if (previewError) return json({ detail: 'Invalid API key: local-speech' }, 401);
          if (newer && model === 'ssfm-v30') {
            modelProbe.push(model);
            return json({ detail: 'Unsupported voice model' }, 422);
          }
          if (model !== (newer ? 'ssfm-v31' : 'ssfm-v30')) errors.push('Wrong Smart Emotion model');
          tts.push({ id: voice_id, text, previous: prompt?.previous_text });
          if (quota) return json({ detail: 'quota exceeded' }, 429);
          return mp3(text);
        }
        errors.push('Unexpected Typecast request: ' + u.pathname);
      }
      if (u.hostname === 'api.elevenlabs.io') {
        if (typecast) errors.push('Unexpected ElevenLabs request in Typecast mode');
        if (u.pathname === '/v2/voices') return json({ voices: Object.values(picks).sort().map(id => ({ voice_id: id, name: id })) });
        const match = u.pathname.match(/^\/v1\/text-to-speech\/([^/]+)\/stream$/);
        if (match && req.method() === 'POST') {
          const { text, model_id, language_code } = req.postDataJSON();
          tts.push({ id: match[1], text, model_id, language_code, format: u.searchParams.get('output_format'), key: req.headers()['xi-api-key'] });
          if (quota) return json({ detail: { status: 'quota_exceeded', message: 'quota exceeded' } }, 401);
          return mp3(text);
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
      assert.deepEqual(await page.evaluate(() => rtc.micOptions), expectedMic);
      if (hybrid) {
        assert.deepEqual(session.output_modalities, ['text']);
        assert.match(session.instructions, /전화번호.*묻지/);
        assert.equal(await page.evaluate(() => rtc.remote), 0, 'playing OpenAI audio over ' + provider);
      }
    }

    await page.goto(url);
    await page.tap('#btnSettings');
    await page.fill('#setVolume', '60');
    assert.equal(await page.inputValue('#setOaSpeech'), 'openai');
    assert.equal(await page.isVisible('#tcSettings'), false);
    await page.selectOption('#setOaSpeech', provider);
    if (typecast) {
      // The guardian can audition each preset before saving or paying for OpenAI.
      previewing = true;
      assert.equal(await page.isVisible('#oaVoices'), false);
      assert.equal(await page.getAttribute('#tcSettings .keyhead a', 'href'), 'https://studio.typecast.ai/developers/api');
      assert.equal(await page.getAttribute('#setTcKey', 'type'), 'password');
      assert.equal(await page.inputValue('#setOaKey'), '');
      await page.fill('#setMemo', 'private-memo');
      await page.fill('#setTcKey', picks.mari);
      await page.tap('#tcTry_mari');
      assert.match(await page.textContent('#tcState'), /키/);
      await page.fill('#setTcKey', 'local-speech');
      previewError = true;
      await page.tap('#tcTry_mari');
      await page.waitForFunction(() => document.querySelector('#tcState').textContent.includes('키'));
      assert(!(await page.textContent('#tcState')).includes('local-speech'));
      previewError = false;
      assert.equal(tts.length, 0);
      let plays = 0;
      for (const [id, value] of Object.entries(picks)) {
        assert.equal(await page.inputValue(voiceSelect + id), value);
        assert((await page.textContent(voiceSelect + id + ' option:checked')).replace(/\s+/g, '').includes(names[id]));
        await page.tap('#tcTry_' + id);
        plays++;
        await page.waitForFunction(count => rtc.plays === count, plays);
        assert.equal(await page.evaluate(() => rtc.player.volume), .6);
        assert.equal(tts.at(-1).id, value);
      }
      assert.equal(tts.length, 4);
      assert.deepEqual(modelProbe, ['ssfm-v30', 'santa']);
      assert.deepEqual(await page.evaluate(() => rtc.device), []);
      assert.equal(await page.evaluate(() => document.querySelector('#scrSettings').scrollWidth > innerWidth), false);
      await page.selectOption('#setOaSpeech', 'openai');
      assert.equal(await page.isVisible('#tcSettings'), false);
      assert(await page.evaluate(() => rtc.player.paused));
      await page.selectOption('#setOaSpeech', 'typecast');
      tts.length = 0;
      previewing = false;
    } else {
      await page.fill('#setElKey', 'local-speech');
      await page.tap('#btnLoadVoices');
      for (const [id, value] of Object.entries(picks)) await page.selectOption(voiceSelect + id, value);
      await page.selectOption('#setElModel', 'quick');
    }
    await page.fill('#setOaKey', 'local-dialogue');
    if (typecast) {
      // Saving before the OpenAI test call finishes must release the shared
      // speaker and microphone before Typecast can play the next call.
      await page.tap('#btnTestOa');
      await page.waitForFunction(() => rtc.sent.some(e => e.type === 'response.create'));
      assert.deepEqual(await page.evaluate(() => rtc.micOptions), expectedMic);
      assert.equal(await page.evaluate(() => rtc.remote), 1);
    }
    await page.tap('#btnSaveTop');
    if (typecast) assert.deepEqual(await page.evaluate(() => [rtc.mic.readyState, rtc.line.readyState]), ['ended', 'closed']);
    assert.equal(await page.evaluate(() => localStorage.getItem('doran.oaspeech.v1')), provider);
    const voicesStore = typecast ? 'doran.tcvoices.v1' : 'doran.elvoices.v1';
    assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), voicesStore), picks);
    if (typecast) assert.equal(await page.evaluate(() => localStorage.getItem('doran.tckey.v1')), 'local-speech');

    await open('mari');
    const first = '파란 물고기가 왔어!', second = '같이 인사할까?', full = first + ' ' + second;
    await emit(created('a'), delta('a', '(손을 흔들어!'), delta('a', ') 파란 물'), delta('a', '고기가 왔어!'));
    // Withhold the rest of the answer until the first sentence is actually playing.
    await page.waitForFunction(() => rtc.plays === 1);
    assert.equal(await page.evaluate(() => rtc.player.volume), .6);
    await page.tap('#btnVolume');
    await page.fill('#liveVolume', '45');
    assert.equal(await page.evaluate(() => rtc.player.volume), .45);
    await page.tap('#btnVolume');
    assert.deepEqual(tts.map(x => x.text), [first]);
    assert.equal(await page.evaluate(() => rtc.mic.enabled), false);
    const raw = '(손을 흔들어!) ' + full;
    await emit(delta('a', ' ' + second), complete('a', raw), done('a', raw));
    await state('idle');
    assert.deepEqual(tts.map(x => x.text), [first, second]);
    if (typecast) assert.deepEqual(tts.map(x => x.previous), [undefined, first]);
    assert.equal(await page.evaluate(() => rtc.plays), 2);
    assert.equal(await page.evaluate(() => rtc.player.volume), .45);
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
      if (id === 'songi') await page.evaluate(() => { rtc.blockPlay = true; });
      await emit(created(id), complete(id, '안녕!'), done(id, '안녕!'));
      if (id === 'songi') {
        await page.tap('#btnResumeAudio');
        await page.waitForFunction(() => rtc.plays === 1);
        assert(await page.evaluate(() => rtc.playedClip === rtc.blockedClip));
        assert(await page.isHidden('#btnResumeAudio'));
      }
      await state('idle');
      assert(await page.evaluate(() => rtc.plays > 0 && !rtc.device.length), id);
      assert.equal(tts.at(-1).id, picks[id]);
    }
    assert(tts.slice(0, 5).every(x => x.id === picks.mari));
    if (!typecast) {
      assert(tts.every(x => x.key === 'local-speech' && x.model_id === 'eleven_flash_v2_5' && x.format === 'mp3_44100_128'));
      assert(tts.every(x => x.language_code === 'ko'));
    }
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
    assert.equal(await page.inputValue('#setOaSpeech'), provider);
    assert.equal(await page.inputValue(voiceSelect + 'santa'), picks.santa);
    await page.selectOption(voiceSelect + 'santa', '');
    await page.selectOption('#setTalk', 'auto');
    if (!typecast) await page.selectOption('#setElModel', 'rich');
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
    assert(tts.slice(total).every(x => x.id === picks.songi && (typecast || x.model_id === 'eleven_multilingual_v2')));
    await page.waitForSelector('#scrCall[data-state="listening"]', { timeout: 18000 });
    assert.deepEqual(await page.evaluate(() => [rtc.mic.enabled, rtc.plays, rtc.device]), [true, 2, []]);
    if (typecast) {
      await page.goto(url);
      await page.tap('#btnSettings');
      await page.fill('#setTcKey', '');
      await page.tap('#btnSaveTop');
      assert.equal(await page.evaluate(() => localStorage.getItem('doran.tckey.v1')), null);
      await open('mari', false);
      assert(session.audio.output.voice);
      assert.equal(tts.length, total + 2);
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ errors, provider, voices: picks, requests: tts.length, previews: typecast ? 4 : 0, earlyPlayback: true,
      interruption: true, quotaFallback: 'device', unassignedVoice: 'openai', handsFree: true }));
  } finally { await browser.close(); }
})();
