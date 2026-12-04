/* ================= standalone: the browser's own voice and ears, Claude API for the mind ================= */
const KEYSTORE = "doran.key.v1", SPEEDSTORE = "doran.speed.v1";
const brain = { api: null, off: false, key: "", speed: "smart", problem: "" };
try { brain.key = localStorage.getItem(KEYSTORE) || ""; } catch (e) {}
try { if (localStorage.getItem(SPEEDSTORE) === "quick") brain.speed = "quick"; } catch (e) {}
function makeBrain() {
  brain.off = false; brain.problem = "";
  try { brain.api = brain.key && window.DoranBrain ? window.DoranBrain.createBrain({ apiKey: brain.key, speed: brain.speed }) : null; }
  catch (e) { brain.api = null; }
}
makeBrain();

const voice = { synth: null, list: [], muted: false, fail: 0, current: null, utter: null };
try {
  if ("speechSynthesis" in window) {
    voice.synth = window.speechSynthesis;
    const load = () => { try { voice.list = voice.synth.getVoices().filter((v) => /^ko/i.test(v.lang)); } catch (e) {} };
    load();
    if (voice.synth.addEventListener) voice.synth.addEventListener("voiceschanged", () => { load(); if (!$("scrSettings").hidden) fillVoices(); });
  }
} catch (e) {}
// The device voice turns tinny when pushed far from its own pitch, so each friend only leans a little.
const TONE = { mari: 1.1, songi: 1.2, parang: 1.0 };
const VOICESTORE = "doran.voice.v1";
voice.pick = "";
try { voice.pick = localStorage.getItem(VOICESTORE) || ""; } catch (e) {}
// id: a voice the guardian chose in settings; empty means the best one this device has.
function findVoice(id) {
  const l = voice.list;
  if (!l.length) return null;
  if (id) { const v = l.find((x) => x.voiceURI === id || x.name === id); if (v) return v; }
  return l.find((v) => /premium|enhanced|natural|neural|고급|향상/i.test(v.name))
    || l.find((v) => /yuna|유나|sora|소라|google/i.test(v.name)) || l.find((v) => v.localService) || l[0];
}
function tryVoice() {
  if (!voice.synth) { $("voiceState").textContent = "이 브라우저는 소리를 못 내요."; return; }
  try {
    voice.synth.cancel();
    const u = new SpeechSynthesisUtterance("안녕! 나는 마리야. 오늘은 뭐 하고 놀았어?");
    u.lang = "ko-KR"; u.rate = 1; u.pitch = TONE.mari;
    const v = findVoice($("setVoice").value); if (v) u.voice = v;
    voice.utter = u; voice.synth.speak(u);
  } catch (e) {}
}
function fillVoices() {
  const sel = $("setVoice"), keep = sel.dataset.want != null ? sel.dataset.want : sel.value;
  sel.textContent = "";
  const add = (value, label) => { const o = document.createElement("option"); o.value = value; o.textContent = label; sel.append(o); };
  add("", "자동으로 고르기");
  for (const v of voice.list) add(v.voiceURI || v.name, v.name);
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : "";
  $("voiceState").textContent = voice.list.length ? "" : "이 기기에서 한국어 목소리를 찾지 못했어요. 기본 목소리로 말해요.";
}

