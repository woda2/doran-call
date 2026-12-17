// Renders the whole call stage of one friend as a clean 2:3 picture (layout guide for an illustration).
const { chromium } = require('playwright');
const fs = require('fs');
const who = process.argv[2] || 'mari', out = process.argv[3];
const art = fs.readFileSync(require('path').join(__dirname, '..', 'src', 'artifact.html'), 'utf8');
const css = art.slice(art.indexOf('<style>') + 7, art.indexOf('</style>'));
const js = art.slice(art.indexOf('<script>') + 8);
const core = js.slice(0, js.indexOf('/* ================= capabilities ================= */'));
const html = `<!doctype html><meta charset="utf-8"><style>${css}
html,body{margin:0;height:auto;overflow:hidden;background:#000}*{animation:none!important}
#b{width:1024px;height:1536px;overflow:hidden}#b svg{width:100%;height:100%;display:block}
</style><div id="b"></div><script>${core}
window.__T = { FRIENDS, Face }; })();
const f = __T.FRIENDS.find((x) => x.id === ${JSON.stringify(who)});
const d = document.getElementById('b'); d.innerHTML = f.build('g', '0 56 400 600');
const face = new __T.Face(d.firstElementChild, f.cfg); face.setEmotion('happy'); face.snap();
</script>`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1024, height: 1536 }, deviceScaleFactor: 1 });
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.setContent(html); await page.waitForTimeout(300);
  await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 1024, height: 1536 } });
  await browser.close();
})();
