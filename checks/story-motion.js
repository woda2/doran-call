// Repeat requests in a real phone-sized call with a local recognizer and no paid APIs.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.join(__dirname, "..");
const url = "https://example.test/doran-call/";

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: {width:390,height:844}, isMobile:true, hasTouch:true });
    const errors = [];
    page.setDefaultTimeout(7500);
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", r => {
      const href = r.request().url();
      if (href === url) return r.fulfill({path:path.join(root, "index.html")});
      if (href.startsWith(url + "assets/")) return r.fulfill({path:path.join(root,href.slice(url.length))});
      return r.fulfill({body:""});
    });
    await page.addInitScript(() => {
      delete window.speechSynthesis;
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        start() {
          window.say = text => {
            this.onresult({results:[Object.assign([{transcript:text}],{isFinal:true})]});
            this.onend();
          };
        }
        abort() {}
        stop() {}
      };
    });
    await page.clock.install();
    const hero = page.locator("#stage .friend");
    async function call(id) {
      await page.goto(url);
      await page.tap('[data-friend="' + id +'"]');
      await page.tap("#btnAccept",{force:true});
      await page.waitForSelector("#stage .invite");
      await page.waitForSelector("#stage .reef-button");
    }
    async function say(line) {
      await page.tap("#btnMic");
      await page.waitForSelector('#scrCall[data-state="listening"]');
      await page.evaluate(s=>window.say(s),line);
      await page.clock.runFor(55);
    }
    async function replay(line, name) {
      const takes = [];
      for (let n=0; n<4; n++) {
        await say(n===2 ? "또 보여 줘" : line);
        await page.waitForSelector('#stage [data-visit="'+name+'"][data-take]');
        const take = await hero.getAttribute("data-take");
        assert.notEqual(take,takes.at(-1),name+" repeated");
        takes.push(take);
        await page.clock.fastForward(760);
      }
      assert.equal(new Set(takes.slice(0,3)).size,3,name);
      console.log(name,takes.join(" "));
    }
    await call("mari");
    // Ordinary conversation should also move the arms, with no magic words.
    await page.tap("#btnMic");
    await page.waitForSelector('#stage [data-beat="attend"]');
    await page.clock.runFor(140);
    assert(await hero.locator(".listening-arm").isVisible());
    await page.evaluate(()=>window.say("오늘 공원에 갔어"));
    await page.waitForSelector('#stage [data-beat="ponder"]');
    for (const [line,name] of [["내 얘기 들어 줘","attend"],["생각해 봐","ponder"],
      ["졸린 표정","sleepFace"],["슬픈 표정","sadFace"],["작별 인사해 줘","farewell"]]) {
      await replay(line,name);
      if (name==="ponder") {
        await page.clock.fastForward(1050);
        assert(Number(await hero.locator(".idea").getAttribute("opacity"))>.3);
      }
      if (name==="sadFace") assert(await hero.locator('.actor>image[href$="eyes-sad.webp"]').isVisible());
    }
    await replay("검은 물고기 안아 줘","colorHug");
    const color = () => hero.locator('.pal-scene use[href="#play-sheet"]').getAttribute('y');
    assert.equal(await color(),"-160");
    for (const [word,y] of [["빨간",-32],["파란",-96],["노란",-224]]) {
      await say(word + " 물고기 보여 줘");
      await say(word === "노란" ? "안아 줘" : "그 물고기 안아 줘");
      assert.equal(await color(),String(y));
    }
    await replay("파랑이 불러 줘","duoPeek");
    await replay("둘이 번갈아 말해 줘","duoTalk");
    assert(await hero.locator(".duo-view").isVisible());
    assert.equal(await hero.getAttribute("data-duo-turn"),"mari");
    await page.waitForSelector('#stage [data-duo-turn="parang"]');
    await replay("둘이 같이 인사해 줘","duoWave");
    await say("그만");
    assert.equal(await hero.getAttribute("data-visit"),null);
    assert(await hero.locator(".duo-view").isHidden());
    await call("songi");
    await replay("파랑새가 귓속말해 줘","whisper");
    await call("parang");
    await replay("물고기랑 코 뽀뽀","noseTap");
    await say("물고기 한 마리 보여 줘");
    await page.waitForSelector('#stage [data-visit="playmates"]');
    await say("한 마리 보여 줘");
    assert.equal(await hero.getAttribute("data-visit"),"playmates");
    await say("마리가 보고 싶어");
    assert.equal(await hero.getAttribute("data-visit"),"duoPeek");
    await call("santa");
    const surprises = new Set();
    const layer = hero.locator(".gift-choice");
    for (const [n,selection] of ["파랑이요","빨간색 고를래","tap"].entries()) {
      await say("선물 고를래");
      await page.clock.fastForward(970);
      assert.equal(await page.locator(".gift-pick").count(),2);
      assert.equal(await layer.getAttribute("data-selected"),null);
      if (selection==="tap") await page.tap('.gift-pick[data-color="blue"]');
      else await say(selection);
      await page.clock.runFor(80);
      assert.equal(await layer.getAttribute("data-selected"),n===1?"red":"blue");
      surprises.add(await layer.getAttribute("data-surprise"));
      assert.equal(await page.locator(".gift-pick").count(),0);
    }
    assert.equal(surprises.size,3);
    await say("선물 가게 보여 줘");
    await page.waitForSelector('#stage [data-tour="workshop"]');
    assert.equal(await layer.count(),0);
    await say("선물 고를래");
    await page.tap("#btnHang");
    await page.waitForSelector('[data-beat="farewell"]');
    assert.equal(await page.locator(".gift-pick").count(),0);
    await page.tap("#btnHang");
    await page.waitForSelector("#scrEnd");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await call("parang");
    await say("마리랑 같이 인사해 줘");
    await page.waitForSelector('[data-duo="duoWave"] .duo-view');
    const pair = hero.locator(".duo-mari");
    const still = await pair.getAttribute("transform");
    await page.clock.fastForward(750);
    assert.equal(await pair.getAttribute("transform"),still);
    await say("그만해");
    assert(await hero.locator(".duo-view").isHidden());
    assert.deepEqual(errors,[]);
    console.log("All friend motions, replay, carry-over, gift choices, interruption and farewell passed");
  } finally { await browser.close(); }
})();