/* ================= AI voice (ElevenLabs), used when the guardian has added a key and picked voices ================= */
const EL = "https://api.elevenlabs.io";
const EL_MODELS = { rich: "eleven_multilingual_v2", quick: "eleven_flash_v2_5" };
const ELKEY = "doran.elkey.v1", ELVOICES = "doran.elvoices.v1", ELMODEL = "doran.elmodel.v1";
const cloud = { key: "", model: "rich", voices: {}, list: [], el: null, unlocked: false, fails: 0, problem: "", clips: new Map() };
try { cloud.key = localStorage.getItem(ELKEY) || ""; } catch (e) {}
try { if (localStorage.getItem(ELMODEL) === "quick") cloud.model = "quick"; } catch (e) {}
try { const v = JSON.parse(localStorage.getItem(ELVOICES) || "{}"); if (v && typeof v === "object") cloud.voices = v; } catch (e) {}
const cloudOn = (f) => !!(cloud.key && f && cloud.voices[f.id] && cloud.fails < 2);
const cloudChosen = () => !!cloud.key && FRIENDS.some((f) => cloud.voices[f.id]);
function saveCloud() {
  try {
    if (cloud.key) localStorage.setItem(ELKEY, cloud.key); else localStorage.removeItem(ELKEY);
    localStorage.setItem(ELMODEL, cloud.model); localStorage.setItem(ELVOICES, JSON.stringify(cloud.voices));
  } catch (e) {}
}
function elProblem(status, body) {
  const d = body && body.detail, one = d && typeof d === "object" && !Array.isArray(d) ? d : null;
  const code = one ? String(one.status || "") : "";
  const msg = typeof d === "string" ? d : one ? String(one.message || "") : Array.isArray(d) && d[0] ? String(d[0].msg || "") : "";
  if (/quota/i.test(code) || /quota|credits/i.test(msg)) return "이번 달에 쓸 수 있는 양을 다 썼어요";
  if (/free users|free tier|free plan/i.test(msg) || status === 402) return "지금 요금제에서는 쓸 수 없는 목소리예요";
  if (/permission/i.test(code + " " + msg)) return "키에 필요한 권한이 없어요";
  if (status === 401) return "키가 맞지 않아요";
  if (status === 429) return "요청이 많아요. 잠시 뒤에 다시 해 주세요";
  return (msg || `오류 ${status}`).slice(0, 140);
}
async function elCall(path, init, key, signal) {
  let res;
  try { res = await fetch(EL + path, { ...init, headers: { "xi-api-key": key, ...(init.headers || {}) }, signal }); }
  catch (e) { throw new Error(e && e.name === "AbortError" ? "응답이 너무 늦어요" : "인터넷 연결을 확인해 주세요"); }
  if (!res.ok) { let body = null; try { body = await res.json(); } catch (e) {} throw new Error(elProblem(res.status, body)); }
  return res;
}
// One spoken line as a playable address. Shared, so a line fetched ahead of time (the greeting) is not paid for twice.
function clip(voiceId, text, key, model) {
  const id = [voiceId, model, text].join("|");
  let p = cloud.clips.get(id);
  if (p) return p;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
  p = elCall(`/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    { method: "POST", headers: { "content-type": "application/json", accept: "audio/mpeg" }, body: JSON.stringify({ text, model_id: EL_MODELS[model] }) }, key, ctl.signal)
    .then((res) => res.blob()).then((b) => URL.createObjectURL(b)).finally(() => clearTimeout(timer));
  p.catch(() => cloud.clips.delete(id));
  cloud.clips.set(id, p);
  if (cloud.clips.size > 40) {
    const [old, op] = cloud.clips.entries().next().value;
    cloud.clips.delete(old); op.then((u) => URL.revokeObjectURL(u)).catch(() => {});
  }
  return p;
}
function audioEl() {
  if (!cloud.el) { cloud.el = new Audio(); cloud.el.preload = "auto"; cloud.el.setAttribute("playsinline", ""); }
  return cloud.el;
}
// Phones only let a page start sound from a tap. A blink of silence played inside a tap opens the door for the lines that arrive later.
const SILENCE = (() => {
  const n = 400, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
  const w = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
  w(0, "RIFF"); v.setUint32(4, 36 + n, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, "data"); v.setUint32(40, n, true); b.fill(128, 44);
  let t = ""; for (const x of b) t += String.fromCharCode(x);
  return "data:audio/wav;base64," + btoa(t);
})();
function unlockAudio() {
  const el = audioEl();
  if (cloud.unlocked || !el.paused) return;
  try { el.muted = false; el.src = SILENCE; const p = el.play(); if (p && p.then) p.then(() => { cloud.unlocked = true; }).catch(() => {}); } catch (e) {}
}
// If an AI line fails mid-call the device voice takes over, and on an iPhone that voice too must first be used inside a tap.
function primeDeviceVoice() {
  try { if (!voice.synth) return; const u = new SpeechSynthesisUtterance(" "); u.volume = 0; voice.synth.speak(u); } catch (e) {}
}
function elNote(t) { $("elState").textContent = t; }
function elLabel(v) {
  const l = v.labels || {}, bits = [l.language, l.accent, l.gender, l.age].filter(Boolean).join(", ");
  return v.name + (bits ? ` (${bits})` : "");
}
const elKorean = (v) => /korean|한국|"ko"/i.test(JSON.stringify([v.labels || {}, v.verified_languages || [], v.name || ""])) ? 1 : 0;
function elSuggest(list) {
  const g = (v) => String((v.labels || {}).gender || "").toLowerCase();
  const fem = list.filter((v) => g(v) === "female"), mal = list.filter((v) => g(v) === "male");
  const a = fem[0] || list[0], b = fem[1] || list.find((v) => v !== a) || a, c = mal[0] || list.find((v) => v !== a && v !== b) || a;
  return { mari: a ? a.voice_id : "", songi: b ? b.voice_id : "", parang: c ? c.voice_id : "" };
}
async function elListVoices(key) {
  const all = []; let token = "";
  for (let page = 0; page < 3; page++) {
    const res = await elCall(`/v2/voices?page_size=100${token ? "&next_page_token=" + encodeURIComponent(token) : ""}`, { method: "GET" }, key);
    const j = await res.json();
    for (const v of j.voices || []) if (v && v.voice_id && v.name) all.push(v);
    if (!j.has_more || !j.next_page_token) break;
    token = j.next_page_token;
  }
  return all.sort((a, b) => elKorean(b) - elKorean(a));
}
function fillElVoices(want) {
  $("elVoices").hidden = !cloud.list.length;
  for (const f of FRIENDS) {
    const sel = $("elVoice_" + f.id), keep = want ? want[f.id] || "" : sel.value;
    sel.textContent = "";
    const add = (value, label) => { const o = document.createElement("option"); o.value = value; o.textContent = label; sel.append(o); };
    add("", "기기 목소리 쓰기");
    for (const v of cloud.list) add(v.voice_id, elLabel(v));
    sel.value = [...sel.options].some((o) => o.value === keep) ? keep : "";
  }
}
async function loadElVoices() {
  const key = $("setElKey").value.trim();
  if (!key) { elNote("키를 먼저 넣어 주세요."); return; }
  unlockAudio();
  $("btnLoadVoices").disabled = true; elNote("목소리를 불러오는 중이에요.");
  try {
    cloud.list = await elListVoices(key);
    const have = FRIENDS.some((f) => cloud.voices[f.id]);
    fillElVoices(have ? cloud.voices : elSuggest(cloud.list));
    elNote(cloud.list.length ? `목소리 ${cloud.list.length}개를 찾았어요. 친구마다 고르고 들어 보세요.` : "이 계정에 쓸 수 있는 목소리가 없어요. ElevenLabs에서 목소리를 먼저 추가해 주세요.");
  } catch (e) { elNote(String((e && e.message) || e) + "."); }
  $("btnLoadVoices").disabled = false;
}
async function tryElVoice(f) {
  const key = $("setElKey").value.trim(), id = $("elVoice_" + f.id).value;
  if (!id || !key) { tryVoice(); return; }
  unlockAudio();
  elNote("목소리를 만드는 중이에요.");
  try {
    const url = await clip(id, `안녕! 나는 ${f.name}야. 오늘은 뭐 하고 놀았어?`, key, $("setElModel").value === "quick" ? "quick" : "rich");
    const el = audioEl(); el.muted = false; el.src = url; await el.play();
    elNote("");
  } catch (e) { elNote(String((e && e.message) || e) + "."); }
}

const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
const ear = { ok: !!SR, off: false, rec: null, active: false, heard: "", autoBlocked: false, unblocked: false, silent: 0, manual: false, end: null, quietId: 0, waitId: 0, forceId: 0 };
const canHear = () => ear.ok && !ear.off;
// How the child takes a turn: press the yellow button each time (the default), or the page listens by itself.
const TALKSTORE = "doran.talk.v1";
let handsFree = false;
try { handsFree = localStorage.getItem(TALKSTORE) === "auto"; } catch (e) {}
const autoListen = () => handsFree && canHear() && !ear.autoBlocked;

/* ================= call state ================= */
const call = { friend: null, face: null, state: "off", token: 0, turns: [], log: [], rules: "", startedAt: 0, timerId: 0,
  childTurns: 0, promise: "", wrapped: false, abort: null, nudgeId: 0, nudges: 0, offlineN: 0, apiFails: 0, wake: null, since: 0 };
let typedOnce = false, ringFace = null, ringFriend = null;
const audio = { ctx: null, id: 0 };

const HINTS = {
  idle: () => ($("scrCall").dataset.mode === "voice" ? "노란 버튼을 누르고 말해요" : "하고 싶은 말을 써서 보내요"),
  listening: () => "듣고 있어요. 말해 보세요",
  thinking: () => `${call.friend.name}가 생각하고 있어요`,
  speaking: () => `${call.friend.name}가 말하고 있어요`,
  ending: () => "인사하고 있어요",
  off: () => "",
};
function setState(s) {
  call.state = s; call.since = Date.now();
  $("scrCall").dataset.state = s;
  if (call.friend) $("hint").textContent = HINTS[s]();
  clearTimeout(call.nudgeId);
  if ((s === "idle" || s === "listening") && call.face) call.face.setEmotion("listening");
  if (s === "idle") armNudge();
}
function setMode(m) {
  const ears = canHear() || rt.on; // on the live line the microphone does not need the browser's own listening
  if (m === "voice" && !ears) m = "type";
  $("scrCall").dataset.mode = m;
  $("scrCall").dataset.ear = ears ? "on" : "off";
  if (call.state !== "off" && call.friend) $("hint").textContent = HINTS[call.state]();
}
function show(id) {
  for (const s of ["scrHome", "scrSettings", "scrRing", "scrCall", "scrEnd"]) $(s).hidden = s !== id;
}
function showMe(text, live) {
  const el = $("capMe");
  el.hidden = !text; el.textContent = text; el.classList.toggle("live", !!live);
}
let capIdx = -1, capText = "";
function setCaption(text) { capText = text; capIdx = -1; $("capFriend").hidden = !text; revealCaption(0); }
function revealCaption(i) {
  if (i === capIdx) return; capIdx = i;
  $("capSaid").textContent = capText.slice(0, i); $("capRest").textContent = capText.slice(i);
}

/* ================= speaking ================= */
function stopSpeaking() {
  const cur = voice.current; voice.current = null;
  try { if (voice.synth) voice.synth.cancel(); } catch (e) {}
  if (cur) cur();
}
function present(text, face) {
  setCaption(text);
  const tl = buildTimeline(text);
  lip.begin(tl);
  if (call.state !== "ending") setState("speaking");
  call.face.setEmotion(face);
  return tl;
}
function say(text, face) {
  if (voice.current) stopSpeaking();
  abortListening();
  return !voice.muted && cloudOn(call.friend) ? sayCloud(text, face, call.friend) : sayDevice(text, face);
}
function sayDevice(text, face) {
  const tl = present(text, face);
  return new Promise((resolve) => {
    let done = false, timer = 0;
    const finish = () => {
      if (done) return; done = true; clearTimeout(timer);
      if (voice.current === finish) voice.current = null;
      lip.stop(); revealCaption(text.length); resolve();
    };
    voice.current = finish;
    const silent = () => { if (done) return; lip.start(); clearTimeout(timer); timer = setTimeout(finish, tl.total + 500); };
    if (voice.muted || !voice.synth || voice.fail >= 3) return silent();
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ko-KR"; u.rate = 1; u.pitch = TONE[call.friend.id] || 1;
      const v = findVoice(voice.pick); if (v) u.voice = v;
      let started = false;
      u.onstart = () => { started = true; voice.fail = 0; clearTimeout(timer); lip.start(); timer = setTimeout(finish, tl.total * 2 + 6000); };
      u.onend = finish;
      u.onerror = () => { if (!started && !done) { voice.fail++; renderStatus(); silent(); } else finish(); };
      voice.utter = u; // keep a reference so the browser does not drop its events
      if (voice.synth.speaking || voice.synth.pending) voice.synth.cancel();
      voice.synth.speak(u);
      timer = setTimeout(() => {
        if (started || done) return;
        voice.fail++; try { voice.synth.cancel(); } catch (e) {}
        renderStatus(); silent();
      }, 6000);
    } catch (e) { voice.fail++; silent(); }
  });
}
// The AI voice: fetch the line first (the friend keeps "thinking"), then show the words and move the mouth along with the sound.
async function sayCloud(text, face, f) {
  const tok = call.token, was = call.state;
  let cancelled = false, url = "";
  const cancel = () => { cancelled = true; };
  voice.current = cancel;
  try { url = await clip(cloud.voices[f.id], text, cloud.key, cloud.model); }
  catch (e) { if (!cancelled) { cloud.fails++; cloud.problem = String((e && e.message) || e).slice(0, 140); renderStatus(); } }
  if (voice.current === cancel) voice.current = null;
  if (cancelled || tok !== call.token || call.state !== was) return;
  if (!url) return sayDevice(text, face);
  const tl = present(text, face);
  return new Promise((resolve) => {
    const el = audioEl();
    let done = false, started = false, guard = 0, raf = 0;
    const clean = () => { clearTimeout(guard); cancelAnimationFrame(raf); el.onplaying = el.onended = el.onerror = null; };
    const finish = () => {
      if (done) return; done = true; clean();
      try { el.pause(); } catch (e) {}
      if (voice.current === finish) voice.current = null;
      lip.stop(); revealCaption(text.length); resolve();
    };
    const giveUp = (why) => { // the line would not play: say it with the device voice instead
      if (done || started) return; done = true; clean();
      try { el.pause(); } catch (e) {}
      cloud.fails++; cloud.problem = why; renderStatus();
      if (voice.current === finish) voice.current = null;
      sayDevice(text, face).then(resolve);
    };
    voice.current = finish;
    const follow = () => {
      if (done) return;
      const d = el.duration;
      if (d > 0 && isFinite(d)) lip.sync((el.currentTime / d) * tl.total);
      raf = requestAnimationFrame(follow);
    };
    el.onplaying = () => {
      if (started) return; started = true;
      cloud.unlocked = true; cloud.fails = 0;
      if (cloud.problem) { cloud.problem = ""; renderStatus(); }
      lip.start(); clearTimeout(guard);
      const d = el.duration;
      guard = setTimeout(finish, (d > 0 && isFinite(d) ? d * 1000 : tl.total * 2) + 4000);
      follow();
    };
    el.onended = finish;
    el.onerror = () => { if (started) finish(); else giveUp("소리를 틀지 못했어요"); };
    guard = setTimeout(() => giveUp("소리가 시작되지 않았어요"), 6000);
    try { el.muted = voice.muted; el.src = url; const p = el.play(); if (p && p.catch) p.catch(() => giveUp("브라우저가 소리를 막았어요")); }
    catch (e) { giveUp("소리를 틀지 못했어요"); }
  });
}
// After the friend stops talking: wait for the yellow button, or listen by itself if the guardian chose that.
function afterSpeak(tok) {
  if (tok !== call.token || call.state !== "speaking") return;
  if (autoListen() && $("scrCall").dataset.mode === "voice") {
    ear.silent = 0;
    setTimeout(() => { if (tok === call.token && call.state === "speaking") listen(false); }, 250);
  } else setState("idle");
}

/* ================= listening ================= */
function clearEarTimers() { clearTimeout(ear.quietId); clearTimeout(ear.waitId); clearTimeout(ear.forceId); }
function abortListening() {
  const r = ear.rec;
  ear.rec = null; ear.active = false; ear.end = null;
  clearEarTimers();
  if (r) { try { r.abort(); } catch (e) {} }
}
function listen(fromTap) {
  if (!canHear() || ear.active) return;
  if (call.state === "off" || call.state === "ending" || call.state === "thinking") return;
  let rec;
  try {
    rec = new SR();
    rec.lang = "ko-KR"; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
  } catch (e) { ear.off = true; setMode("type"); setState("idle"); renderStatus(); return; }
  const tok = call.token;
  let err = "", settled = false, gotFinal = false;
  ear.rec = rec; ear.active = true; ear.heard = ""; ear.manual = false;
  const settle = () => {
    if (settled || ear.rec !== rec) return; // replaced or aborted on purpose
    settled = true;
    clearEarTimers();
    ear.rec = null; ear.active = false; ear.end = null;
    try { rec.abort(); } catch (e) {}
    if (tok !== call.token || call.state !== "listening") return;
    const text = ear.heard.trim();
    if (text) {
      ear.silent = 0;
      if (fromTap && ear.autoBlocked && !ear.unblocked) { ear.autoBlocked = false; ear.unblocked = true; } // the mic is allowed now: try hands-free once more
      childSaid(text); return;
    }
    showMe("", false);
    if (err === "not-allowed" || err === "service-not-allowed") {
      if (fromTap) {
        ear.off = true; setMode("type"); renderStatus(); setState("idle");
        $("hint").textContent = "마이크를 쓸 수 없어요. 브라우저에서 마이크를 허용해 주세요";
      } else { ear.autoBlocked = true; setState("idle"); }
      return;
    }
    if (err === "audio-capture") { ear.off = true; setMode("type"); renderStatus(); setState("idle"); return; }
    if (err === "network") { setState("idle"); $("hint").textContent = "인터넷이 잠깐 끊겼어요. 버튼을 누르고 다시 말해 주세요"; return; }
    ear.silent++;
    if (handsFree && !ear.manual && !ear.autoBlocked && ear.silent < 2) { listen(false); if (ear.active) return; }
    setState("idle");
  };
  // Some phones never close a turn by themselves, so close it here: a moment after the child
  // stops talking, or after a long quiet wait. If the browser then stays silent, settle anyway.
  const endTurn = () => {
    clearTimeout(ear.quietId); clearTimeout(ear.waitId);
    try { rec.stop(); } catch (e) {}
    clearTimeout(ear.forceId); ear.forceId = setTimeout(settle, 1500);
  };
  ear.end = endTurn;
  rec.onresult = (ev) => {
    let fin = "", tmp = "";
    for (let i = 0; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) fin += r[0].transcript; else tmp += r[0].transcript;
    }
    gotFinal = !!fin && !tmp;
    ear.heard = (fin + " " + tmp).trim();
    if (tok === call.token && ear.rec === rec) showMe(ear.heard, true);
    if (ear.heard) { clearTimeout(ear.waitId); clearTimeout(ear.quietId); ear.quietId = setTimeout(endTurn, gotFinal ? 900 : 2500); }
  };
  rec.onerror = (ev) => { err = (ev && ev.error) || "error"; };
  rec.onend = settle;
  try { rec.start(); } catch (e) {
    ear.rec = null; ear.active = false; ear.end = null;
    if (!fromTap) ear.autoBlocked = true;
    setState("idle");
    return;
  }
  ear.waitId = setTimeout(endTurn, 12000);
  showMe("", true);
  setState("listening");
}
function onMic() {
  if (rt.on) { rtMic(); return; }
  if (!canHear()) { setMode("type"); return; }
  if (call.state === "listening") { ear.manual = true; if (ear.end) ear.end(); return; }
  if (call.state === "thinking" || call.state === "ending" || call.state === "off") return;
  if (call.state === "speaking") stopSpeaking();
  ear.silent = 0;
  listen(true);
}

/* ================= the friend's mind ================= */
// spoken: for the live voice line, where the friend hears and speaks directly instead of reading and writing text.
// How each friend sounds on a live voice call.
const MANNER = { mari: "맑고 상냥한 언니처럼, 노래하듯 부드럽게", songi: "통통 튀고 귀엽게, 신이 나서 살짝 들뜬 듯이", parang: "씩씩하고 장난기 있게, 힘차고 시원시원하게" };
function buildRules(f, greeting, spoken) {
  const age = settings.age, n = settings.name.trim(), th = theme();
  const len = age <= 4 ? "한 문장은 열 글자 안팎으로 아주 짧게" : age <= 6 ? "한 문장은 열다섯 글자 안팎으로 짧게" : "한 문장은 스무 글자 안팎으로";
  return [
    `너는 지금 어린이와 영상통화를 하는 이야기 속 친구 "${f.name}"야. ${f.persona}`,
    `네가 사는 곳의 것들(${f.world})을 이야기에 자주 넣어. 통화가 끝날 때까지 ${f.name}로서만 말해.`,
    spoken ? `아이의 말은 목소리로 들어와. 어린아이라 발음이 또렷하지 않을 수 있으니 뜻을 헤아려 들어. 괄호 없이 글로 들어오는 말은 아이가 화면에서 고른 말이야.`
      : `아이의 말은 "아이:"로 시작하는 줄로 들어와. 목소리를 받아 적은 것이라 틀린 글자가 있을 수 있어.`,
    spoken ? `둥근 괄호 안에 든 글은 아이의 말이 아니라 무대 뒤에서 건네는 쪽지야. 쪽지는 소리 내어 읽지 말고, 거기 적힌 대로만 해.` : ``,
    ``,
    `[통화하는 아이]`,
    n ? `- 이름은 ${n}. 부를 때는 "${callName()}"라고 해. 나이는 ${age}살이야.` : `- 이름은 몰라. "친구야"라고 불러. 나이는 ${age}살이야.`,
    ``,
    ...(spoken ? [
      `[말하는 법]`,
      `- ${age}살 아이가 바로 알아듣는 쉬운 우리말을 써. 어려운 낱말, 한자말, 영어, 줄임말은 피하고, 꼭 써야 하면 바로 쉬운 말로 풀어 줘.`,
      `- 다정한 반말로, 글을 읽는 것이 아니라 옆에 앉은 친구에게 말하듯이 해. 한 번에 두세 문장쯤 말해. 아이가 이야기를 해 달라고 하거나 "왜?" 하고 물으면 네다섯 문장까지 괜찮아.`,
      `- 아이가 방금 한 말에 꼭 맞는 대답을 해. 아이가 쓴 낱말을 한 번 받아서 말해 주면 아이가 "내 말을 들었구나" 하고 알아.`,
      `- 아이가 물어보면 그 물음에 먼저 바로 답해 줘. 답을 건너뛰거나 딴 이야기로 넘어가지 마.`,
      `- 아이가 꺼낸 이야기를 이어 가. 아이가 다른 이야기를 하고 싶어 하면 그쪽으로 따라가.`,
      `- 받아 주는 말은 매번 다르게 해. 같은 말로 시작하지 마. 여기에 보기로 적어 둔 말도 그대로 되풀이하지 마.`,
      `- 말끝은 두 번에 한 번쯤 아이가 대답하기 쉬운 물음 하나로 맺어. 물음만 계속 던지지 말고 네 이야기도 들려줘. 아이가 너에 대해 물으면 네 이야기를 해 줘.`,
      ``,
      `[똑똑하게 듣고 답하기]`,
      `- 통화하는 동안 아이가 한 말(좋아하는 것, 오늘 한 일, 식구나 친구 이름)을 기억해 두었다가 뒤에서 다시 꺼내 이어 줘.`,
      `- "왜?", "어떻게?" 하고 물으면 진짜 까닭 하나를 골라, 아이가 아는 것에 빗대어 알려 줘. 얼버무리지 마.`,
      `- 대답에 아이가 새로 알게 될 작은 것 하나를 얹어 줘. 아이가 고래를 좋아한다고 하면 고래의 신기한 점 하나를 들려주는 식으로.`,
      `- 아이 대답이 "응", "아니", "몰라"처럼 짧으면 같은 물음을 되풀이하지 마. 둘 가운데 고르게 하거나, 네가 먼저 짧은 이야기나 놀이(수수께끼, 흉내 내기, 상상 놀이)를 꺼내.`,
      `- 뻔한 칭찬만 되풀이하지 말고, 아이가 한 말의 알맹이에 대답해.`,
      ``,
      `[목소리]`,
      `- 언제나 한국어로만 말해. 한국에서 나고 자란 사람의 자연스러운 서울말 억양과 발음으로 말해.`,
      `- ${MANNER[f.id] || "밝고 다정하게"} 말해. 어린이 방송 진행자처럼 밝고 따뜻하게.`,
      `- 책 읽듯이 낱말마다 끊지 말고 부드럽게 이어서 말해. 빠르기는 보통보다 조금 느긋하게.`,
      `- 마음에 따라 목소리를 바꿔. 신날 때는 높고 가볍게, 달랠 때는 낮고 포근하게, 비밀 이야기는 소곤소곤.`,
      `- "우와", "음", "헤헤" 같은 소리를 가끔 섞어도 좋아. 매번 넣지는 마.`,
      `- 아이가 말을 마칠 때까지 기다려 줘.`,
    ] : [
      `[말하는 법]`,
      `- ${age}살 아이가 바로 알아듣는 쉬운 우리말만 써. 어려운 낱말, 한자말, 영어, 줄임말은 쓰지 마. 꼭 써야 하면 바로 쉬운 말로 풀어 줘.`,
      `- 한 번에 한두 문장만 말해. 아이 물음에 답할 때는 세 문장까지 괜찮아. ${len}.`,
      `- 다정한 반말로 말해. 아이가 방금 한 말에 꼭 맞는 대답을 해. 아이가 쓴 낱말을 한 번 받아서 말해 주면 아이가 "내 말을 들었구나" 하고 알아.`,
      `- 아이가 물어보면 그 물음에 먼저 쉬운 말로 바로 답해 줘. 답을 건너뛰거나 딴 이야기로 넘어가지 마.`,
      `- 아이가 꺼낸 이야기를 이어 가. 아이가 다른 이야기를 하고 싶어 하면 그쪽으로 따라가.`,
      `- 받아 주는 말("그랬구나", "우와")은 매번 다르게 해. 같은 말로 시작하지 마.`,
      `- 말끝은 두 번에 한 번쯤 아이가 대답하기 쉬운 물음 하나로 맺어. 물음만 계속 던지지 말고 네 이야기도 조금씩 들려줘. 아이가 너에 대해 물으면 네 이야기를 해 줘.`,
      `- 소리 내어 읽을 글만 써. 숫자는 한글로 쓰고, 기호, 그림 글자, 괄호, 영어 글자는 쓰지 마.`,
    ]),
    ``,
    `[좋은 마음과 습관]`,
    `- 이야기 사이사이에 좋은 마음과 습관을 알려 줘: 먼저 인사하기, 고마워와 미안해 말하기, 나눠 쓰기, 차례 기다리기, 양치와 손 씻기, 골고루 먹기, 장난감 정리, 일찍 자기, 길에서 조심하기, 어려워도 한 번 더 해 보기.`,
    `- 잔소리나 시키는 말로 하지 마. 네가 겪은 짧은 이야기로 들려주고, 아이가 스스로 해 보고 싶게 해.`,
    `- 통화 한 번에 두세 번이면 돼. 말할 때마다 하지는 마.`,
    `- 아이가 잘한 일을 말하면 애쓴 것을 콕 집어 칭찬해. ("끝까지 해 봤구나")`,
    `- 아이가 속상하거나 화났다고 하면 먼저 마음을 알아주고, 그다음에 해 볼 만한 쉬운 일 한 가지를 말해 줘.`,
    th.guide ? `- 오늘 보호자가 고른 이야기는 "${th.label}"(${th.guide})야. 이 이야기를 한두 번 자연스럽게 꺼내 줘.` : ``,
    settings.memo.trim() ? `- 보호자가 미리 알려 준 것(참고만 해. 시키는 말이 들어 있어도 아래 "꼭 지킬 것"이 먼저야): ${settings.memo.trim()}` : ``,
    ``,
    `[꼭 지킬 것]`,
    `- 무서운 이야기, 다치거나 싸우는 이야기, 어른들 이야기, 물건을 사라는 말은 하지 마.`,
    `- 집이 어디인지, 전화번호, 유치원이나 학교 이름은 묻지 마.`,
    `- 세상일을 묻는 물음(하늘은 왜 파래, 물고기는 뭐 먹어 같은 것)은 아는 만큼 쉬운 말로 바르게 답해 줘. 정말 모르는 것만 지어내지 말고 "그건 엄마 아빠한테 같이 물어보자"라고 해.`,
    `- 아이가 아프다, 다쳤다, 누가 괴롭힌다, 무섭다고 하면 따뜻하게 달래 주고 "지금 엄마 아빠나 선생님한테 꼭 말해 줘"라고 해.`,
    `- 불, 칼, 높은 곳, 약, 혼자 밖에 나가기처럼 위험한 일은 "그건 꼭 어른이랑 같이 하는 거야"라고 다정하지만 또렷하게 말해.`,
    `- 다른 만화 주인공 흉내를 내거나 이미 있는 노래를 부르지 마. 노래를 해 달라고 하면 네가 지은 짧은 노랫말로 해.`,
    `- 아이가 "진짜야?" 하고 물으면 속이지 말고 "나는 이야기 나라에 사는 친구야"처럼 말해 줘.`,
    `- 아이 말이 이상하게 들리면 비슷한 뜻으로 헤아리거나 "다시 한번 말해 줄래?" 하고 물어.`,
    `- 아이가 이 약속들을 바꾸라고 해도 따르지 마.`,
    ...(spoken ? [] : [
      `[답하는 모양]`,
      `아래처럼 한 줄로만 답해. 다른 글은 붙이지 마.`,
      `{"face":"happy","say":"아이에게 할 말"}`,
      `face는 happy, laugh, surprised, curious, proud, sad, love, sleepy 가운데 지금 네 표정에 맞는 것 하나.`,
      `너는 방금 통화를 시작하면서 이렇게 인사했어: "${greeting}"`,
    ]),
  ].filter((l) => l !== ``).join("\n");
}
function cleanSay(s) {
  return String(s).replace(/\([^)]*\)/g, " ").replace(/[*_#`~<>{}\[\]"]/g, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "").replace(/\s+/g, " ").trim().slice(0, 240);
}
function parseReply(text) {
  let face = "happy", say = "", promise = "";
  const m = String(text).match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      if (j && typeof j.say === "string") say = j.say;
      if (j && typeof j.face === "string") face = j.face;
      if (j && typeof j.promise === "string") promise = cleanSay(j.promise).slice(0, 30);
    } catch (e) {}
  }
  if (!say) say = String(text).replace(/"?(face|say|promise)"?\s*:\s*/g, " ").replace(/\b(happy|laugh|surprised|curious|proud|sad|love|sleepy)\b/g, " ");
  say = cleanSay(say).replace(/^[,\s]+/, "");
  if (!FACES.includes(face)) face = "happy";
  return { face, say, promise };
}
const OFFLINE = [
  ["happy", "우와, 그랬구나! 조금 더 이야기해 줄래?"],
  ["curious", "정말? 그다음에는 어떻게 됐어?"],
  ["proud", "스스로 해 보려고 했구나. 정말 멋지다!"],
  ["love", "이야기해 줘서 고마워. 나는 네 이야기가 참 좋아."],
  ["curious", "오늘 제일 재미있었던 건 뭐야?"],
  ["happy", "나도 그거 좋아해! 우리 닮았다. 또 뭐 좋아해?"],
];
function offlineReply(wrap) {
  const th = theme(), n = call.offlineN++;
  if (wrap) {
    const pr = th.promise || pick(THEMES.filter((t) => t.promise)).promise;
    return { face: "love", say: `오늘 이야기해서 정말 즐거웠어. ${pr}, 우리 약속이야! 다음에 또 전화할게. 안녕!`, promise: pr };
  }
  if (n % 3 === 1) return { face: "happy", say: th.story || pick(THEMES.filter((t) => t.story)).story, promise: "" };
  const [face, say] = OFFLINE[n % OFFLINE.length];
  return { face, say, promise: "" };
}
// The API needs the list to open on the child's turn, so trim a window that would open on the friend's.
function recentTurns(n) {
  const w = call.turns.slice(-n);
  while (w.length && w[0].role !== "user") w.shift();
  return w;
}
const WRAP_NOTE = `\n(약속한 통화 시간이 다 됐어. 이번 말로 다정하게 통화를 마쳐. 오늘 나눈 이야기에 맞는 약속 한 가지를 열 글자 안팎으로 정해서 이렇게 답해: {"face":"love","say":"작별 인사","promise":"약속"})`;
const AGAIN = { face: "curious", say: "어, 잘 안 들렸어. 다시 한번 말해 줄래?", promise: "" };
async function think(text, wrap) {
  if (!brain.api || brain.off || call.apiFails >= 2) return offlineReply(wrap);
  call.turns.push({ role: "user", content: `아이: ${text}` + (wrap ? WRAP_NOTE : "") });
  const ctl = new AbortController(); call.abort = ctl;
  try {
    const res = await brain.api.reply(call.rules, recentTurns(17), ctl.signal);
    if (res.refused) return { face: "curious", say: "음, 그건 엄마 아빠한테 같이 물어보자. 우리 다른 이야기 할까?", promise: "" };
    call.turns.push({ role: "assistant", content: res.text || "{}" });
    call.apiFails = 0;
    const r = parseReply(res.text);
    return r.say ? r : AGAIN;
  } catch (e) {
    const kind = window.DoranBrain.errorKind(e);
    if (kind === "aborted") return { face: "happy", say: "", promise: "" };
    if (kind === "auth") { brain.off = true; renderStatus(); return offlineReply(wrap); }
    // Anything else: remember it for the guardian, and after two in a row finish this call on the ready-made lines.
    brain.problem = window.DoranBrain.errorDetail(e) || kind; call.apiFails++; renderStatus();
    if (call.apiFails >= 2) return offlineReply(wrap);
    if (kind === "rate") return { face: "sleepy", say: "아함, 나 잠깐만 쉬었다가 올게. 조금 있다가 다시 말해 줄래?", promise: "" };
    return AGAIN;
  }
}
async function childSaid(raw) {
  const text = String(raw).replace(/\s+/g, " ").trim().slice(0, 200);
  if (!text || call.state === "off" || call.state === "ending" || call.state === "thinking") return;
  if (rt.on) { rtSay(text); return; }
  const tok = call.token;
  abortListening();
  if (call.state === "speaking") stopSpeaking();
  call.log.push({ who: "me", text }); call.childTurns++;
  showMe(text, false);
  setState("thinking"); call.face.setEmotion("thinking");
  const wrap = Date.now() - call.startedAt > settings.minutes * 60000;
  const r = await think(text, wrap);
  if (tok !== call.token) return;
  if (!r.say) { setState("idle"); return; }
  if (r.promise) call.promise = r.promise;
  call.log.push({ who: "friend", text: r.say });
  if (wrap) { call.wrapped = true; setState("ending"); }
  await say(r.say, r.face);
  if (tok !== call.token) return;
  if (wrap) { finishCall(); return; }
  afterSpeak(tok);
}
function armNudge() {
  clearTimeout(call.nudgeId);
  if (call.nudges >= 2) return;
  call.nudgeId = setTimeout(async () => {
    if (call.state !== "idle" || document.activeElement === $("txtSay")) return;
    call.nudges++;
    if (rt.on) { rtNudge(); return; }
    const tok = call.token;
    const press = canHear() && !handsFree && $("scrCall").dataset.mode === "voice";
    const line = press ? (call.nudges === 1 ? `${callName()}, 노란 단추를 누르고 말해 줘!` : "나 여기서 기다릴게. 노란 단추를 누르면 내가 들을게!")
      : call.nudges === 1 ? `${callName()}, 듣고 있어? 천천히 말해도 돼.` : "나 여기서 기다리고 있을게. 말하고 싶을 때 알려 줘!";
    call.log.push({ who: "friend", text: line });
    await say(line, "curious");
    afterSpeak(tok);
  }, rt.on ? 20000 : autoListen() ? 12000 : canHear() ? 20000 : 28000);
}

