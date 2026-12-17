// Reproduce: small split-screen pane, touch, real (unmocked) browser features; api.openai.com unreachable or slow.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs');
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(fs.readFileSync(require('path').join(__dirname, '..', 'index.html'))); });
(async () => {
  await new Promise((ok) => srv.listen(8771, ok));
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const out = {};
  for (const [name, vp, net] of [['pane-tall', { width: 384, height: 520 }, 'hang'], ['pane-keyboard', { width: 384, height: 284 }, 'hang'], ['phone', { width: 360, height: 740 }, 'fail'], ['probe-then-save', { width: 384, height: 520 }, 'hang']]) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, locale: 'ko-KR', hasTouch: true, isMobile: true, permissions: ['microphone'] });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 120)); });
    await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await page.route('https://api.openai.com/**', (r) => (net === 'fail' ? r.abort('failed') : new Promise(() => {}))); // never answers
    await page.goto('http://localhost:8771/');
    const r = {};
    await page.tap('#btnSettings');
    await page.fill('#setOaKey', 'sk-proj-test');
    if (name === 'probe-then-save') { await page.tap('#btnTestOa'); await page.waitForTimeout(800); r.note = await page.textContent('#oaState'); }
    r.box = await page.evaluate(() => { const b = document.getElementById('btnSaveSettings'), s = document.getElementById('scrSettings'); const q = b.getBoundingClientRect(); return { top: Math.round(q.top), h: Math.round(q.height), inner: innerHeight, scrollH: s.scrollHeight, clientH: s.clientHeight, canScroll: s.scrollHeight > s.clientHeight }; });
    await page.evaluate(() => document.getElementById('btnSaveSettings').scrollIntoView({ block: 'end' }));
    await page.waitForTimeout(150);
    r.after = await page.evaluate(() => { const b = document.getElementById('btnSaveSettings'); const q = b.getBoundingClientRect(); const el = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return { top: Math.round(q.top), bottom: Math.round(q.bottom), inner: innerHeight, hit: el && (el.id || el.tagName) }; });
    await page.screenshot({ path: name + '.png' });
    try { await page.tap('#btnSaveSettings', { timeout: 3000 }); r.tapped = true; } catch (e) { r.tapped = String(e.message).split('\n')[0]; }
    await page.waitForTimeout(300);
    r.home = await page.evaluate(() => !document.getElementById('scrHome').hidden);
    r.stored = await page.evaluate(() => !!localStorage.getItem('doran.oakey.v1'));
    r.errLine = await page.evaluate(() => document.getElementById('errLine').hidden);
    if (name === 'phone') { // a part of the form that breaks must not trap the guardian on the settings screen
      await page.tap('#btnSettings'); await page.evaluate(() => document.getElementById('setElModel').remove());
      await page.tap('#btnSaveTop'); await page.waitForTimeout(200);
      r.broken = await page.evaluate(() => ({ home: !document.getElementById('scrHome').hidden, shown: !document.getElementById('errLine').hidden, text: document.getElementById('errLine').textContent.slice(0, 90), key: !!localStorage.getItem('doran.oakey.v1') }));
      await page.screenshot({ path: 'errline.png' });
    }
    if (name === 'pane-tall') { await page.tap('#btnSettings'); await page.evaluate(() => { document.getElementById('scrSettings').scrollTop = 700; }); await page.waitForTimeout(100); await page.screenshot({ path: 'sticky.png' });
      r.sticky = await page.evaluate(() => { const b = document.getElementById('btnSaveTop').getBoundingClientRect(); const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return [Math.round(b.top), el && el.id]; }); }
    r.errors = errors;
    out[name] = r;
    await ctx.close();
  }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); srv.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
