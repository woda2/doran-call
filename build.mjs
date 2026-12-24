// Builds index.html, served alongside assets/ by GitHub Pages or any static host.
// Drawings, face engine and styles come from src/artifact.html (the Claude artifact version);
// the voice, ears and Claude API parts come from src/standalone.js and src/brain.js,
// and the live conversation and voice playback from src/realtime.js, src/typecast.js and src/live-voice.js.
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";

// The preview lives in src/, while the published page lives beside assets/.
const art = readFileSync("src/artifact.html", "utf8").replaceAll("../assets/", "assets/");
const MARK = "/* ================= capabilities ================= */";

const css = art.slice(art.indexOf("<style>") + 7, art.indexOf("</style>"));
let markup = art.slice(art.indexOf("</style>") + 8, art.indexOf("<script>"));
const js = art.slice(art.indexOf("<script>") + 8);
const core = js.slice(0, js.indexOf(MARK));
if (!css || !markup.includes('id="scrCall"') || !core.includes("class Face")) throw new Error("src/artifact.html no longer has the expected shape");

const keyFields = `
    <div class="field" id="volumeField">
      <label for="setVolume">친구 음량<output id="volumeNum" for="setVolume"></output></label>
      <input id="setVolume" type="range" min="5" max="100" step="5">
      <small>통화 중에는 오른쪽 위 스피커 옆 숫자를 누르세요. 100%에서도 작으면 폰의 미디어 음량을 올려 주세요.</small>
    </div>
    <div class="field" id="androidAudio" hidden>
      <label for="setAudioMode">안드로이드 음량 버튼</label>
      <select id="setAudioMode">
        <option value="media">미디어 음량 우선 (기본)</option>
        <option value="call">통화 방식 (잡음과 메아리 제거)</option>
      </select>
      <small>폰에 따라 옆 버튼이 통화 음량을 바꿀 수 있어요. 이때는 통화 화면의 스피커 옆 숫자를 누르세요. 소리가 울리거나 친구가 말을 잘 못 들으면 통화 방식으로 바꿔 보세요.</small>
    </div>
    <div class="field">
      <label for="setTalk">말하는 방법</label>
      <select id="setTalk"><option value="tap">노란 버튼을 누르고 말하기</option><option value="auto">버튼 없이 자동으로 듣기</option></select>
      <small>버튼을 누르고 말하면, 말이 끝났을 때 알아서 친구에게 전해져요.</small>
    </div>
    <div class="field">
      <div class="keyhead"><label for="setOaKey">OpenAI API 키</label><a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">키 발급받기 ↗</a></div>
      <input id="setOaKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-...">
      <small>OpenAI에 마이크 소리와 별명, 나이, 미리 알려 줄 말을 보내요. 실명 등 개인정보는 넣지 마세요. 만 13세 미만의 개인정보를 보내려면 먼저 OpenAI의 데이터 보관 안 함(ZDR) 설정이 필요해요. 키는 platform.openai.com에서 만들고 개인 기기에만 저장하세요. 통화와 연결 확인, 미리 듣기에 요금이 나올 수 있어요.</small>
      <div class="keyrow"><button class="secondary" id="btnTestOa" type="button">OpenAI 연결 확인</button><span id="oaState" role="status"></span></div>
    </div>
    <div class="field">
      <label for="setOaModel">OpenAI 통화 방식</label>
      <select id="setOaModel"><option value="quick">가볍게 (요금이 적어요)</option><option value="smart">더 똑똑하게 (요금이 더 나와요)</option></select>
    </div>
    <div class="field" id="speechPicker">
      <label for="setOaSpeech">통화할 때 친구 목소리</label>
      <select id="setOaSpeech">
        <option value="openai">OpenAI 대화 + OpenAI 목소리</option>
        <option value="typecast">OpenAI 대화 + 타입캐스트</option>
        <option value="elevenlabs">OpenAI 대화 + ElevenLabs 목소리</option>
      </select>
      <small id="elHint" hidden>두 서비스의 키가 모두 필요해요. 처음에 키만 저장하면 목소리를 자동으로 골라요. 원하는 친구만 OpenAI 목소리로 바꿀 수도 있어요.</small>
      <div class="elvoices" id="oaVoices">
        <div class="elrow"><label for="oaVoice_mari">마리</label><select id="oaVoice_mari"></select><button class="secondary" id="oaTry_mari" type="button">들어 보기</button></div>
        <div class="elrow"><label for="oaVoice_songi">송이</label><select id="oaVoice_songi"></select><button class="secondary" id="oaTry_songi" type="button">들어 보기</button></div>
        <div class="elrow"><label for="oaVoice_parang">파랑이</label><select id="oaVoice_parang"></select><button class="secondary" id="oaTry_parang" type="button">들어 보기</button></div>
        <div class="elrow"><label for="oaVoice_santa">산타</label><select id="oaVoice_santa"></select><button class="secondary" id="oaTry_santa" type="button">들어 보기</button></div>
      </div>
    </div>
    <div class="field" id="tcSettings" hidden>
      <div class="keyhead"><label for="setTcKey">타입캐스트 API 키</label><a href="https://studio.typecast.ai/developers/api" target="_blank" rel="noopener noreferrer">키 발급받기 ↗</a></div>
      <input id="setTcKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="타입캐스트 키 붙여넣기">
      <small>미리 듣기는 이 키만 있으면 돼요. 통화하려면 위에 OpenAI 키도 넣어 주세요. 저장하면 이 브라우저에 키가 남아요.</small>
      <div class="tc-heading">스마트 이모션 <span>자동 적용</span></div>
      <small>친구가 하는 말에 맞춰 감정과 억양이 달라져요. 미리 듣기와 통화에 타입캐스트 크레딧이 쓰여요.</small>
      <div id="tcVoices" class="elvoices"></div>
      <span id="tcState" role="status"></span>
      <small>타입캐스트에는 친구가 읽는 문장만 보내요. 별명이나 대화 내용이 들어갈 수 있어요. 실명 등 개인정보는 쓰지 마세요.</small>
      <small id="tcCredit"></small>
    </div>
    <details class="more" id="moreWays">
    <summary>다른 방법으로 연결하기</summary>
    <div class="more-body">
    <small>OpenAI 연결을 쓸 수 없을 때 적용돼요. OpenAI로 대화할 때는 Claude 키가 필요 없어요.</small>
    <div class="field">
      <label for="setVoice">기기 목소리</label>
      <select id="setVoice"></select>
      <small>기기에 들어 있는 한국어 목소리예요. 기기 설정에서 음성을 더 받으면 여기에 나와요.</small>
      <div class="keyrow"><button class="secondary" id="btnTryVoice" type="button">들어 보기</button><span id="voiceState" role="status"></span></div>
    </div>
    <div class="field" id="elSettings">
      <label for="setElKey">ElevenLabs API 키</label>
      <input id="setElKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ElevenLabs API 키">
      <small>ElevenLabs에는 친구가 읽을 문장만 보내요. 아이 별명이 들어갈 수 있어요. 키는 이 기기에 저장돼요. 통화와 미리 듣기 요금은 OpenAI와 별도예요.</small>
      <label for="setElModel">목소리 만들기</label>
      <select id="setElModel"><option value="quick">더 빠르게 (Flash)</option><option value="rich">더 자연스럽게 (Multilingual)</option></select>
      <small>무료 계정은 기본 목소리를 골라 주세요. 라이브러리 목소리는 유료 요금제가 필요할 수 있어요.</small>
      <div class="keyrow"><button class="secondary" id="btnLoadVoices" type="button">목소리 불러오기</button><span id="elState" role="status"></span></div>
      <div class="elvoices" id="elVoices" hidden>
        <div class="elrow"><label for="elVoice_mari">마리</label><select id="elVoice_mari"></select><button class="secondary" id="elTry_mari" type="button">들어 보기</button></div>
        <div class="elrow"><label for="elVoice_songi">송이</label><select id="elVoice_songi"></select><button class="secondary" id="elTry_songi" type="button">들어 보기</button></div>
        <div class="elrow"><label for="elVoice_parang">파랑이</label><select id="elVoice_parang"></select><button class="secondary" id="elTry_parang" type="button">들어 보기</button></div>
        <div class="elrow"><label for="elVoice_santa">산타</label><select id="elVoice_santa"></select><button class="secondary" id="elTry_santa" type="button">들어 보기</button></div>
      </div>
    </div>
    <div class="field" id="classicBrain">
      <label for="setKey">Claude API 키</label>
      <input id="setKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-...">
      <small>Claude로 대화할 때만 필요해요. 이 기기에만 저장되고, 대화할 때 Anthropic으로만 보내요. 여럿이 쓰는 기기에는 넣지 마세요.</small>
      <div class="keyrow"><button class="secondary" id="btnTestKey" type="button">연결 확인</button><span id="keyState" role="status"></span></div>
    </div>
    <div class="field">
      <label for="setSpeed">대답하는 방식</label>
      <select id="setSpeed"><option value="smart">더 똑똑하게 (조금 기다려요)</option><option value="quick">더 빠르게</option></select>
    </div>
    </div>
    </details>
    `;
