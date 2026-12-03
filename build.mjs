// Builds index.html: one self-contained page, served as-is by GitHub Pages or any static host.
// Drawings, face engine and styles come from src/artifact.html (the Claude artifact version);
// the voice, ears and Claude API parts come from src/standalone.js and src/brain.js,
// and the live voice line (OpenAI realtime) from src/realtime.js.
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";

const art = readFileSync("src/artifact.html", "utf8");
const MARK = "/* ================= capabilities ================= */";

const css = art.slice(art.indexOf("<style>") + 7, art.indexOf("</style>"));
let markup = art.slice(art.indexOf("</style>") + 8, art.indexOf("<script>"));
const js = art.slice(art.indexOf("<script>") + 8);
const core = js.slice(0, js.indexOf(MARK));
if (!css || !markup.includes('id="scrCall"') || !core.includes("class Face")) throw new Error("src/artifact.html no longer has the expected shape");

const keyFields = `
    <div class="field">
      <label for="setTalk">말하는 방법</label>
      <select id="setTalk"><option value="tap">노란 버튼을 누르고 말하기</option><option value="auto">버튼 없이 자동으로 듣기</option></select>
      <small>버튼을 누르고 말하면, 말이 끝났을 때 알아서 친구에게 전해져요.</small>
    </div>
    <div class="field">
      <label for="setOaKey">OpenAI API 키</label>
      <input id="setOaKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-...">
      <small>넣으면 친구가 사람 같은 목소리로 바로 듣고 대답해요. ChatGPT와 같은 계정으로 platform.openai.com에서 만들어요. 통화 소리가 OpenAI로 보내지고 쓴 만큼 요금이 나와요. 키는 이 기기에만 저장돼요. 여럿이 쓰는 기기에는 넣지 마세요.</small>
      <div class="keyrow"><button class="secondary" id="btnTestOa" type="button">연결 확인</button><span id="oaState" role="status"></span></div>
      <div class="elvoices">
        <div class="elrow"><label for="oaVoice_mari">마리</label><select id="oaVoice_mari"></select><button class="secondary" id="oaTry_mari" type="button">들어 보기</button></div>
        <div class="elrow"><label for="oaVoice_songi">송이</label><select id="oaVoice_songi"></select><button class="secondary" id="oaTry_songi" type="button">들어 보기</button></div>
        <div class="elrow"><label for="oaVoice_parang">파랑이</label><select id="oaVoice_parang"></select><button class="secondary" id="oaTry_parang" type="button">들어 보기</button></div>
      </div>
    </div>
    <div class="field">
      <label for="setOaModel">OpenAI 통화 방식</label>
      <select id="setOaModel"><option value="quick">가볍게 (요금이 적어요)</option><option value="smart">더 똑똑하게 (요금이 더 나와요)</option></select>
    </div>
    <details class="more" id="moreWays">
    <summary>다른 방법으로 연결하기</summary>
    <div class="more-body">
    <small>OpenAI 키가 없을 때 쓰는 방법이에요. OpenAI 키를 넣었다면 아래는 비워 두어도 돼요.</small>
    <div class="field">
      <label for="setVoice">기기 목소리</label>
      <select id="setVoice"></select>
      <small>기기에 들어 있는 한국어 목소리예요. 기기 설정에서 음성을 더 받으면 여기에 나와요.</small>
      <div class="keyrow"><button class="secondary" id="btnTryVoice" type="button">들어 보기</button><span id="voiceState" role="status"></span></div>
    </div>
    <div class="field">
      <label for="setElKey">AI 목소리 키 (ElevenLabs)</label>
      <input id="setElKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ElevenLabs API 키">
      <small>넣으면 사람처럼 자연스러운 목소리로 말해요. 친구가 하는 말이 ElevenLabs로 보내지고, 키는 이 기기에만 저장돼요.</small>
      <div class="keyrow"><button class="secondary" id="btnLoadVoices" type="button">목소리 불러오기</button><span id="elState" role="status"></span></div>
      <div class="elvoices" id="elVoices" hidden>
        <div class="elrow"><label for="elVoice_mari">마리</label><select id="elVoice_mari"></select><button class="secondary" id="elTry_mari" type="button">들어 보기</button></div>
        <div class="elrow"><label for="elVoice_songi">송이</label><select id="elVoice_songi"></select><button class="secondary" id="elTry_songi" type="button">들어 보기</button></div>
        <div class="elrow"><label for="elVoice_parang">파랑이</label><select id="elVoice_parang"></select><button class="secondary" id="elTry_parang" type="button">들어 보기</button></div>
      </div>
    </div>
    <div class="field">
      <label for="setElModel">AI 목소리 방식</label>
      <select id="setElModel"><option value="rich">더 자연스럽게</option><option value="quick">더 빠르게</option></select>
    </div>
    <div class="field">
      <label for="setKey">Claude API 키</label>
      <input id="setKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-...">
      <small>AI 대화에 필요해요. 이 기기에만 저장되고, 대화할 때 Anthropic으로만 보내요. 여럿이 쓰는 기기에는 넣지 마세요.</small>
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
markup = markup.replace(head, '<div class="sethead">' + head + '<button class="secondary" id="btnSaveTop" type="button">저장</button></div>');
// Shown on the home screen so a screenshot tells which build a phone is really running (pages get cached).
let version = "dev";
try { version = String(Number(execSync("git rev-list --count HEAD", { encoding: "utf8" }).trim()) + 1); } catch (e) {}
const grown = "<strong>보호자께</strong>";
if (!markup.includes(grown)) throw new Error("guardian note not found");
markup = markup.replace(grown, `<strong>보호자께 <span class="ver">· 버전 ${version}</span></strong>`);
const friends = '<ul class="friends" id="friendList"></ul>';
if (!markup.includes(friends)) throw new Error("home anchor not found");
markup = markup.replace(friends, '<p class="notice" id="noticeLine" role="status" hidden></p>\n    ' + friends);

const extraCss = `
.call[data-mode="voice"] .chips{display:none}
.notice{background:var(--surface);border:2px solid var(--sun-ring);border-radius:16px;padding:12px 14px;color:var(--ink);font-size:.95rem;line-height:1.5}
.keyrow{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.elvoices{display:flex;flex-direction:column;gap:8px;margin-top:4px}
.elrow{display:flex;align-items:center;gap:8px}
.elrow label{flex:none;width:3.6em;font-family:var(--font-display);font-size:1rem}
.elrow select{flex:1;min-width:0}
.elrow .secondary{flex:none;padding:8px 12px;font-size:.95rem}
.keyrow .secondary{padding:8px 16px;font-size:1rem}
.keyrow span{color:var(--ink-soft);font-size:.9rem;flex:1;min-width:10em;overflow-wrap:anywhere}
.sethead{position:sticky;top:-22px;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:12px;background:var(--bg);padding:30px 0 8px;margin:-30px 0 -8px}
.sethead .secondary{flex:none;padding:8px 20px;font-size:1rem}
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
const standalone = readFileSync("src/standalone.js", "utf8") + readFileSync("src/realtime.js", "utf8") + "init();\n})();\n";

const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="robots" content="noindex">
<title>도란도란 전화</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jua&family=Gowun+Dodum&display=swap">
<style>
:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px);box-sizing:border-box}
*,*::before,*::after{box-sizing:border-box}
body{margin:0}
img{max-width:100%}
[hidden]{display:none!important}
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
