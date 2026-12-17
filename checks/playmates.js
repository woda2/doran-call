// Repeat a child's requests in a phone-sized call. No microphone or network needed.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const url = 'https://example.test/doran-call/';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(7000);
    await page.clock.install();
    const errors = [];
    let missing;
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const href = route.request().url();
      if (href === url) return route.fulfill({ path: path.join(root, 'index.html') });
      if (href === missing) return route.fulfill({ status: 404 });
      if (href.startsWith(url + 'assets/')) return route.fulfill({ path: path.join(root, href.slice(url.length)) });
      return route.fulfill({ body: '' });
    });
    await page.addInitScript(() => {
      delete window.speechSynthesis;
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        start() {
          window.say = text => {
            this.onresult({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
            this.onend();
          };
        }
        abort() {}
        stop() {}
      };
    });
    const stage = page.locator('#stage svg.friend');
    const visitors = stage.locator('.playmates .playmate:visible');
    async function call(id) {
      await page.goto(url);
      await page.tap('[data-friend="' + id + '"]');
      await page.tap('#btnAccept', { force: true });
      await stage.locator('.' + id + '-portrait').waitFor();
      await page.waitForSelector('#stage .invite');
    }
    async function say(text) {
      await page.tap('#btnMic');
      await page.waitForSelector('#scrCall[data-state="listening"]');
      await page.evaluate(line => window.say(line), text);
    }
    async function visit(text, previous, age = 1300) {
      await say(text);
      // A new request can interrupt the previous visit before the guests leave.
      await page.clock.runFor(50);
      const changed = previous ? ':not([data-move="' + previous.move + '"])' : '';
      await page.waitForSelector('#stage [data-visit="playmates"][data-cast][data-move]' + changed);
      await page.clock.fastForward(age);
      const move = await stage.getAttribute('data-move');
      const cast = (await stage.getAttribute('data-cast')).split(',').sort();
      assert.equal(await visitors.count(), cast.length, text);
      assert.equal(await stage.locator('.guest:visible, .flock:visible, .reef-view:visible').count(), 0, text);
      if (previous) assert.notDeepEqual(cast, previous.cast, text);
      return { move, cast };
    }
    async function checkMotion(reduced) {
      // Sample both the path through the scene and the changing drawing on that path.
      await visitors.first().evaluate(node => {
        const samples = window.samples = { positions: new Set(), frames: new Set() };
        requestAnimationFrame(function sample() {
          if (window.samples !== samples) return;
          samples.positions.add(node.getAttribute('transform'));
          samples.frames.add(node.querySelector('use').getAttribute('x'));
          requestAnimationFrame(sample);
        });
      });
      await page.clock.runFor(560);
      const counts = await page.evaluate(() => {
        const { positions, frames } = window.samples;
        delete window.samples;
        return [positions.size, frames.size];
      });
      if (reduced) assert.deepEqual(counts, [1, 1], 'reduced motion');
      else assert(counts[0] > 1 && counts[1] > 1, 'static visitor: ' + counts);
    }

    await call('mari');
    const visits = [];
    for (let i = 0; i < 6; ++i) {
      if (i === 5) await page.clock.fastForward(8000); // Replay after everyone has left.
      visits.push(await visit(i === 5 ? '또 보여 줘' : '물고기 친구 보여줘', visits.at(-1)));
    }
    assert.equal(new Set(visits.map(v => v.move)).size, 6);
    assert.deepEqual(new Set(visits.flatMap(v => v.cast)), new Set(['red', 'blue', 'black', 'yellow']));
    assert(visits.some(v => v.cast.length === 1) && visits.some(v => v.cast.length === 2));
    console.log('Varied fish visits and replay passed', visits);

    assert.deepEqual(await visit('빨간 물고기랑 검은 물고기 같이 헤엄쳐 줘'), { move: 'swim', cast: ['black', 'red'] });
    await checkMotion(false);
    await page.tap('#stage .invite');
    await page.clock.runFor(220);
    assert.deepEqual(await visitors.evaluateAll(nodes => nodes.map(g => g.querySelector('use').getAttribute('x'))),
      ['-528','-528'], 'fish did not turn to the camera');
    assert.deepEqual(await visit('파란 물고기 빙글빙글'), { move: 'orbit', cast: ['blue'] });
    assert.deepEqual(await visit('이번엔 머리 위로'), { move: 'crown', cast: ['blue'] });
    assert.equal((await visit('물고기 두 마리')).cast.length, 2);
    assert.deepEqual((await visit('검은 물고기 두 마리')).cast, ['black', 'black']);
    await say('그만');
    await page.waitForSelector('#stage [data-visit="playmates"]', { state: 'detached' });
    assert.equal(await visitors.count(), 0);
    for (const key of ['data-cast', 'data-move']) assert.equal(await stage.getAttribute(key), null);
    await say('거북 할아버지 보여 줘');
    await page.waitForSelector('#stage [data-tour="reef"] .reef-view');
    assert.equal(await visitors.count(), 0);
    await page.tap('#btnKeys');
    await page.locator('#chips .chip').filter({ hasText: '물고기 친구 보여 줘' }).tap();
    await stage.locator('.playmate').first().waitFor();
    const firstMove = await stage.getAttribute('data-move');
    await page.locator('#chips .chip').filter({ hasText: '또 보여 줘' }).tap();
    await page.waitForSelector('#stage [data-visit="playmates"]:not([data-move="' + firstMove + '"])');
    assert(await stage.locator('.reef-view').isHidden());
    console.log('Color, count, movement, stop and return to grandpa turtle passed');

    for (const [id, animal] of [['songi', '새'], ['parang', '물고기'], ['santa', '펭귄']]) {
      await call(id);
      const text = animal + ' 친구 보여 줘';
      const first = await visit(text);
      await visit(text, first);
      console.log(id, 'different visitors and paths passed');
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await call('mari');
    await visit('물고기 친구 보여 줘', null, 650);
    await checkMotion(true);
    missing = url + 'assets/friends/fish.webp';
    await call('mari');
    await say('물고기 친구 보여 줘');
    await page.waitForSelector('#stage [data-visit="hello"] .guest');
    assert.equal(await visitors.count(), 0);
    assert.deepEqual(errors, []);
    console.log('Reduced motion and missing artwork fallback passed');
  } finally { await browser.close(); }
})();