const anchor = '<button class="primary" id="btnSaveSettings"';
if (!markup.includes(anchor)) throw new Error("settings anchor not found");
markup = markup.replace(anchor, keyFields + anchor);
const head = "<h2>보호자 설정</h2>";
if (!markup.includes(head)) throw new Error("settings heading not found");
markup = markup.replace(head, `<div class="sethead">${head}<button class="secondary" id="btnSaveTop" type="button">저장</button></div>
    <div class="install">
      <button id="btnInstallApp" type="button" aria-labelledby="installLabel" aria-describedby="installIntro" aria-controls="installHelp" aria-expanded="false">
        <img src="assets/app/icon-192.png" alt="" width="52" height="52">
        <span><strong id="installLabel">앱 다운로드하기</strong><small id="installIntro">홈 화면에서 바로 열어요</small></span>
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>
      </button>
      <div id="installHelp" hidden>
        <p id="installSteps"></p>
        <p id="installBrowser"></p>
        <div class="install-link">
          <input id="appUrl" type="text" readonly aria-label="도란도란 전화 주소" value="https://woda2.github.io/doran-call/">
          <button type="button" class="secondary" id="copyAppUrl">주소 복사</button>
        </div>
      </div>
      <p id="installStatus" role="status"></p>
    </div>`);
