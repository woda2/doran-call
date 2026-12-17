// Local artwork and simulated Korean speech, with no microphone, provider or key.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const url = 'https://example.test/doran-call/';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(10000);
    await page.clock.install();
    const errors = [];
    let missing;
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const href = route.request().url();
      if (href === url) return route.fulfill({ path: path.join(root, 'index.html') });
      if (href === missing) return route.fulfill({ status: 404 });
      if (href.startsWith(url + 'assets/')) return route.fulfill({ path: path.join(root, href.slice(url.length)) });
      return route.fulfill({ body: '' });
    });
    await page.addInitScript(() => {
      delete window.speechSynthesis;
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        start() {
          window.say = text => {
            this.onresult({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
            this.onend();
          };
        }
        abort() {}
        stop() {}
      };
    });
    const stage = page.locator('#stage svg.friend');
    async function call(id) {
      await page.goto(url);
      await page.tap('[data-friend="' + id + '"]');
      if (id === 'santa') assert.match(await page.innerText('#ringName'), /산타/);
      await page.tap('#btnAccept', { force: true });
      if (missing) return;
      await stage.locator('.' + id + '-portrait').waitFor();
      // Sample actual painted layers. SVG images can have bounding boxes at opacity 0.
      await stage.evaluate(svg => {
        const trace = window.motion = { poses: {}, overlap: [], blink: false, spoke: false };
        const visible = node => node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        requestAnimationFrame(function sample() {
          if (!svg.isConnected) return;
          const key = svg.dataset.visit;
          const arms = [...svg.querySelectorAll('.arms image')].filter(visible);
          const visitors = [...svg.querySelectorAll('.turtle image, .guest image')].filter(visible);
          if (arms.length > 1 || visitors.length > 1) trace.overlap.push(key);
          const arm = arms[0];
          if (key && arm) (trace.poses[key] ||= new Set()).add(['href', 'x', 'y'].map(a => arm.getAttribute(a)).join());
          trace.blink ||= visible(svg.querySelector('image[href$="eyes-closed.webp"]'));
          trace.spoke ||= [...svg.querySelectorAll('image[href*="mouth-"]')].some(visible);
          requestAnimationFrame(sample);
        });
      });
      await page.waitForSelector('#stage .reef-button');
    }
    async function say(text) {
      await page.tap('#btnMic');
      await page.waitForSelector('#scrCall[data-state="listening"]');
      await page.evaluate(line => window.say(line), text);
    }
    async function trip(key, text, previous) {
      await say(text);
      const changed = previous ? ':not([data-act="' + previous + '"])' : '';
      await page.waitForSelector('#stage [data-tour="' + key + '"]' + changed + ' .reef-view', { timeout: 3000 });
      await page.clock.fastForward(3300);
      assert.equal(await stage.getAttribute('data-tour'), key);
      const image = stage.locator('.turtle image:visible');
      const act = await stage.getAttribute('data-act');
      assert.equal(await image.count(), 1, text);
      if (key === 'reef') {
        const file = act === 'swim' ? 'turtle.webp' : 'turtle-play.webp';
        assert((await image.getAttribute('href')).endsWith('/' + file), 'wrong artwork for ' + act);
      }
      return act;
    }
    async function gestures(id) {
      for (const [name, text] of [['highfive', '하이파이브'], ['wave', '손 흔들어 줘'], ['pat', '토닥토닥']]) {
        await say(text);
        await page.waitForSelector('#stage [data-visit="' + name + '"]', { timeout: 3000 });
        await page.clock.runFor(1350);
        assert(await page.evaluate(key => window.motion.poses[key]?.size > 1, name), id + ' static hands during ' + text);
        if (name === 'highfive') {
          // Tap the illustrated palm once the automatic glint has finished.
          await page.clock.runFor(1150);
          const light = stage.locator('.palm-spark');
          assert(await light.isHidden());
          const [x, y] = await light.evaluate(el => {
            const matrix = el.getScreenCTM();
            return [matrix.e, matrix.f];
          });
          await page.touchscreen.tap(x, y);
          await page.clock.runFor(90);
          assert(await light.isVisible(), id + ' missed the high five');
        }
      }
      assert.deepEqual(await page.evaluate(() => window.motion.overlap), [], id + ' overlapping layers');
    }

    await call('mari');
    const acts = [];
    for (let i = 0; i < 5; ++i) {
      acts.push(await trip('reef', i === 2 ? '또 보여 줘' : '거북 할아버지 보여 주세요', acts.at(-1)));
      if (i === 1) {
        await page.tap('#stage .reef-button');
        await page.clock.fastForward(1100);
        assert(await stage.locator('.reef-view').isHidden());
      }
    }
    assert.deepEqual(acts.slice(0, 4).sort(), ['bubbles', 'pearl', 'peek', 'swim']);
    assert.notEqual(acts[3], acts[4], 'repeated at the shuffle boundary');
    await page.clock.fastForward(6000);
    assert.equal(await trip('reef', '거북 할아버지 까꿍'), 'peek');
    await say('그만');
    await stage.locator('.reef-view').waitFor({ state: 'hidden' });
    assert.equal(await stage.getAttribute('data-act'), null);
    await gestures('mari');
    console.log('Grandpa turtle, replay, explicit peek, stop and hands passed', acts);

    for (const id of ['songi', 'parang', 'santa']) {
      await call(id);
      if (id === 'santa') {
        assert.match(await page.innerText('#capFriend'), /산타/);
        await page.clock.runFor(4600);
        assert(await page.evaluate(() => window.motion.spoke && window.motion.blink), 'Santa greeting did not animate');
        await trip('village', '순록 보여 줘');
        await trip('workshop', '곰 인형 보여 줘');
        await trip('tree', '눈사람 보여 줘');
      }
      await gestures(id);
      console.log(id, 'call and gestures passed');
    }
    missing = url + 'assets/santa/portrait.webp';
    await call('santa');
    await page.waitForLoadState('networkidle');
    assert(await stage.locator('.eye-open').first().isVisible(), 'missing Santa fallback');
    assert.equal(await stage.locator('.portrait').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})();
