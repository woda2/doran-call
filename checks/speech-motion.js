// Real portraits, synthetic audio levels and a local-only realtime connection.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const url = 'https://example.test/doran-call/';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

function routeLocal(route) {
  const request = route.request(), href = request.url();
  if (href === url) return route.fulfill({ path: path.join(root, 'index.html') });
  if (href.startsWith(url + 'assets/')) return route.fulfill({ path: path.join(root, href.slice(url.length).split('?')[0]) });
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  switch (new URL(href).pathname) {
    case '/v1/models':
      return route.fulfill({ headers: cors, json: { data: [{ id: 'gpt-realtime-mini' }] } });
    case '/v1/realtime/client_secrets':
      return route.fulfill({ headers: cors, json: { value: 'local-pass', session: request.postDataJSON().session } });
    case '/v1/realtime/calls':
      return route.fulfill({ status: 201, headers: cors, contentType: 'application/sdp', body: 'v=0 fake-answer' });
    default: return route.fulfill({ body: '' });
  }
}

function fakeCall() {
  localStorage.setItem('doran.oakey.v1', 'local-test-only');
  const rtc = window.rtcTest = { level: 0 };
  navigator.mediaDevices.getUserMedia = async () => {
    rtc.ctx = new AudioContext();
    return rtc.ctx.createMediaStreamDestination().stream;
  };
  // A steady, quiet signal catches mouths stuck on one pose for a whole sentence.
  AnalyserNode.prototype.getByteTimeDomainData = function (buf) {
    if (rtc.level === null) throw Error('Analysis unavailable');
    for (let i = 0; i < buf.length; ++i) buf[i] = 128 + (i % 2 ? rtc.level : -rtc.level);
  };
  window.RTCPeerConnection = class {
    addTrack() {}
    createDataChannel() {
      return rtc.line = {
        readyState: 'connecting',
        send(data) { if (JSON.parse(data).type === 'response.create') rtc.ready = true; },
        close() { this.readyState = 'closed'; },
      };
    }
    async createOffer() { return { type: 'offer', sdp: 'v=0 fake-offer' }; }
    async setLocalDescription() {}
    async setRemoteDescription() {
      const stream = rtc.ctx.createMediaStreamDestination().stream;
      this.ontrack({ streams: [stream], track: stream.getAudioTracks()[0] });
      rtc.line.readyState = 'open';
      rtc.line.onopen();
    }
    close() { rtc.ctx.close(); }
  };
  rtc.emit = event => rtc.line.onmessage({ data: JSON.stringify(event) });
  rtc.speak = id => {
    rtc.emit({ type: 'response.created', response: { id } });
    rtc.emit({ type: 'output_audio_buffer.started' });
    rtc.emit({ type: 'response.output_audio_transcript.delta', delta: '아기 오리 우리 집에 올까?' });
  };
}

async function check(browser, id, failures) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => failures.push(id + ': ' + e.message));
  await page.route('**/*', routeLocal);
  await page.addInitScript(fakeCall);
  await page.clock.install();
  await page.goto(url);
  await page.tap('[data-friend="' + id + '"]');
  await page.tap('#btnAccept', { force: true });
  await page.waitForFunction(() => window.rtcTest.ready);
  await page.waitForSelector('#stage .portrait');
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    const layers = document.querySelectorAll('#stage .portrait image:is([href*="mouth-"],[href*="smile-"])');
    const rtc = window.rtcTest, said = document.querySelector('#capSaid'), face = document.querySelector('#stage .friend');
    rtc.frames = [];
    requestAnimationFrame(function sample() {
      const visible = [...layers].filter(node => node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
      const pose = visible.map(node => node.getAttribute('href').split('/').pop()).join('+') || 'closed';
      rtc.frames.push({ pose, syllable: said.textContent.at(-1), mood: face.dataset.face });
      requestAnimationFrame(sample);
    });
  });

  async function sample(level, ms, state, reply) {
    await page.evaluate(({ level, reply }) => {
      rtcTest.frames = [];
      rtcTest.level = level;
      if (reply) rtcTest.speak(reply);
    }, { level, reply });
    await page.clock.runFor(ms);
    assert.equal(await page.getAttribute('#scrCall', 'data-state'), state, id);
    const frames = await page.evaluate(() => rtcTest.frames);
    assert(frames.length >= ms / 20, id + ': missed animation frames');
    assert(!frames.some(x => x.pose.includes('+')), id + ': overlapping mouth layers');
    return frames;
  }
  function motion(label, frames) {
    const poses = frames.map(x => x.pose).filter((p, i) => !i || p !== frames[i - 1].pose);
    console.log(id, label, poses.length - 1, 'changes', ...new Set(poses));
    if (poses.length < 7 || !poses.slice(1, -1).includes('closed')) failures.push(id + ': did not open and close during ' + label);
    assert(frames.some(x => x.syllable === '아' && x.mood === 'happy'), id + ': anticipated question too early');
    assert(frames.some(x => x.mood === 'curious'), id + ': missing question expression');
    for (const [syllable, pose] of [['아', 'mouth-open.webp'], ['오', 'mouth-round.webp'], ['우', 'mouth-round.webp']]) {
      if (!frames.some(x => x.syllable === syllable && x.pose === pose)) failures.push([id, label, syllable, 'missing', pose].join(' '));
    }
  }
  function closed(label, frames) {
    if (frames.some(x => x.pose !== 'closed')) failures.push(id + ': mouth open during ' + label);
  }

  closed('silent lead-in', await sample(0, 500, 'speaking', 'first'));
  motion('quiet speech', await sample(3, 2000, 'speaking'));
  closed('pause', (await sample(0, 500, 'speaking')).slice(-12));
  assert((await sample(14, 600, 'speaking')).some(x => x.pose !== 'closed'), id + ': did not resume');
  await page.tap('#btnMic');
  closed('interruption', (await sample(14, 500, 'listening')).slice(-12));
  await page.evaluate(() => {
    rtcTest.emit({ type: 'input_audio_buffer.speech_started' });
    rtcTest.emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'child-turn' });
  });
  motion('no analysis', await sample(null, 2000, 'speaking', 'second'));
  await page.close();
}

(async () => {
  const browser = await chromium.launch();
  const failures = [];
  try {
    for (const id of ['mari', 'songi', 'parang', 'santa']) await check(browser, id, failures);
    assert.deepEqual(failures, []);
  } finally { await browser.close(); }
})();