// Shown on the home screen so a screenshot tells which build a phone is really running (pages get cached).
let version = "dev";
try { version = String(Number(execSync("git rev-list --count HEAD", { encoding: "utf8" }).trim()) + 1); } catch (e) {}
const grown = "<strong>보호자께</strong>";
if (!markup.includes(grown)) throw new Error("guardian note not found");
markup = markup.replace(grown, `<strong>보호자께 <span class="ver">· 버전 ${version}</span></strong>`);

const extraCss = `
.call[data-mode="voice"] .chips{display:none}
.keyrow{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.keyhead,.tc-heading{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
.keyhead a{color:var(--ink);font-size:.92rem;text-underline-offset:3px;padding:6px 0}
.tc-heading{margin-top:8px;font:1.1rem var(--font-display)}
.tc-heading span{font-size:.88rem;background:var(--ink);color:var(--surface);border-radius:20px;padding:5px 12px}
#tcSettings .elrow button{min-height:44px}
#tcSettings .elrow button[aria-pressed=true]{background:var(--ink);color:var(--surface)}
#tcState{font-size:.95rem;min-height:1.5em;text-align:center;color:var(--ink)}
#tcCredit{border-top:1px solid var(--line);padding-top:8px;overflow-wrap:anywhere}
.elvoices{display:flex;flex-direction:column;gap:8px;margin-top:4px}
.elrow{display:flex;align-items:center;gap:8px}
.elrow label{flex:none;width:3.6em;font-family:var(--font-display);font-size:1rem}
.elrow select{flex:1;min-width:0}
.elrow .secondary{flex:none;padding:8px 12px;font-size:.95rem}
#setOaSpeech,.field .elrow select{font-size:1rem;padding:10px 8px}
#setOaSpeech{border-color:var(--call);font-family:var(--font-display)}
#setElKey{margin-bottom:2px}
#elSettings label[for="setElModel"],#elSettings .keyrow{margin-top:8px}
#btnLoadVoices{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.elrow button:disabled{opacity:.58}
@media(max-width:355px){
  #setOaSpeech{font-size:.93rem}
  .elrow{gap:5px}
  .elrow label{width:3em}
  .elrow .secondary{padding-inline:9px}
}
.keyrow .secondary{padding:8px 16px;font-size:1rem}
.keyrow span{color:var(--ink-soft);font-size:.9rem;flex:1;min-width:10em;overflow-wrap:anywhere}
.sethead{position:sticky;top:-22px;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:12px;background:var(--bg);padding:30px 0 8px;margin:-30px 0 -8px}
.sethead .secondary{flex:none;padding:8px 20px;font-size:1rem}
.install{background:var(--surface);border-radius:22px;box-shadow:0 3px 0 var(--line);border:1px solid var(--line)}
#btnInstallApp{width:100%;padding:12px 14px;display:flex;gap:12px;align-items:center;text-align:left;
  border:0;background:none;border-radius:inherit;color:var(--ink);touch-action:manipulation}
#btnInstallApp img{width:52px;height:52px;border-radius:15px;box-shadow:0 2px 5px #117c9a30}
#btnInstallApp strong{font:1.18rem/1.35 var(--font-display);display:block}
#btnInstallApp small{color:var(--ink-soft);font-size:.88rem}
#btnInstallApp .ic{margin-left:auto;background:#087398;color:white;border-radius:50%;width:40px;height:40px;padding:9px;flex:none}
#btnInstallApp:disabled{cursor:default}
#btnInstallApp:disabled .ic{display:none}
#btnInstallApp:active:not(:disabled){background:var(--bg)}
#installHelp,#installStatus:not(:empty){margin:0 14px;padding:12px 0;border-top:1px solid var(--line);font-size:.94rem}
#installHelp{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;overflow-wrap:anywhere}
.install-link{display:flex;min-width:0;align-items:center;gap:8px;flex-wrap:wrap}
#appUrl{flex:1 1 260px;min-width:0;border:0;background:var(--bg);border-radius:10px;padding:10px;font:14px/1.5 system-ui,sans-serif}
#copyAppUrl{flex:1 0 auto;padding:8px 12px;font-size:1rem;min-height:44px}
@media(max-width:360px){
  #btnInstallApp{gap:9px;padding:12px 10px}
  #btnInstallApp img{width:44px;height:44px;border-radius:12px}
  #btnInstallApp small{font-size:.8rem}
}
.ver{font-weight:400;color:var(--ink-soft);font-size:.85rem}
#errLine{position:fixed;left:8px;right:8px;top:8px;z-index:99;margin:0;background:#FFF3EF;color:#7A1C0C;border:2px solid #E2725B;border-radius:12px;padding:8px 12px;font-size:.8rem;line-height:1.4;overflow-wrap:anywhere}
.more{border-top:2px dashed var(--line);padding-top:12px}
.more summary{font-family:var(--font-display);font-size:1.05rem;cursor:pointer;padding:4px 0}
.more-body{display:flex;flex-direction:column;gap:18px;margin-top:12px}
.more-body>small{color:var(--ink-soft);font-size:.85rem}
`;

