// Exercise the real call artwork under a Pages-style subpath, without a microphone or API.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const url = 'https://example.test/doran-call/';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { delete window.speechSynthesis; });
    let missing = '';
    await page.route('**/*', route => {
      const request = route.request().url();
      if (request === url) return route.fulfill({ path: path.join(root, 'index.html') });
      if (request.startsWith(url + 'assets/mari/') && !request.endsWith('/' + missing)) {
        return route.fulfill({ path: path.join(root, request.slice(url.length)) });
      }
      return route.fulfill({ body: '' });
    });
    async function call(friend) {
      await page.goto(url);
      await page.locator('.friend-card').filter({ hasText: friend }).click();
      await page.click('#btnAccept', { force: true });
      await page.waitForLoadState('networkidle');
    }

    await call('마리');
    const portrait = page.locator('#stage .mari-portrait');
    await portrait.waitFor();
    // Poll once per animation frame so the 150 ms blink can't fall between locator retries.
    await page.waitForFunction(() => document.querySelector('#stage image[href$="mouth-open.webp"]').getClientRects().length);
    await page.waitForFunction(() => document.querySelector('#stage image[href$="eyes-closed.webp"]').getClientRects().length);
    await page.waitForFunction(() => ![...document.querySelectorAll('#stage image[href*="eyes-"]')].some(el => el.getClientRects().length));
    assert.equal(await page.locator('#stage .fx-love, #stage .fx-star').count(), 2);
    await page.click('#btnBubble');
    assert(await page.isVisible('#liveBubble'));
    await page.click('#btnBubble');

    await page.waitForSelector('#scrCall[data-state="idle"]');
    assert.equal(await portrait.locator('image[href*="mouth-"]:visible').count(), 0);
    await page.locator('#capSaid').evaluate(el => { el.textContent = '바닷속 이야기야. '.repeat(20); });
    for (const [width, height] of [[390, 844], [320, 568], [844, 390]]) {
      await page.setViewportSize({ width, height });
      const art = await portrait.boundingBox(), bubble = await page.locator('#capFriend').boundingBox();
      assert(art.x + art.width * .31 >= 0 && art.x + art.width * .69 <= width);
      assert(art.y + art.height * .48 <= bubble.y, 'caption covers chin');
      assert(bubble.height > 20 && bubble.y + bubble.height <= (await page.locator('.dock').boundingBox()).y);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    for (missing of ['portrait.webp', 'eyes-closed.webp', 'mouth-small.webp']) {
      await call('마리');
      assert.equal(await page.locator('#stage image').count(), 0);
      assert(await page.isVisible('#stage .eye-open'));
      assert(await page.isVisible('#stage .m-fill'));
    }
    for (const friend of ['송이', '파랑이']) {
      await call(friend);
      assert.equal(await page.locator('#stage image').count(), 0);
      assert(await page.isVisible('#stage .eye-open'));
    }
    assert.deepEqual(errors, []);
    console.log('Mari portrait, blinking, speech, captions and SVG fallback passed');
  } finally {
    await browser.close();
  }
})();