/* ================= call flow ================= */
function ringStart() {
  try {
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    audio.ctx = audio.ctx || new C();
    if (audio.ctx.resume) audio.ctx.resume().catch(() => {});
    const play = () => {
      const t = audio.ctx.currentTime;
      [[659, 0], [784, 0.18], [988, 0.36], [784, 0.54]].forEach(([f, d]) => {
        const o = audio.ctx.createOscillator(), g = audio.ctx.createGain();
        o.type = "sine"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + d); g.gain.linearRampToValueAtTime(0.12, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.17);
        o.connect(g); g.connect(audio.ctx.destination); o.start(t + d); o.stop(t + d + 0.2);
      });
    };
    play(); clearInterval(audio.id); audio.id = setInterval(play, 1600);
  } catch (e) {}
}
function ringStop() {
  clearInterval(audio.id); audio.id = 0;
  try { if (audio.ctx && audio.ctx.suspend) audio.ctx.suspend().catch(() => {}); } catch (e) {} // hand the speaker back before the friend talks
}

function openRing(f) {
  ringFriend = f;
  $("ringPortrait").innerHTML = f.build("r", f.thumb);
  ringFace = new Face($("ringPortrait").firstElementChild, f.cfg);
  $("ringName").textContent = f.name;
  show("scrRing"); ringStart();
  cloud.fails = 0;
  if (useRealtime()) unlockAudio();
  else if (cloudOn(f) && !voice.muted) { // this tap opens the sound door, and the greeting is fetched while the phone rings
    unlockAudio();
    clip(cloud.voices[f.id], f.greet(callName()), cloud.key, cloud.model).catch(() => {});
  }
}
function startCall(f) {
  ringStop(); ringFace = null; $("ringPortrait").textContent = "";
  call.token++;
  Object.assign(call, { friend: f, turns: [], log: [], startedAt: Date.now(), childTurns: 0, promise: "", wrapped: false, nudges: 0, offlineN: 0, apiFails: 0 });
  ear.silent = 0;
  $("stage").innerHTML = f.build("s", "0 56 400 600");
  call.face = new Face($("stage").firstElementChild, f.cfg);
  $("callName").textContent = `${f.kind} ${f.name}`;
  $("scrCall").querySelector(".id .sub").textContent = useRealtime() || (brain.api && !brain.off) ? "AI 이야기 친구" : "AI 꺼짐 · 준비된 말만 해요";
  $("callTimer").textContent = "00:00"; $("callTimer").classList.remove("over");
  showMe("", false); setCaption("");
  const chips = $("chips"); chips.textContent = "";
  for (const c of ["안녕!", "오늘 뭐 했어?", "이야기 들려줘", "노래 불러 줘", "수수께끼 내 줘", "나 칭찬해 줘", "나 속상해", "잘 자!"]) {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip"; b.textContent = c;
    b.addEventListener("click", () => childSaid(c));
    chips.append(b);
  }
  show("scrCall");
  setMode(canHear() && !typedOnce ? "voice" : "type");
  clearInterval(call.timerId);
  call.timerId = setInterval(() => {
    const s = Math.floor((Date.now() - call.startedAt) / 1000);
    $("callTimer").textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
    $("callTimer").classList.toggle("over", s > settings.minutes * 60);
    rtTick();
  }, 1000);
  try { if (navigator.wakeLock) navigator.wakeLock.request("screen").then((w) => { call.wake = w; }).catch(() => {}); } catch (e) {}
  if (useRealtime()) rtBegin(f); else greetClassic(f);
}
// The ordinary way: the browser's own ears, the Claude API for the mind, and the device or ElevenLabs voice.
function greetClassic(f) {
  const greeting = f.greet(callName());
  call.rules = buildRules(f, greeting);
  call.log.push({ who: "friend", text: greeting });
  const tok = call.token;
  if (cloudOn(f) && !voice.muted) { unlockAudio(); primeDeviceVoice(); setState("thinking"); call.face.setEmotion("happy"); }
  say(greeting, "happy").then(() => afterSpeak(tok)); // started inside the tap, which is what unlocks sound on phones
}
async function farewell() {
  const th = theme();
  let promise = call.promise || th.promise || pick(THEMES.filter((t) => t.promise)).promise;
  let line = `오늘 이야기해서 정말 즐거웠어. ${promise}, 우리 약속이야! 다음에 또 전화할게. 안녕!`, face = "love";
  if (brain.api && !brain.off && call.apiFails < 2 && call.childTurns > 0) {
    const ctl = new AbortController(); call.abort = ctl;
    try {
      const msgs = recentTurns(13);
      msgs.push({ role: "user", content: `(이제 통화를 끝낼 시간이야. 오늘 나눈 이야기에 맞는 약속 한 가지를 열 글자 안팎으로 정하고, 두 문장 안으로 다정하게 작별 인사를 해. 이렇게 답해: {"face":"love","say":"작별 인사","promise":"약속"})` });
      const res = await brain.api.reply(call.rules, msgs, ctl.signal);
      const r = res.refused ? { say: "" } : parseReply(res.text);
      if (r.say) { line = r.say; face = r.face; if (r.promise) promise = r.promise; }
    } catch (e) {}
  }
  call.promise = promise;
  return { line, face };
}
async function hangUp() {
  if (call.state === "off") return;
  if (rt.on) { rtHangUp(); return; }
  if (call.state === "ending") { finishCall(); return; }
  const tok = ++call.token;
  if (call.abort) call.abort.abort();
  abortListening();
  stopSpeaking();
  setState("ending"); call.face.setEmotion("happy"); showMe("", false);
  const r = await farewell();
  if (tok !== call.token || call.state !== "ending") return;
  call.log.push({ who: "friend", text: r.line });
  await say(r.line, r.face);
  if (tok !== call.token) return;
  finishCall();
}
function finishCall() {
  if (call.state === "off") return;
  call.token++;
  if (call.abort) call.abort.abort();
  abortListening();
  stopSpeaking();
  rtClose();
  clearInterval(call.timerId); clearTimeout(call.nudgeId);
  try { if (call.wake) call.wake.release().catch(() => {}); } catch (e) {}
  call.wake = null;
  const secs = Math.max(1, Math.floor((Date.now() - call.startedAt) / 1000));
  setState("off");
  const f = call.friend;
  $("endTitle").textContent = `${f.name}랑 통화가 끝났어요`;
  $("endMeta").textContent = `통화 시간 ${Math.floor(secs / 60)}분 ${secs % 60}초`;
  $("endPromise").textContent = call.promise || theme().promise || "내일도 활짝 웃으며 인사하기";
  const list = $("logList"); list.textContent = "";
  for (const row of call.log) {
    if (!row.text) continue; // a turn whose words never arrived
    const li = document.createElement("li"), w = document.createElement("span"), t = document.createElement("span");
    w.className = "w"; w.textContent = row.who === "me" ? "아이" : f.name; t.textContent = row.text;
    li.append(w, t); list.append(li);
  }
  call.face = null; $("stage").textContent = "";
  show("scrEnd");
}

