// Exercise all nine trips under a Pages-style subpath, without a microphone or an API.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const url = 'https://example.test/doran-call/';
// Button order, words on a chip, and a spoken request for the same trip.
const trips = {
  mari: [
    ['reef', /산호|거북/, '거북 할아버지 안녕'],
    ['pearl', /진주|해마/, '진주 보여 줘'],
    ['jelly', /해파리/, '해파리 보여 줘'],
  ],
  songi: [
    ['snow', /눈\s*마을|물개/, '눈 마을 보여 줘'],
    ['sled', /토끼|썰매/, '썰매 보여 줘'],
    ['aurora', /오로라|북극곰/, '오로라 보여 줘'],
  ],
  parang: [
    ['castle', /모래성|꽃게/, '모래성 보여 줘'],
    ['kelp', /문어|미역/, '미역 숲 보여 줘'],
    ['whale', /고래/, '고래 보여 줘'],
  ],
};
const reactions = {
  '사랑해': 'love', '별똥별': 'stars', '노래': 'music', '축하해': 'party', '무지개': 'rainbow',
  '눈꽃': 'snow', '비눗방울': 'bubbles', '반딧불': 'fireflies', '잘 자': 'moon',
  '꽃비': 'flowers', '나비': 'butterflies', '아이스크림': 'icecream', '우산': 'rain', '크레용': 'crayons',
  '종이비행기': 'plane', '선물': 'gift', '해님': 'sun', '풍선': 'balloons',
};
const flocks = ['parade', 'wave', 'circle', 'heart', 'race', 'peekers'];
const gestures = { '박수': 'clap', '사랑해': 'heart', '노래': 'music', '마법 보여 줘': 'magic' };

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(10000);
    await page.clock.install();
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      delete window.speechSynthesis;
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        start() {
          window.sayToFriend = text => {
            this.onresult({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
            this.onend();
          };
        }
        abort() {}
        stop() {}
      };
    });
    let missing;
    await page.route('**/*', route => {
      const request = route.request().url();
      if (request === url) return route.fulfill({ path: path.join(root, 'index.html') });
      if (!request.startsWith(url + 'assets/')) return route.fulfill({ body: '' });
      const file = request.slice(url.length);
      requests.push(file);
      if (file === missing) return route.fulfill({ status: 404 });
      return route.fulfill({ path: path.join(root, file) });
    });

    const stage = page.locator('#stage svg.friend');
    const button = page.locator('#stage .reef-button');
    const wand = page.locator('#stage .magic-button');
    const reef = page.locator('#stage svg.friend[data-visit="reef"]');
    async function call(id, file) {
      missing = file && `assets/${id}/${file}`;
      await page.goto(url);
      requests.length = 0; // The home screen loads all three avatars.
      await page.tap(`.friend-card[data-friend="${id}"]`);
      await page.tap('#btnAccept', { force: true });
      await stage.locator('.' + id + '-portrait').waitFor();
    }
    async function type(text) {
      await page.fill('#txtSay', text);
      await page.tap('#typeBar .send');
    }
    async function expectTrip(key) {
      await page.waitForSelector(`#stage svg.friend[data-visit="reef"][data-tour="${key}"] .reef-view`, { timeout: 3000 });
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      assert(await reef.locator('.guest').isHidden(), 'two visitors in ' + key);
    }
    async function expectEffect(name) {
      await page.waitForSelector(`#stage svg.friend[data-reaction="${name}"] .reaction`, { timeout: 3000 });
      assert.equal(await stage.locator('.reaction').count(), 1, 'overlapping effects: ' + name);
    }
    async function closeTrip() {
      await button.tap();
      await page.clock.fastForward(1100);
      await reef.waitFor({ state: 'detached' });
      assert.equal(await button.getAttribute('aria-pressed'), 'false');
      assert(await stage.locator('.reef-view').isHidden());
      assert(await stage.locator('.turtle-hello').isHidden(), 'greeting left behind after closing');
      assert(await page.isVisible('#stage .invite'));
    }
    async function checkFlocks() {
      const flockButton = page.locator('#stage .flock-button');
      assert.equal(await flockButton.count(), 1, 'expected a single flock button');
      for (const formation of flocks) {
        await flockButton.tap();
        await page.waitForSelector(`#stage svg.friend[data-visit="flock"][data-flock="${formation}"]`);
        await page.clock.fastForward(1800);
        assert.equal(await stage.locator('.flock use:visible').count(), 6, formation);
        assert(await stage.locator('.guest').isHidden(), 'extra visitor during ' + formation);
        await page.clock.fastForward(4000);
        assert.notEqual(await stage.getAttribute('data-visit'), 'flock', formation);
        assert.equal(await stage.getAttribute('data-flock'), null, formation);
        assert(await stage.locator('.flock').isHidden(), 'flock left on screen: ' + formation);
      }
    }
    async function checkGestures() {
      // Playwright's :visible also matches transparent images. Inspect each painted pose.
      await stage.evaluate(svg => {
        const trace = window.armTrace = { seen: {}, overlap: null };
        function sample() {
          if (!svg.isConnected || window.armTrace !== trace) return;
          const poses = [...svg.querySelectorAll('.arms image')]
            .filter(image => image.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
            .map(image => image.getAttribute('href').split('/').pop());
          if (poses.length > 1) trace.overlap = poses;
          const name = svg.dataset.visit;
          if (name && poses.includes(name + '.webp')) trace.seen[name] = true;
          requestAnimationFrame(sample);
        }
        sample();
      });
      for (const [text, name] of Object.entries(gestures)) {
        await type(text);
        await page.waitForSelector(`#stage svg.friend[data-visit="${name}"]`, { timeout: 3000 });
        if (reactions[text]) await expectEffect(reactions[text]);
        await page.clock.runFor(2000);
        assert(await page.evaluate(key => window.armTrace.seen[key], name), 'missing pose: ' + name);
        await page.clock.fastForward(4500);
        assert.equal(await stage.getAttribute('data-reaction'), null, name);
      }
      const overlap = await page.evaluate(() => {
        const poses = window.armTrace.overlap;
        delete window.armTrace;
        return poses;
      });
      assert.equal(overlap, null, 'overlapping poses: ' + overlap);
    }

    for (const [id, places] of Object.entries(trips)) {
      await call(id);
      await button.waitFor();
      assert.equal(await button.count(), 1, id);
      const portrait = stage.locator('.portrait');
      const width = (await portrait.boundingBox()).width;
      const anchor = (await button.boundingBox()).x;
      for (const [key] of places) {
        await button.tap();
        await expectTrip(key);
        await page.clock.fastForward(3200);
        const hello = reef.locator('.turtle-hello');
        await hello.waitFor();
        if (key === 'reef') assert.match(await hello.textContent(), /안녕!/);
        assert(await reef.locator('.turtle image:visible').count(), 'missing visitor in ' + key);
        assert((await portrait.boundingBox()).width < width * .9, 'camera did not move back in ' + key);
        await closeTrip();
        assert.equal(await page.locator('#stage').evaluate(el => el.scrollLeft), 0, 'stage scrolled after ' + key);
        assert(Math.abs((await button.boundingBox()).x - anchor) < 2, 'button moved after ' + key);
      }

      // Request destinations out of order. Advancing to the next one blindly should fail.
      for (const [key, , text] of [...places].reverse()) {
        await page.tap('#btnMic');
        await page.evaluate(line => window.sayToFriend(line), text);
        await expectTrip(key);
        await closeTrip();
      }
      await page.tap('#btnKeys');
      for (const [key, label] of places) {
        await page.locator('#chips .chip').filter({ hasText: label }).first().tap();
        await expectTrip(key);
        await closeTrip();
      }
      await checkFlocks();
      await checkGestures();
      if (id === 'mari') {
        for (const text of ['산호 보여 줘', '거북 할아버지 안녕']) {
          await type(text);
          await expectTrip('reef');
          await closeTrip();
        }
      }
      // Cover the entire vocabulary once and a sample of the extra effects on the other calls.
      const words = id === 'mari' ? Object.keys(reactions) : ['무지개', '나비', '풍선'];
      for (const text of words) {
        if (gestures[text]) continue;
        const effect = reactions[text];
        await type(text);
        await expectEffect(effect);
        await page.clock.fastForward(6500);
        assert.equal(await stage.getAttribute('data-reaction'), null, 'effect did not clear: ' + effect);
      }
      assert(requests.includes(`assets/${id}/${places[0][0]}.webp`), id);
      if (id !== 'mari') assert.deepEqual(requests.filter(file => file.startsWith('assets/mari/')), [], id);
      console.log(id, 'camera, greetings, speech, chips, flocks, gestures and reactions passed');
    }

    // A closed eyelid can last only a few frames. Check it on each animation frame.
    const waitForLayer = file => page.waitForFunction(name =>
      document.querySelector(`#stage .portrait image[href$="/${name}.webp"]`)?.getClientRects().length, file);
    for (const file of ['reef.webp', 'turtle.webp']) {
      await call('mari', file);
      await Promise.all([
        waitForLayer('mouth-open'),
        waitForLayer('eyes-closed'),
        page.waitForSelector('#stage [data-visit="hello"] .guest-hello'),
      ]);
      assert(requests.includes(missing), 'missing asset was never requested: ' + file);
      assert.equal(await button.count(), 0, file);
    }

    // Skip the random pause between visits, checking the first two in order.
    await call('mari');
    await button.waitFor();
    await stage.locator('.guest-hello').waitFor();
    assert.equal(await stage.getAttribute('data-visit'), 'hello');
    await page.clock.fastForward(5000);
    await page.waitForSelector('#stage svg.friend:not([data-visit])');
    await page.clock.fastForward(8000);
    await expectTrip('reef');
    await closeTrip();
    console.log('Mari automatic visits and fallback passed');

    // Each tap must replace the current drawing. The nineteenth tap returns to hearts.
    await page.tap('#btnKeys');
    const order = Object.values(reactions);
    for (const effect of [...order, order[0]]) {
      await wand.tap();
      await expectEffect(effect);
    }
    await type('그만');
    await stage.locator('.reaction').waitFor({ state: 'detached', timeout: 1200 });
    assert.equal(await stage.getAttribute('data-reaction'), null);

    // Reduced motion keeps the chosen pose still and disables movement inside the effect.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await call('parang');
    await button.waitFor();
    await page.clock.fastForward(4500);
    assert.equal(await stage.getAttribute('data-visit'), null, 'unexpected automatic visit');
    await button.tap();
    await expectTrip('castle');
    const pose = () => reef.locator('.turtle image:visible').evaluate(image => [
      image.closest('.turtle').getAttribute('transform'), image.getAttribute('x'), image.getAttribute('y'),
    ]);
    const initial = await pose();
    await wand.tap();
    await expectEffect('love');
    await page.clock.fastForward(1200);
    assert.deepEqual(await pose(), initial, 'moving guest with reduced motion');
    assert.equal(await stage.locator('.reaction *').evaluateAll(nodes =>
      nodes.some(node => node.getAnimations().length)), false, 'moving hearts with reduced motion');
    await closeTrip();
    assert.deepEqual(errors, []);
    console.log('Magic button, stop command and reduced motion passed');
  } finally {
    await browser.close();
  }
})();