const bundled = await build({
  entryPoints: ["src/brain.js"], bundle: true, format: "iife", globalName: "DoranBrain",
  platform: "browser", target: "es2020", minify: true, write: false, legalComments: "none",
});
const brainJs = bundled.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const standalone = ["install", "standalone", "realtime", "typecast", "live-voice"].map(file =>
  readFileSync(`src/${file}.js`, "utf8")).join("\n") + "init();\n})();\n";

const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#087DA9">
<meta name="apple-mobile-web-app-title" content="도란도란 전화">
<meta name="mobile-web-app-capable" content="yes">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="assets/app/icon-180.png">
<link rel="icon" type="image/png" sizes="192x192" href="assets/app/icon-192.png">
<title>도란도란 전화</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jua&family=Gowun+Dodum&display=swap">
<style>
${css}${extraCss}</style>
</head>
<body>
<p id="errLine" role="alert" hidden></p>
<script>
// A problem in the page's own code is shown on the screen, so a screenshot is enough to find it. Tap the line to hide it.
window.__oops = function (m) { try { var el = document.getElementById("errLine"); el.textContent = "문제가 생겼어요. 이 화면을 캡처해 두면 고치는 데 도움이 돼요: " + String(m).slice(0, 220); el.hidden = false; } catch (e) {} };
window.addEventListener("error", function (e) { if (e && e.message) window.__oops(e.message + " @" + (e.lineno || 0) + ":" + (e.colno || 0)); });
window.addEventListener("unhandledrejection", function (e) { var r = e.reason, m = String((r && (r.name + ": " + r.message)) || r); if (!/AbortError|NotAllowedError|play\(\)|interrupted/.test(m)) window.__oops(m); });
document.getElementById("errLine").onclick = function () { this.hidden = true; };
</script>
${markup.replace(/<title>[^<]*<\/title>\s*/, "").replace(/<meta name="claude:viewport-fit-sides"[^>]*>\s*/, "").replace(/<link rel="stylesheet"[^>]*>\s*/, "")}
<script>${brainJs}</script>
<script>
${core}${standalone}</script>
</body>
</html>
`;
writeFileSync("index.html", html);
console.log("index.html", (html.length / 1024).toFixed(0) + " KB");