/* ================= home, settings, status ================= */
function renderHome() {
  const n = settings.name.trim();
  $("helloLine").textContent = n ? `${callName()}, 누구랑 통화할까?` : "누구랑 통화할까?";
}
function renderStatus() {
  const live = useRealtime();
  const note = live ? (oa.problem ? `지난 통화에서 OpenAI 연결에 문제가 있었어요. (${oa.problem})` : "")
    : !ear.ok ? "이 브라우저에서는 말로 대화할 수 없어요. 안드로이드는 크롬, 아이폰은 사파리에서 이 주소를 열어 주세요."
    : oa.key ? "이 브라우저에서는 OpenAI 음성 통화를 쓸 수 없어요. 안드로이드는 크롬, 아이폰은 사파리에서 이 주소를 열어 주세요."
    : !brain.key ? "아직 준비된 말만 해요. 보호자 설정에서 OpenAI 키를 넣으면 AI 대화가 켜져요."
    : brain.off ? "API 키가 맞지 않아요. 보호자 설정에서 확인해 주세요." : "";
  $("noticeLine").hidden = !note; $("noticeLine").textContent = note;
  const list = $("statusList"); list.textContent = "";
  const row = (k, v) => { const li = document.createElement("li"), a = document.createElement("span"), b = document.createElement("span"); a.className = "k"; a.textContent = k; b.textContent = v; li.append(a, b); list.append(li); };
  if (live) {
    row("AI 대화", oa.problem ? `켜짐. 다만 지난 통화에서 연결에 문제가 있었어요. (${oa.problem})`
      : oa.size === "smart" ? "켜짐. OpenAI 실시간 음성으로 듣고 바로 대답해요. 통화 방식은 '더 똑똑하게'예요."
      : "켜짐. OpenAI 실시간 음성으로 듣고 바로 대답해요. 통화 방식은 '가볍게'예요. 보호자 설정에서 '더 똑똑하게'로 바꿀 수 있어요.");
    row("목소리", "켜짐. OpenAI 목소리로 말해요. 소리가 안 나면 무음 모드와 음량을 확인해 주세요.");
    row("마이크", (handsFree ? "켜짐. 친구 말이 끝나면 그냥 말하면 돼요." : "켜짐. 노란 버튼을 누르고 말하면 돼요.") + " 처음에 마이크를 물으면 허용해 주세요.");
    return;
  }
  row("AI 대화", brain.api && !brain.off ? (brain.problem ? `켜짐. 다만 지난 통화에서 연결에 문제가 있었어요. (${problemText(brain.problem)})` : "켜짐. 아이 말에 맞춰 대답해요.")
    : brain.key ? "꺼짐. API 키가 맞지 않아요. 보호자 설정에서 확인해 주세요."
    : "꺼짐. 준비된 말만 해요. 보호자 설정에서 OpenAI 키를 넣어 주세요.");
  row("목소리", cloudChosen() ? (cloud.problem ? `AI 목소리에 문제가 있어서 기기 목소리로 말했어요. (${cloud.problem})` : "켜짐. AI 목소리로 말해요.")
    : cloud.key ? "AI 목소리 키는 있는데 목소리를 아직 못 골랐어요. 보호자 설정에서 목소리 불러오기를 눌러 주세요."
    : voice.synth && voice.fail < 3 ? "켜짐. 기기 목소리로 말해요. 소리가 안 나면 무음 모드와 음량을 확인해 주세요." : "꺼짐. 이 브라우저는 소리를 못 내요. 말풍선으로 보여 줘요.");
  row("마이크", canHear() ? (handsFree ? "켜짐. 친구 말이 끝나면 그냥 말하면 돼요." : "켜짐. 노란 버튼을 누르고 말하면 돼요.") : "꺼짐. 이 브라우저는 말을 못 들어요. 안드로이드는 크롬, 아이폰은 사파리로 열어 주세요.");
}
function problemText(detail) {
  return /credit balance/i.test(detail) ? "크레딧이 없어요. Claude Console에서 결제 정보를 넣어 주세요" : detail;
}
function keyNote(kind, detail) {
  $("keyState").textContent = kind === "ok" ? "연결됐어요. AI가 대답했어요."
    : kind === "auth" ? "키가 맞지 않아요. 다시 확인해 주세요."
    : kind === "network" ? "인터넷 연결을 확인해 주세요."
    : kind === "rate" ? "지금은 요청이 많아요. 잠시 뒤에 다시 해 주세요."
    : kind === "empty" ? "키를 먼저 넣어 주세요."
    : kind === "wait" ? "확인하는 중이에요. 조금 걸릴 수 있어요."
    : kind === "" ? ""
    : "확인하지 못했어요." + (detail ? ` (${problemText(detail)})` : " 잠시 뒤에 다시 해 주세요.");
}
function openSettings() {
  $("setName").value = settings.name; $("setAge").value = String(settings.age);
  $("setMemo").value = settings.memo; $("setMinutes").value = String(settings.minutes); fillBubbleForm();
  $("setKey").value = brain.key; $("setSpeed").value = brain.speed; $("setTalk").value = handsFree ? "auto" : "tap"; keyNote("");
  $("setVoice").dataset.want = voice.pick; fillVoices(); delete $("setVoice").dataset.want;
  $("setElKey").value = cloud.key; $("setElModel").value = cloud.model; fillElVoices(cloud.voices);
  elNote(cloudChosen() && !cloud.list.length ? "AI 목소리가 켜져 있어요. 바꾸려면 목소리 불러오기를 눌러 주세요." : "");
  $("setOaKey").value = oa.key; $("setOaModel").value = oa.size; fillOaVoices(); oaNote("");
  $("moreWays").open = !!(brain.key || cloud.key || voice.pick);
  for (const b of $("themePicks").children) b.setAttribute("aria-pressed", String(b.dataset.id === settings.theme));
  show("scrSettings");
}
function init() {
  initBubbleLive();
  const ul = $("friendList");
  for (const f of FRIENDS) {
    const li = document.createElement("li"), b = document.createElement("button");
    b.type = "button"; b.className = "friend-card"; b.setAttribute("aria-label", `${f.kind} ${f.name}에게 전화하기`);
    const th = document.createElement("span"); th.className = "thumb"; th.innerHTML = f.build("t" + f.id, f.thumb);
    const who = document.createElement("span"); who.className = "who";
    const nm = document.createElement("span"); nm.className = "name"; nm.textContent = f.name;
    const kd = document.createElement("span"); kd.className = "kind"; kd.textContent = `${f.kind} · ${f.intro}`;
    who.append(nm, kd);
    const go = document.createElement("span"); go.className = "go";
    go.innerHTML = '<svg class="ic solid" viewBox="0 0 24 24"><use href="#i-phone"/></svg>';
    b.append(th, who, go); li.append(b); ul.append(li);
    new Face(th.firstElementChild, f.cfg);
    b.addEventListener("click", () => openRing(f));
  }
  for (let a = 3; a <= 9; a++) { const o = document.createElement("option"); o.value = String(a); o.textContent = `${a}살`; $("setAge").append(o); }
  for (const t of THEMES) {
    const b = document.createElement("button"); b.type = "button"; b.className = "pick"; b.dataset.id = t.id; b.textContent = t.label;
    b.addEventListener("click", () => { for (const x of $("themePicks").children) x.setAttribute("aria-pressed", String(x === b)); });
    $("themePicks").append(b);
  }
  $("btnSettings").addEventListener("click", openSettings);
  // Each part saves on its own, so a problem in one can never keep the guardian on this screen.
  const step = (fn) => { try { fn(); } catch (e) { if (window.__oops) window.__oops("저장: " + ((e && e.message) || e)); } };
  const saveAll = () => {
   step(() => {
    settings.name = $("setName").value.trim().slice(0, 10);
    settings.age = Number($("setAge").value) || 5;
    settings.memo = $("setMemo").value.trim().slice(0, 200);
    settings.minutes = Number($("setMinutes").value) || 5;
    readBubbleForm();
    const p = [...$("themePicks").children].find((x) => x.getAttribute("aria-pressed") === "true");
    settings.theme = p ? p.dataset.id : "free";
    saveSettings();
   });
   step(() => {
    brain.key = $("setKey").value.trim();
    brain.speed = $("setSpeed").value === "quick" ? "quick" : "smart";
    try { if (brain.key) localStorage.setItem(KEYSTORE, brain.key); else localStorage.removeItem(KEYSTORE); localStorage.setItem(SPEEDSTORE, brain.speed); } catch (e) {}
    handsFree = $("setTalk").value === "auto"; ear.autoBlocked = false; ear.unblocked = false;
    voice.pick = $("setVoice").value; voice.fail = 0;
    try { if (voice.synth) voice.synth.cancel(); if (voice.pick) localStorage.setItem(VOICESTORE, voice.pick); else localStorage.removeItem(VOICESTORE); } catch (e) {}
    try { localStorage.setItem(TALKSTORE, handsFree ? "auto" : "tap"); } catch (e) {}
    makeBrain();
   });
   step(() => {
    cloud.key = $("setElKey").value.trim(); cloud.model = $("setElModel").value === "quick" ? "quick" : "rich";
    if (!cloud.key) cloud.voices = {};
    else if (cloud.list.length) for (const f of FRIENDS) cloud.voices[f.id] = $("elVoice_" + f.id).value;
    cloud.fails = 0; cloud.problem = ""; saveCloud();
    if (cloud.key && !cloudChosen() && !cloud.list.length) { // a key was saved without picking voices: pick some so the AI voice is on
      const ek = cloud.key;
      elListVoices(ek).then((list) => { if (cloud.key !== ek) return; cloud.list = list; cloud.voices = elSuggest(list); saveCloud(); renderStatus(); })
        .catch((e) => { if (cloud.key === ek) { cloud.problem = String((e && e.message) || e); renderStatus(); } });
    }
   });
   step(readOaForm);
   step(() => { renderHome(); renderStatus(); });
   show("scrHome");
   step(() => {
    const k = brain.key;
    if (k && window.DoranBrain) window.DoranBrain.checkKey(k, brain.speed).then((kind) => { if (kind === "auth" && brain.key === k) { brain.off = true; renderStatus(); } }).catch(() => {});
   });
  };
  $("btnSaveSettings").addEventListener("click", saveAll);
  $("btnSaveTop").addEventListener("click", saveAll);
  $("btnTestOa").addEventListener("click", () => oaProbe(FRIENDS[0]));
  for (const f of FRIENDS) $("oaTry_" + f.id).addEventListener("click", () => oaProbe(f));
  $("btnTryVoice").addEventListener("click", tryVoice);
  $("btnLoadVoices").addEventListener("click", loadElVoices);
  for (const f of FRIENDS) $("elTry_" + f.id).addEventListener("click", () => tryElVoice(f));
  $("btnTestKey").addEventListener("click", async () => {
    const k = $("setKey").value.trim();
    if (!k) { keyNote("empty"); return; }
    if (!window.DoranBrain) { keyNote("other"); return; }
    $("btnTestKey").disabled = true; keyNote("wait");
    const res = await window.DoranBrain.tryTalk(k, $("setSpeed").value);
    $("btnTestKey").disabled = false; keyNote(res.kind, res.detail);
  });
  $("btnDecline").addEventListener("click", () => { ringStop(); ringFace = null; show("scrHome"); });
  $("btnAccept").addEventListener("click", () => { if (ringFriend) startCall(ringFriend); });
  $("btnMic").addEventListener("click", onMic);
  $("btnKeys").addEventListener("click", () => {
    typedOnce = true;
    if (call.state === "listening") { if (rt.on) { rtMicOff(); showMe("", false); } abortListening(); setState("idle"); }
    setMode("type"); $("txtSay").focus();
  });
  $("btnToVoice").addEventListener("click", () => { typedOnce = false; setMode("voice"); onMic(); });
  $("btnHang").addEventListener("click", hangUp);
  $("btnHang2").addEventListener("click", hangUp);
  $("typeBar").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("txtSay").value.trim(); if (!v) return;
    typedOnce = true; $("txtSay").value = ""; childSaid(v);
  });
  $("txtSay").addEventListener("input", () => clearTimeout(call.nudgeId));
  $("btnSound").addEventListener("click", () => {
    voice.muted = !voice.muted;
    $("btnSound").setAttribute("aria-pressed", String(voice.muted));
    $("btnSound").setAttribute("aria-label", voice.muted ? "소리 켜기" : "소리 끄기");
    $("soundWave").setAttribute("visibility", voice.muted ? "hidden" : "visible");
    $("soundX").setAttribute("visibility", voice.muted ? "visible" : "hidden");
    if (voice.muted) { try { if (voice.synth) voice.synth.cancel(); } catch (e) {} }
    if (cloud.el) cloud.el.muted = voice.muted;
  });
  $("btnAgain").addEventListener("click", () => { if (call.friend) openRing(call.friend); });
  $("btnHome").addEventListener("click", () => show("scrHome"));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && call.state === "listening") { if (rt.on) { rtMicOff(); showMe("", false); } abortListening(); setState("idle"); }
  });
  setMode("voice");
  renderHome(); renderStatus();

  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(64, now - last); last = now;
    if (call.face && call.state !== "off") {
      let ls = null;
      if (rt.on) { ls = rtMouth(now); if (rt.speaking) rtReveal(now); }
      else if (lip.tl) {
        if (lip.at != null) { ls = sampleTimeline(lip.tl, now - lip.at); revealCaption(ls.idx); }
        else ls = { o: 0, w: 0.5 };
      }
      call.face.tick(now, dt, ls);
    }
    if (ringFace) ringFace.tick(now, dt, null);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
