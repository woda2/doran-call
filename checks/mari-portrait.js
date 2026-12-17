// Exercise all three call portraits under a Pages-style subpath without using a microphone or API.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const url = 'https://example.test/doran-call/';
const friends = { mari: '마리', songi: '송이', parang: '파랑이' };

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      delete window.speechSynthesis;
      window.SpeechRecognition = window.webkitSpeechRecognition = class { start() {} abort() {} stop() {} };
    });
    let missing;
    await page.route('**/*', route => {
      const request = route.request().url();
      if (request === url) return route.fulfill({ path: path.join(root, 'index.html') });
      if (request === missing) return route.fulfill({ status: 404 });
      if (request.startsWith(url + 'assets/')) {
        return route.fulfill({ path: path.join(root, request.slice(url.length)) });
      }
      return route.fulfill({ body: '' });
    });
    async function call(id, file) {
      missing = file && url + 'assets/' + id + '/' + file;
      await page.goto(url);
      await page.tap(`.friend-card[data-friend="${id}"]`);
      await page.tap('#btnAccept', { force: true });
      await page.waitForSelector('#scrCall[data-state="speaking"]');
      assert((await page.innerText('#callName')).includes(friends[id]));
    }

    // Watch from the start of the greeting. A blink or a syllable can last just a few frames.
    const waitForLayer = file => page.waitForFunction(name =>
      document.querySelector(`#stage .portrait image[href$="/${name}.webp"]:not([opacity="0"])`)?.getClientRects().length, file);

    async function checkVisit() {
      // Sample what the browser paints, including the handoff both into and out of the hug.
      await page.evaluate(() => {
        const svg = document.querySelector('#stage svg.friend');
        const trace = window.visitTrace = { poses: [], errors: [] };
        function sample() {
          if (!svg.isConnected) return;
          const poses = [...svg.querySelectorAll('.arms image')].filter(el => Number(getComputedStyle(el).opacity) > 0);
          const name = poses[0]?.getAttribute('href').split('/').pop();
          if (poses.length > 1) trace.errors.push('multiple arm poses');
          if (name && trace.poses.at(-1) !== name) trace.poses.push(name);
          if (['catch.webp', 'lift.webp', 'hug.webp'].includes(name) &&
              getComputedStyle(svg.querySelector('.guest')).visibility !== 'hidden') trace.errors.push('two guests');
          requestAnimationFrame(sample);
        }
        sample();
      });
      await Promise.all([
        waitForLayer('mouth-open'),
        waitForLayer('eyes-closed'),
        page.waitForSelector('#stage svg.friend[data-visit="hello"] .guest-hello'),
      ]);
      await page.waitForFunction(() => ![...document.querySelectorAll('#stage image[href*="eyes-"]')].some(el => el.getClientRects().length));
      await page.tap('#stage .invite');
      const hug = '#stage svg.friend[data-visit="hug"]';
      await page.waitForSelector(hug + ' image[href$="hug.webp"][opacity="1"]');
      assert(await page.isVisible(hug + ' .guest-hearts.burst'));
      // Wait for the end of the scene instead of relying on an exact 5.2 second timer.
      await page.waitForSelector('#stage svg.friend:not([data-visit])');
      assert(await page.isHidden('#stage .guest'));
      assert.equal(await page.getAttribute('#stage image[href$="hug.webp"]', 'opacity'), '0');
      assert.equal(await page.locator('#stage .guest-hearts.burst').count(), 0);
      assert(await page.isVisible('#stage image[href$="portrait.webp"]'));
      const trace = await page.evaluate(() => window.visitTrace);
      assert.deepEqual(trace.errors, []);
      assert(trace.poses.includes('welcome.webp') && trace.poses.includes('hug.webp'), trace.poses.join(', '));
    }

    async function checkQuestionMark() {
      // Hold the expression as in a long call reply. Seek the effect so slow frames can't hide a failure.
      for (const reducedMotion of ['no-preference', 'reduce']) {
        await page.emulateMedia({ reducedMotion });
        const [brief, later, again] = await page.locator('#stage svg.friend').evaluate(svg => {
          const previous = svg.dataset.face;
          svg.dataset.face = 'curious';
          const mark = svg.querySelector('.fx-q');
          const animations = mark.getAnimations();
          const opacity = [350, 1400, 3400].map(time => {
            for (const animation of animations) { animation.pause(); animation.currentTime = time; }
            return Number(getComputedStyle(mark).opacity);
          });
          svg.dataset.face = previous;
          return opacity;
        });
        if (reducedMotion === 'no-preference') assert(brief > .5, 'question mark never appeared');
        assert.equal(later + again, 0, 'question mark lingered or repeated');
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }

    async function checkLayout(portrait) {
      await page.locator('#capSaid').evaluate(el => { el.textContent = '우리 같이 놀자. '.repeat(20); });
      for (const [width, height] of [[320, 568], [844, 390], [390, 844]]) {
        await page.setViewportSize({ width, height });
        const art = await portrait.boundingBox(), bubble = await page.locator('#capFriend').boundingBox();
        assert(art.x + art.width * .31 >= 0 && art.x + art.width * .69 <= width);
        assert(art.y + art.height * .48 <= bubble.y, 'caption covers chin');
        assert(bubble.height > 20 && bubble.y + bubble.height <= (await page.locator('.dock').boundingBox()).y);
        const blocked = await page.locator('#scrCall button:visible').evaluateAll(buttons => buttons.filter(btn => {
          const b = btn.getBoundingClientRect();
          return !btn.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        }).map(btn => btn.id));
        assert.deepEqual(blocked, [], `unreachable buttons at ${width}×${height}`);
      }
    }

    async function checkControls() {
      await page.tap('#btnBubble');
      const slider = page.locator('#liveBubble');
      const color = () => page.locator('#capFriend').evaluate(el => getComputedStyle(el).backgroundColor);
      await slider.press('Home');
      const opaque = await color();
      await slider.press('End');
      assert.notEqual(await color(), opaque);
      await page.tap('#btnBubble');
      assert(await slider.isHidden());
      await page.tap('#btnSound');
      assert.equal(await page.getAttribute('#btnSound', 'aria-pressed'), 'true');
      await page.tap('#btnMic');
      await page.waitForSelector('#scrCall[data-state="listening"]');
      await page.tap('#btnKeys');
      assert(await page.isVisible('#txtSay'));
      await page.fill('#txtSay', '안녕!');
      await page.tap('#typeBar .send');
      await waitForLayer('eyes-think');
      await page.waitForSelector('#stage image[href$="eyes-think.webp"]', { state: 'hidden' });
      await page.tap('#btnToVoice');
      await page.tap('#btnHang');
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#stage .fx-love')).opacity === '1');
      await page.tap('#btnHang');
      await page.waitForSelector('#scrEnd');
    }

    for (const id of Object.keys(friends)) {
      await call(id);
      const portrait = page.locator(`#stage .${id}-portrait`);
      await portrait.waitFor({ timeout: 5000 });
      assert.equal(await page.locator('#stage .connecting').count(), 0);
      assert(await portrait.locator(`image[href$="/${id}/portrait.webp"]`).isVisible());
      await checkVisit();
      assert.equal(await page.locator('#stage .fx-love, #stage .fx-star').count(), 2);
      await page.waitForSelector('#scrCall[data-state="idle"]');
      // The frame which closes the mouth can arrive just after the state changes to idle.
      await portrait.locator('image[href*="mouth-"]:visible').first().waitFor({ state: 'hidden', timeout: 1500 });
      if (id === 'mari') await checkQuestionMark();
      await checkLayout(portrait);
      await checkControls();

      // Intermediate expressions are optional, even on slow or unreliable connections.
      await call(id, 'eyes-think.webp');
      await waitForLayer('mouth-open');
      await waitForLayer('eyes-closed');
      assert(await portrait.isVisible());

      // Losing an optional guest image must not replace the speaking portrait with the SVG fallback.
      for (const file of ['visitor.webp', 'wave.webp', 'hug.webp']) {
        await call(id, file);
        await waitForLayer('mouth-open');
        await page.waitForLoadState('networkidle');
        assert(await portrait.isVisible());
        assert.equal(await page.locator('#stage .invite, #stage .guest, #stage .guest-hearts').count(), 0);
      }

      for (const file of ['portrait.webp', 'eyes-closed.webp', 'mouth-open.webp']) {
        await call(id, file);
        await page.waitForLoadState('networkidle');
        assert.equal(await page.locator('#stage image, #stage .connecting').count(), 0, `${id} with missing ${file}`);
        assert(await page.isVisible('#stage .eye-open'));
        assert(await page.isVisible(id === 'songi' ? '#stage .b-low' : '#stage .m-fill'));
      }
      console.log(id, 'portrait, speech, blinking, guest, hug, thinking, captions, controls and fallback passed');
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
