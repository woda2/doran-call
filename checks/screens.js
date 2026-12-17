// Both the source preview and the published page should show one screen at a time.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const site = 'https://example.test/doran-call/';
const friends = { mari: '마리', songi: '송이', parang: '파랑이', santa: '산타 할아버지' };

(async () => {
  const browser = await chromium.launch();
  try {
    for (const entry of ['src/artifact.html', '']) {
      const page = await browser.newPage({ isMobile: true, hasTouch: true, locale: 'ko-KR' });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      let missing = false;
      await page.route('**/*', route => {
        const url = route.request().url();
        if (url === site + entry) return route.fulfill({ path: path.join(root, entry || 'index.html') });
        if (url.startsWith(site + 'assets/') && !missing) {
          return route.fulfill({ path: path.join(root, url.slice(site.length)) });
        }
        return route.fulfill({ body: '' });
      });

      async function screen(id) {
        const label = `${page.url()} at ${page.viewportSize().width}px`;
        const visible = await page.locator('.screen:visible').evaluateAll(nodes => nodes.map(el => el.id));
        assert.deepEqual(visible, [id], label);
        const overflow = await page.locator('html, body, .screen:visible').evaluateAll(nodes =>
          nodes.filter(el => el.scrollWidth > el.clientWidth).map(el => el.id || el.tagName));
        assert.deepEqual(overflow, [], `${label} horizontal overflow`);
      }
      async function avatar(parent, id) {
        const img = parent.locator('img:visible');
        if (missing) {
          await parent.locator('.eye-open').first().waitFor({ timeout: 3000 });
          assert.equal(await img.count(), 0);
          return;
        }
        await img.waitFor({ timeout: 3000 });
        await img.evaluate(el => el.decode());
        assert.equal(await img.evaluate(el => el.currentSrc), site + 'assets/' + id + '/avatar.webp');
      }

      async function checkFriends() {
        for (const [id, name] of Object.entries(friends)) {
          const card = page.locator(`.friend-card[data-friend="${id}"]`);
          await avatar(card.locator('.thumb'), id);
          await card.tap();
          await screen('scrRing');
          assert((await page.innerText('#ringName')).includes(name));
          assert(await page.locator('#btnAccept').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
          await avatar(page.locator('#ringPortrait'), id);
          await page.tap('#btnDecline');
          await screen('scrHome');
        }
      }

      let santaVoice = 'ash';
      for (const [width, height] of [[320, 568], [844, 390], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await page.goto(site + entry);
        await screen('scrHome');
        assert.equal(await page.evaluate(() => innerWidth), width);
        assert.equal(await page.locator('.friend-card:visible').count(), Object.keys(friends).length);
        assert.ok(await page.locator('.friend-card').last().evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
        await page.tap('#btnSettings');
        await screen('scrSettings');
        if (!entry) {
          assert.equal(await page.locator('#elTry_santa').count(), 1);
          assert.equal(await page.inputValue('#oaVoice_santa'), santaVoice);
          santaVoice = 'ballad';
          await page.selectOption('#oaVoice_santa', santaVoice);
        }
        await page.tap('#btnSaveSettings');
        await screen('scrHome');
        await checkFriends();
      }
      missing = true;
      await page.reload();
      await screen('scrHome');
      await checkFriends();
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Source preview and published page passed at 320px, 844px and 390px');
  } finally {
    await browser.close();
  }
})();
