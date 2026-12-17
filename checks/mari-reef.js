// Exercise Mari's reef under a Pages-style subpath, without a microphone or an API.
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
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      delete window.speechSynthesis;
      window.SpeechRecognition = window.webkitSpeechRecognition = class { start() {} abort() {} stop() {} };
    });
    let missing;
    await page.route('**/*', route => {
      const request = route.request().url();
      if (request === url) return route.fulfill({ path: path.join(root, 'index.html') });
      if (!request.startsWith(url + 'assets/')) return route.fulfill({ body: '' });
      const file = request.slice(url.length);
      if (file.startsWith('assets/mari/')) requests.push(path.basename(file));
      if (file === missing) return route.fulfill({ status: 404 });
      return route.fulfill({ path: path.join(root, file) });
    });

    const stage = page.locator('#stage svg.friend');
    const button = page.locator('#stage .reef-button');
    const reef = page.locator('#stage svg.friend[data-visit="reef"]');
    async function call(id, file) {
      missing = file && 'assets/mari/' + file;
      requests.length = 0;
      await page.goto(url);
      await page.tap(`.friend-card[data-friend="${id}"]`);
      await page.tap('#btnAccept', { force: true });
      await stage.locator('.' + id + '-portrait').waitFor();
    }
    async function closeReef() {
      await button.tap();
      await reef.waitFor({ state: 'detached' });
      assert.equal(await button.getAttribute('aria-pressed'), 'false');
      assert(await stage.locator('.reef-view').isHidden());
      assert(await stage.locator('.turtle-hello').isHidden(), 'greeting left behind after closing');
      assert(await page.isVisible('#stage .invite'));
    }

    await call('mari');
    await button.waitFor();
    const portrait = stage.locator('.portrait');
    const width = (await portrait.boundingBox()).width;
    await button.tap();
    await reef.locator('.reef-view').waitFor();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    await reef.locator('.turtle-hello').waitFor();
    assert.match(await reef.locator('.turtle-hello').textContent(), /안녕!/);
    assert(await reef.locator('.turtle image:visible').count(), 'missing turtle');
    assert(await reef.locator('.guest').isHidden(), 'fish and turtle overlap');
    assert((await portrait.boundingBox()).width < width * .9, 'Mari did not move back');
    await closeReef();

    await page.tap('#btnKeys');
    for (const text of ['산호 보여 줘', '거북 할아버지 안녕']) {
      await page.fill('#txtSay', text);
      await page.tap('#typeBar .send');
      await reef.locator('.reef-view').waitFor({ timeout: 3000 });
      await closeReef();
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
      assert(requests.includes(file), 'missing asset was never requested: ' + file);
      assert.equal(await button.count(), 0, file);
    }
    for (const id of ['songi', 'parang']) {
      await call(id);
      await page.waitForSelector('#stage .invite');
      await page.waitForLoadState('networkidle');
      assert.equal(await button.count(), 0, id);
      assert.deepEqual(requests.filter(file => /^(reef|turtle)/.test(file)), [], id);
    }

    // Skip the random pause between visits, checking the first two in order.
    await page.clock.install();
    await call('mari');
    await button.waitFor();
    await stage.locator('.guest-hello').waitFor();
    assert.equal(await stage.getAttribute('data-visit'), 'hello');
    await page.clock.fastForward(5000);
    await page.waitForSelector('#stage svg.friend:not([data-visit])');
    await page.clock.fastForward(8000);
    await page.waitForSelector('#stage svg.friend[data-visit]');
    assert.equal(await stage.getAttribute('data-visit'), 'reef');
    assert.deepEqual(errors, []);
    console.log('Mari reef, turtle greeting, typed requests, automatic visits and fallback passed');
  } finally {
    await browser.close();
  }
})();
