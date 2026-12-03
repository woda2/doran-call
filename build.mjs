// Builds index.html: one self-contained page, served as-is by GitHub Pages or any static host.
// Drawings, face engine and styles come from src/artifact.html (the Claude artifact version);
// the voice, ears and Claude API parts come from src/standalone.js and src/brain.js.
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";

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
      <label for="setVoice">목소리</label>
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
    `;
const anchor = '<button class="primary" id="btnSaveSettings"';
if (!markup.includes(anchor)) throw new Error("settings anchor not found");
markup = markup.replace(anchor, keyFields + anchor);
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
`;

const bundled = await build({
  entryPoints: ["src/brain.js"], bundle: true, format: "iife", globalName: "DoranBrain",
  platform: "browser", target: "es2020", minify: true, write: false, legalComments: "none",
});
const brainJs = bundled.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const standalone = readFileSync("src/standalone.js", "utf8");

const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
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
${markup.replace(/<title>[^<]*<\/title>\s*/, "").replace(/<meta name="claude:viewport-fit-sides"[^>]*>\s*/, "").replace(/<link rel="stylesheet"[^>]*>\s*/, "")}
<script>${brainJs}</script>
<script>
${core}${standalone}</script>
</body>
</html>
`;
writeFileSync("index.html", html);
console.log("index.html", (html.length / 1024).toFixed(0) + " KB");
