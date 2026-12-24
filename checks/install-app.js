// Mock the browser's install UI and clipboard. No installation or external requests.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const url = 'https://example.test/doran-call/?v=26&secret=hidden';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/132.0.0.0 Mobile Safari/537.36',
      locale: 'ko-KR', serviceWorkers: 'block',
    });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.fulfill(r.request().url() === url
      ? { path: path.join(__dirname, '..', 'index.html') } : { body: '' }));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'serviceWorker', { get() { throw new DOMException('blocked', 'SecurityError'); } });
      Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { window.copied = text; } } });
      window.prompts = 0;
      window.offer = outcome => {
        const event = new Event('beforeinstallprompt', { cancelable: true });
        event.userChoice = new Promise(resolve => {
          event.prompt = () => { window.prompts++; resolve({ outcome }); return event.userChoice; };
        });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
    });
    const button = page.locator('#btnInstallApp'), help = page.locator('#installHelp');
    const installed = async () => assert(await button.isHidden() || await button.isDisabled());
    const fits = async () => assert(await page.locator('#scrSettings').evaluate(s => s.scrollWidth <= s.clientWidth));

    await page.goto(url);
    await page.tap('#btnSettings');
    assert.match(await button.innerText(), /앱 다운로드하기/);
    await page.selectOption('#setAge', '4');
    await button.tap();
    assert(await help.isVisible());
    assert.match(await page.innerText('#installSteps'), /크롬.*홈 화면에 추가/);
    await fits();
    await page.tap('#copyAppUrl');
    assert.equal(await page.evaluate(() => window.copied), 'https://woda2.github.io/doran-call/');
    await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
    await page.tap('#copyAppUrl');
    assert(await page.locator('#appUrl').evaluate(e => e.selectionStart === 0 && e.selectionEnd === e.value.length));
    assert.match(await page.innerText('#installStatus'), /길게/);
    await page.tap('#btnSaveTop');
    assert(await page.isVisible('#scrHome'));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    assert(await page.evaluate(() => window.offer('dismissed')));
    await page.tap('#btnSettings');
    assert.equal(await page.inputValue('#setAge'), '4');
    assert.equal(await page.evaluate(() => window.prompts), 0);
    await button.tap();
    assert.equal(await page.evaluate(() => window.prompts), 1);
    assert(await page.textContent('#installStatus') || await help.isVisible());
    await button.tap();
    assert.equal(await page.evaluate(() => window.prompts), 1, 'a dismissed prompt is single-use');
    assert(await page.evaluate(() => window.offer('accepted')));
    await button.tap();
    assert.equal(await page.evaluate(() => window.prompts), 2);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await installed();
    await fits();

    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'iPhone Safari' }));
    await page.reload();
    await page.tap('#btnSettings');
    await button.tap();
    assert.match(await page.innerText('#installSteps'), /Safari.*홈 화면에 추가/);
    await fits();

    await page.addInitScript(() => {
      const match = window.matchMedia.bind(window);
      window.matchMedia = query => {
        const result = match(query);
        if (/display-mode:\s*standalone/.test(query)) Object.defineProperty(result, 'matches', { value: true });
        return result;
      };
    });
    await page.reload();
    await page.tap('#btnSettings');
    await installed();
    assert.deepEqual(errors, []);
    console.log('Install prompt, fallback, clean URL, save and standalone passed at 320px and 390px');
  } finally { await browser.close(); }
})();
