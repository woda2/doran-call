// Mock Android's microphone and the live call. Device volume buttons still need a real phone.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const url = 'https://example.test/doran-call/';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

function fakeCall() {
  localStorage.setItem('doran.oakey.v1', 'local-test');
  const Context = window.AudioContext;
  window.AudioContext = undefined; // no ringtone
  delete window.speechSynthesis;
  window.micRequests = 0;
  navigator.mediaDevices.getUserMedia = async ({ audio }) => {
    window.micRequests++;
    window.micOptions = audio;
    const track = { enabled: true, stop() {} };
    return { getAudioTracks: () => [track], getTracks: () => [track] };
  };
  window.RTCPeerConnection = class {
    addTrack() {}
    createDataChannel() { return this.dc = { readyState: 'open', send() {}, close() {} }; }
    async createOffer() { return { type: 'offer', sdp: 'fake' }; }
    async setLocalDescription() {}
    async setRemoteDescription() {
      this.ctx = new Context();
      this.ontrack({ streams: [this.ctx.createMediaStreamDestination().stream] });
      this.dc.onopen();
    }
    close() { this.ctx?.close(); }
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (this.srcObject) window.player = this;
    if (this.srcObject && window.blockRemote) {
      window.blockedStream = this.srcObject;
      return Promise.reject(new DOMException('Tap to play', 'NotAllowedError'));
    }
    return play.call(this);
  };
}

async function call(page, echoCancellation) {
  await page.click('[data-friend="mari"]');
  await page.click('#btnAccept', { force: true });
  await page.waitForFunction(() => window.player && !player.paused);
  const mic = await page.evaluate(() => window.micOptions);
  assert.equal(mic.echoCancellation, echoCancellation);
  assert.equal(mic.noiseSuppression, true);
  assert.equal(mic.autoGainControl, true);
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  try {
    for (const android of [true, false]) {
      const phone = {
        viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/132.0.0.0 Mobile Safari/537.36',
      };
      const page = await browser.newPage({ serviceWorkers: 'block', locale: 'ko-KR', ...(android ? phone : {}) });
      let connections = 0;
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(fakeCall);
      await page.route('**/*', route => {
        const req = route.request();
        if (req.url() === url) return route.fulfill({ path: path.join(__dirname, '..', 'index.html') });
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        if (req.url().endsWith('/client_secrets')) return route.fulfill({ headers: cors, json: { value: 'local-pass' } });
        if (req.url().endsWith('/models')) return route.fulfill({ headers: cors, json: { data: [] } });
        if (req.url().endsWith('/calls')) connections++;
        return route.fulfill({ headers: cors, body: req.url().endsWith('/calls') ? 'fake-answer' : '' });
      });
      await page.goto(url);
      await call(page, true);
      if (!android) break;

      await page.tap('#btnVolume');
      assert(await page.isVisible('#volumeBar'));
      for (const selector of ['.call-top', '#volumeBar'])
        assert(await page.locator(selector).evaluate(e => e.scrollWidth <= e.clientWidth), selector);
      await page.fill('#liveVolume', '35');
      assert.equal(await page.evaluate(() => player.volume), .35);
      await page.tap('#btnSound');
      assert(await page.evaluate(() => player.muted));
      await page.tap('#btnSound');
      assert.deepEqual(await page.evaluate(() => [player.muted, player.volume]), [false, .35]);
      if (await page.isHidden('#volumeBar')) await page.tap('#btnVolume');
      await page.fill('#liveVolume', '0');
      assert.deepEqual(await page.evaluate(() => [player.muted, document.getElementById('btnVolume').textContent]), [true, '0%']);
      await page.tap('#btnSound');
      assert.deepEqual(await page.evaluate(() => [player.muted, player.volume]), [false, .35]);
      await page.tap('#btnBubble');
      assert(await page.isVisible('#bubbleBar') && !await page.isVisible('#volumeBar'));
      await page.tap('#btnVolume');
      assert(await page.isVisible('#volumeBar') && !await page.isVisible('#bubbleBar'));

      // End a muted call, then make a second call without reloading the app.
      await page.tap('#btnSound');
      assert(await page.evaluate(() => player.muted));
      await page.tap('#btnHang');
      await page.tap('#btnHang');
      await page.tap('#btnAgain');
      await page.evaluate(() => { window.blockRemote = true; });
      await page.tap('#btnAccept', { force: true });
      await page.waitForSelector('#btnResumeAudio');
      assert.equal(await page.getAttribute('#btnSound', 'aria-pressed'), 'false');
      assert.equal(await page.innerText('#btnVolume'), '35%');
      await page.evaluate(() => { window.blockRemote = false; });
      await page.tap('#btnResumeAudio');
      await page.waitForFunction(() => !player.paused && player.srcObject === window.blockedStream);
      await page.waitForSelector('#btnResumeAudio', { state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => [player.muted, player.volume, window.micRequests]), [false, .35, 2]);
      assert.equal(connections, 2, 'Retry must reuse the current call');

      // v27 automatically saved "media", even if the guardian never picked it.
      await page.evaluate(() => {
        const key = 'doran.settings.v1';
        const { volume } = JSON.parse(localStorage.getItem(key));
        localStorage.setItem(key, JSON.stringify({ volume, audioMode: 'media' }));
      });
      await page.reload();
      await page.tap('#btnSettings');
      assert.equal(await page.inputValue('#setVolume'), '35');
      assert.equal(await page.inputValue('#setAudioMode'), 'call');
      await page.selectOption('#setAudioMode', 'media');
      await page.tap('#btnSaveTop');
      await page.reload();
      await call(page, false);
      assert.equal(await page.evaluate(() => player.volume), .35);
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('Call defaults, v27 migration, media opt-in, live volume, temporary mute and playback retry passed');
  } finally { await browser.close(); }
})();
