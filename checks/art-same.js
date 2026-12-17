// Builds each friend's drawing from the committed and the working source and compares the markup.
const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const now = fs.readFileSync(require('path').join(__dirname, '..', 'src', 'artifact.html'), 'utf8');
const old = execSync('git -C ' + JSON.stringify(require('path').join(__dirname, '..')) + ' show HEAD:src/artifact.html', { maxBuffer: 1 << 26 }).toString();
const core = (art) => { const js = art.slice(art.indexOf('<script>') + 8); return js.slice(0, js.indexOf('/* ================= capabilities ================= */')); };
(async () => {
  const browser = await chromium.launch();
  const out = {};
  for (const [k, art] of [['old', old], ['now', now]]) {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><meta charset="utf-8"><script>${core(art)}
window.__T = { FRIENDS }; })();</script>`);
    out[k] = await page.evaluate(() => Object.fromEntries(__T.FRIENDS.map((f) => [f.id, f.build('x', '0 56 400 600') + '|' + f.thumb + '|' + JSON.stringify(f.cfg)])));
    await page.close();
  }
  for (const id of Object.keys(out.old)) console.log(id, out.old[id] === out.now[id] ? 'same' : 'changed', out.old[id].length, '->', out.now[id].length);
  await browser.close();
})();
