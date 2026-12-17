// Both the source preview and the published page should show one screen at a time.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const site = 'https://example.test/doran-call/';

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
      async function avatar(parent) {
        const img = parent.locator('img:visible');
        await img.waitFor({ timeout: 3000 });
        await img.evaluate(el => el.decode());
      }

      const mari = page.locator('.friend-card').filter({ hasText: '마리' });
      for (const [width, height] of [[320, 568], [844, 390], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await page.goto(site + entry);
        await screen('scrHome');
        assert.equal(await page.evaluate(() => innerWidth), width);
        assert.equal(await page.locator('.friend-card:visible').count(), 3);
        assert.ok(await page.locator('.friend-card').last().evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
        await avatar(mari.locator('.thumb'));
        await page.tap('#btnSettings');
        await screen('scrSettings');
        await page.tap('#btnSaveSettings');
        await screen('scrHome');
        await mari.tap();
        await screen('scrRing');
        assert.match(await page.innerText('#ringName'), /마리/);
        await avatar(page.locator('#ringPortrait'));
        await page.tap('#btnDecline');
        await screen('scrHome');
      }
      missing = true;
      await page.reload();
      await screen('scrHome');
      await mari.locator('.thumb .eye-open').first().waitFor({ timeout: 3000 });
      await mari.tap();
      await screen('scrRing');
      await page.locator('#ringPortrait .eye-open').first().waitFor({ timeout: 3000 });
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Source preview and published page passed at 320px, 844px and 390px');
  } finally {
    await browser.close();
  }
})();
