// Renders one friend's drawing straight from src/artifact.html: phone call crop, wide crop, thumb, and a row of faces.
const { chromium } = require('playwright');
const fs = require('fs');
const who = process.argv[2] || 'mari', tag = process.argv[3] || 'a';
const art = fs.readFileSync(require('path').join(__dirname, '..', 'src', 'artifact.html'), 'utf8');
const css = art.slice(art.indexOf('<style>') + 7, art.indexOf('</style>'));
const js = art.slice(art.indexOf('<script>') + 8);
const core = js.slice(0, js.indexOf('/* ================= capabilities ================= */'));
const html = `<!doctype html><meta charset="utf-8"><style>${css}
body{margin:0;background:#223;overflow:auto;height:auto}html{height:auto}
.wrap{display:flex;gap:10px;padding:10px;flex-wrap:wrap;align-items:flex-start}
.box{position:relative;overflow:hidden;border-radius:10px;background:#000}.box svg{width:100%;height:100%;display:block}
</style><div class="wrap" id="w"></div><script>${core}
window.__T = { FRIENDS, Face, EMO }; })();
const f = __T.FRIENDS.find((x) => x.id === ${JSON.stringify(who)});
const faces = [];
function add(wd, ht, vb, emo, mouth, id) { const d = document.createElement('div'); d.className = 'box'; d.style.width = wd + 'px'; d.style.height = ht + 'px'; d.innerHTML = f.build(id, vb); document.getElementById('w').append(d);
  const face = new __T.Face(d.firstElementChild, f.cfg); face.setEmotion(emo); face.snap(); if (mouth) { face.mo = mouth[0]; face.mw = mouth[1]; face.apply(1); } faces.push(face); return d; }
add(390, 844, '0 56 400 600', 'happy', null, 'a');
add(390, 844, '0 56 400 600', 'laugh', [0.8, 0.8], 'b');
add(620, 700, '0 56 400 600', 'curious', null, 'c');
add(176, 176, f.thumb, 'happy', null, 'd');
add(88, 88, f.thumb, 'happy', null, 'e');
for (const [i, e] of ['surprised', 'sad', 'love', 'sleepy', 'proud', 'thinking', 'listening'].entries()) add(200, 260, '60 110 280 364', e, e === 'surprised' ? [0.6, 0.2] : null, 'f' + i);
</script>`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 1180 }, deviceScaleFactor: 1 });
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.setContent(html); await page.waitForTimeout(300);
  await page.addStyleTag({ content: '*{animation-play-state:paused!important}' });
  await page.screenshot({ path: `${who}-${tag}.png` });
  const n = await page.evaluate(() => document.querySelector('.box svg').querySelectorAll('*').length);
  console.log('elements in one drawing:', n, errs.length ? 'ERRORS ' + errs.join(' | ') : 'no errors');
  await browser.close();
})();
