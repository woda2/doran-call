// Use Chromium's fake microphone and a mock live call. Volume keys still need a real phone.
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
  const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async options => {
    window.micRequests++;
    const stream = await capture(options);
    window.micTrack = stream.getAudioTracks()[0];
    return stream;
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

async function checkMic(page, processed) {
  const mic = await page.evaluate(() => micTrack.getSettings());
  for (const option of ['echoCancellation', 'noiseSuppression', 'autoGainControl'])
    assert.equal(mic[option], processed, option);
}

async function call(page, processed) {
  await page.click('[data-friend="mari"]');
  await page.click('#btnAccept', { force: true });
  await page.waitForFunction(() => window.player && !player.paused);
  await checkMic(page, processed);
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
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
      await call(page, !android);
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
      assert.equal(await page.evaluate(() => micTrack.readyState), 'ended');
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

      // Upgrading must not leave devices in call mode due to a previous auto-save.
      for (const legacy of [{ audioMode: 'media' }, { preferMedia: true }, { preferMedia: false }]) {
        await page.evaluate(old => {
          const key = 'doran.settings.v1';
          const { volume } = JSON.parse(localStorage.getItem(key));
          localStorage.setItem(key, JSON.stringify({ volume, ...old }));
        }, legacy);
        await page.reload();
        await page.tap('#btnSettings');
        assert.equal(await page.inputValue('#setVolume'), '35');
        assert.equal(await page.inputValue('#setAudioMode'), 'media');
      }
      await page.reload();
      await call(page, false);
      assert.equal(await page.evaluate(() => player.volume), .35);

      // Try both choices before saving, then verify persistence on the next call.
      for (const mode of ['call', 'media']) {
        await page.reload();
        await page.tap('#btnSettings');
        await page.selectOption('#setAudioMode', mode);
        await page.tap('#btnTestOa');
        await page.waitForFunction(() => window.player && !player.paused);
        await checkMic(page, mode === 'call');
        await page.tap('#btnSaveTop');
        await page.waitForFunction(() => micTrack.readyState === 'ended');
        await page.reload();
        await call(page, mode === 'call');
        assert.equal(await page.evaluate(() => player.volume), .35);
      }
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('Android media default, desktop, v27/v28 upgrade, preview, call fallback, live volume, mute and retry passed');
  } finally { await browser.close(); }
})();
