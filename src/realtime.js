/* ================= OpenAI realtime conversation =================
   WebRTC carries the child's speech. The friend answers with OpenAI audio
   or sends text over the data channel for the selected external voice. */
const OA = "https://api.openai.com";
const OAKEY = "doran.oakey.v1", OAVOICES = "doran.oavoices.v1", OAMODEL = "doran.oamodel.v1", OAFOUND = "doran.oafound.v1";
// Newest first; an older name is tried when the service does not know the newer one.
const OA_MODELS = { quick: ["gpt-realtime-2.1-mini", "gpt-realtime-mini"], smart: ["gpt-realtime-2.1", "gpt-realtime"] };
const OA_VOICES = [["marin", "여자"], ["coral", "여자"], ["shimmer", "여자"], ["sage", "여자"], ["alloy", "중간"],
  ["cedar", "남자"], ["ash", "남자"], ["ballad", "남자"], ["echo", "남자"], ["verse", "남자"]];
const OA_DEFAULT = { mari: "marin", songi: "coral", parang: "cedar", santa: "ash" };
const noModels = () => ({ quick: [], smart: [] });
const oa = { key: "", size: "quick", voices: {}, found: noModels(), problem: "" };
let oaSeen = { key: "", found: null }, stopOaPreview = null;
try { oa.key = localStorage.getItem(OAKEY) || ""; } catch (e) {}
try { if (localStorage.getItem(OAMODEL) === "smart") oa.size = "smart"; } catch (e) {}
try { const v = JSON.parse(localStorage.getItem(OAVOICES) || "{}"); if (v && typeof v === "object") oa.voices = v; } catch (e) {}
try { const v = JSON.parse(localStorage.getItem(OAFOUND) || "{}"); if (v && Array.isArray(v.quick) && Array.isArray(v.smart)) oa.found = v; } catch (e) {}
const rtcOk = !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
const useRealtime = () => !!oa.key && rtcOk;
function saveOa() {
  try {
    if (oa.key) localStorage.setItem(OAKEY, oa.key); else localStorage.removeItem(OAKEY);
    localStorage.setItem(OAMODEL, oa.size); localStorage.setItem(OAVOICES, JSON.stringify(oa.voices)); localStorage.setItem(OAFOUND, JSON.stringify(oa.found));
  } catch (e) {}
}
const oaVoiceOk = (v) => OA_VOICES.some((x) => x[0] === v);
const oaVoice = (f) => (oaVoiceOk(oa.voices[f.id]) ? oa.voices[f.id] : OA_DEFAULT[f.id] || "marin");

function oaProblem(status, body) {
  const e = (body && body.error) || {}, msg = String(e.message || ""), code = String(e.code || "") + " " + String(e.type || "");
  if (status === 401 || /invalid_api_key/.test(code)) return "키가 맞지 않아요";
  if (/insufficient_quota|billing/i.test(code) || /quota|billing|credit/i.test(msg)) return "크레딧이 없어요. platform.openai.com에서 결제 정보를 넣어 주세요";
  if (status === 429) return "요청이 많아요. 잠시 뒤에 다시 해 주세요";
  return (msg || (status ? `오류 ${status}` : "대답을 만들지 못했어요")).slice(0, 180);
}
async function oaFetch(url, init) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
  let res;
  try { res = await fetch(url, { ...init, signal: ctl.signal }); }
  catch (e) { throw new Error(e && e.name === "AbortError" ? "응답이 너무 늦어요" : "인터넷 연결을 확인해 주세요"); }
  finally { clearTimeout(timer); }
  if (!res.ok) { let body = null; try { body = await res.json(); } catch (e) {} throw Object.assign(new Error(oaProblem(res.status, body)), { status: res.status }); }
  return res;
}
// Which live-voice models this key can use, newest first. Only plain model names count, not the special-purpose ones.
async function oaModels(key) {
  const body = await (await oaFetch(OA + "/v1/models", { headers: { Authorization: "Bearer " + key } })).json();
  const ids = ((body && body.data) || []).filter((m) => m && /^gpt-realtime(-\d+(\.\d+)?)?(-mini)?(-\d{4}-\d{2}-\d{2})?$/.test(String(m.id)))
    .sort((a, b) => (b.created || 0) - (a.created || 0)).map((m) => m.id);
  return { quick: ids.filter((i) => /-mini/.test(i)), smart: ids.filter((i) => !/-mini/.test(i)) };
}
// Names to try, best first: ours that this key lists, then the newest it lists, then the rest of ours.
function oaChain(size, found) {
  const known = OA_MODELS[size], seen = (found && found[size]) || [];
  return [...new Set([...known.filter((m) => seen.includes(m)), ...seen.slice(0, 2), ...known])];
}
function oaSession(model, f, withText, voiceName, textOnly) {
  // Keep more of the first syllable and leave younger children a little longer between words.
  const input = { turn_detection: { type: "server_vad", silence_duration_ms: settings.age <= 4 ? 800 : 700,
    prefix_padding_ms: 450, create_response: true, interrupt_response: true } };
  if (withText) input.transcription = { model: "gpt-4o-mini-transcribe", language: "ko" };
  const session = { type: "realtime", model, instructions: buildRules(f, "", true), audio: { input } };
  if (textOnly) {
    // Applies to VAD-initiated responses as well as keyboard and greeting turns.
    session.output_modalities = ["text"];
    session.instructions += "\n아이에게 들려줄 말만 바로 써. 이름표나 괄호, 지문, 이모티콘 없이 한글로 쓰고 첫 문장이 끝나면 바로 문장 부호를 붙여.";
  } else session.audio.output = { voice: voiceName };
  return session;
}
// Trade the long-lived key for a pass that lasts minutes, then hand the browser's offer to the service with that pass.
async function oaAnswer(key, session, sdp) {
  let pass = "";
  try {
    const made = await (await oaFetch(OA + "/v1/realtime/client_secrets", { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ expires_after: { anchor: "created_at", seconds: 600 }, session }) })).json();
    pass = (made && (made.value || (made.client_secret && made.client_secret.value))) || "";
  } catch (e) { if (e.status) throw e; } // a refusal stands; no answer at all may only mean a web page is not allowed to ask for a pass
  if (pass) return (await oaFetch(OA + "/v1/realtime/calls", { method: "POST", headers: { Authorization: "Bearer " + pass, "Content-Type": "application/sdp" }, body: sdp })).text();
  const form = new FormData(); form.set("sdp", sdp); form.set("session", JSON.stringify(session)); // the other documented way: offer and settings together
  return (await oaFetch(OA + "/v1/realtime/calls", { method: "POST", headers: { Authorization: "Bearer " + key }, body: form })).text();
}
// A request can be turned down for a model name or for the captions option: try the next combination before giving up.
async function oaConnect(key, f, opts, sdp) {
  let last = new Error("연결하지 못했어요");
  for (const model of oaChain(opts.size, opts.found)) {
    for (const withText of [true, false]) {
      try { return { model, withText, answer: await oaAnswer(key, oaSession(model, f, withText, opts.voice, opts.textOnly), sdp) }; }
      catch (e) { last = e; if (e.status !== 400 && e.status !== 404) throw e; }
    }
  }
  throw last;
}
// Open the live line: the microphone goes out, the friend's voice comes back, and a channel carries the events.
async function oaLine(line, key, f, opts, stream, on) {
  const pc = new RTCPeerConnection(); line.pc = pc;
  pc.ontrack = (e) => on.track((e.streams && e.streams[0]) || new MediaStream([e.track]));
  pc.onconnectionstatechange = () => { if (pc.connectionState === "failed" || pc.connectionState === "closed") on.lost(); };
  pc.addTrack(stream.getAudioTracks()[0], stream);
  const dc = pc.createDataChannel("oai-events"); line.dc = dc;
  dc.onopen = () => on.open();
  dc.onclose = () => on.lost();
  dc.onmessage = (m) => { let ev = null; try { ev = JSON.parse(m.data); } catch (e) {} if (ev) on.event(ev); };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  const open = await oaConnect(key, f, opts, offer.sdp);
  if (line.pc !== pc) return open; // closed while it was connecting
  await pc.setRemoteDescription({ type: "answer", sdp: open.answer });
  return open;
}
function oaShut(line, stream) {
  const pc = line && line.pc, dc = line && line.dc;
  if (line) { line.pc = null; line.dc = null; }
  try { if (dc) { dc.onopen = dc.onclose = dc.onmessage = null; dc.close(); } } catch (e) {}
  try { if (pc) { pc.ontrack = pc.onconnectionstatechange = null; pc.close(); } } catch (e) {}
  try { if (stream) for (const t of stream.getTracks()) t.stop(); } catch (e) {}
  try { if (cloud.el && cloud.el.srcObject) { cloud.el.pause(); cloud.el.srcObject = null; } } catch (e) {}
}
const userText = (text) => ({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
const androidAudio = navigator.userAgentData?.platform === "Android" || /Android/i.test(navigator.userAgent);
function micOptions(preferMedia) {
  // Chromium on Android may switch the volume keys to communication audio
  // when it opens a mic with hardware echo cancellation. We already mute the
  // mic during replies. Keep noise filtering and gain for quiet voices.
  return { audio: { echoCancellation: !(androidAudio && preferMedia), noiseSuppression: true, autoGainControl: true } };
}

/* ----- one call ----- */
const rtFresh = () => ({ on: false, line: null, mic: null, track: null, src: null, an: null, buf: null, levelWorks: false, responseId: "",
  external: false, reply: null,
  greeted: false, spoke: false, busy: false, pending: false, redo: false, stale: false, queue: "",
  speaking: false, said: "", feel: "", spokeAt: 0, mouth: null, hasSignal: false, heard: false, ending: false, bye: 0,
  waitId: 0, thinkId: 0, connectId: 0, endId: 0, watch: 0 });
const rt = rtFresh();

function rtSend(o) { try { const dc = rt.line && rt.line.dc; if (dc && dc.readyState === "open") dc.send(JSON.stringify(o)); } catch (e) {} }
// Stop whatever the friend is saying or about to say.
function rtHush() {
  rt.reply?.cancel();
  rt.reply = null;
  if (rt.busy) rtSend({ type: "response.cancel" });
  if (rt.busy || rt.speaking) {
    rt.stale = true;
    if (!rt.external) rtSend({ type: "output_audio_buffer.clear" });
  }
  rt.speaking = false; clearInterval(rt.watch);
}
// If no answer starts, do not leave the child looking at a thinking face.
function rtGuard() {
  clearTimeout(rt.thinkId);
  rt.thinkId = setTimeout(() => {
    if (!rt.on || rt.speaking || rt.ending || call.state !== "thinking") return;
    if (rt.external) { rtHush(); rt.busy = false; }
    rt.pending = false; rt.redo = false; rt.queue = "";
    if (!rt.spoke) { rtFail(call.token, "친구가 대답하지 않았어요"); return; }
    setState("idle"); $("hint").textContent = "잘 안 들렸어요. 다시 한번 말해 줄래요?";
  }, 15000);
}
function rtThink() { setState("thinking"); if (call.face) call.face.setEmotion("thinking"); rtGuard(); }
// Put words into the talk and ask the friend to answer out loud. Words in round brackets are a note from behind the stage.
function rtAsk(text) {
  rtHush();
  if (rt.busy || rt.pending) { rt.queue = text; return; } // goes in as soon as the answer before it has been stopped
  rtSend(userText(text));
  rtSend({ type: "response.create" });
  rt.pending = true;
  if (rt.ending && rt.bye === 0) rt.bye = 1;
  rtGuard();
}
function rtMicOff() { if (rt.track) rt.track.enabled = false; clearTimeout(rt.waitId); }
function rtDiscardInput() {
  rtMicOff(); rt.heard = false;
  rtSend({ type: "input_audio_buffer.clear" });
}
function rtListen() {
  if (!rt.track || document.hidden) { setState("idle"); return; }
  clearTimeout(rt.thinkId);
  rt.heard = false; rt.track.enabled = true;
  showMe("", true); setState("listening");
  clearTimeout(rt.waitId);
  rt.waitId = setTimeout(() => { if (rt.on && call.state === "listening" && !rt.heard) { rtMicOff(); showMe("", false); setState("idle"); } }, 12000);
}
function rtLevel() {
  if (!rt.an) return -1;
  try { rt.an.getByteTimeDomainData(rt.buf); } catch (e) { return -1; }
  let s = 0;
  for (let i = 0; i < rt.buf.length; i++) { const v = (rt.buf[i] - 128) / 128; s += v * v; }
  return Math.sqrt(s / rt.buf.length);
}
// Only the remote stream drives the lips. The transcript supplies the vowel
// shapes, the audio supplies the accents and stops. This clock never gates the mic.
function rtMouth(now) {
  if (rt.external) return rt.reply?.shape() || null;
  if (!rt.speaking) { // sound heard before any event said so
    if (rt.busy && !rt.stale && rtLevel() > 0.03) rtSpeaking(); else return null;
  }
  if (!rt.speaking || rt.stale) return null;
  const m = rt.mouth;
  const dt = Math.max(0, now - m.last);
  m.last = now;
  const lv = rtLevel();
  if (lv > 0.015) rt.levelWorks = true;
  if (lv > .007) {
    rt.hasSignal = true;
    m.voicedAt = now;
    m.peak = Math.max(.035, lv, m.peak * Math.exp(-dt / 900));
  }
  // Text can arrive before the speaker starts. Some phones never supply
  // samples, so give those a short grace period, then follow the words alone.
  const measured = lv >= 0 && (rt.hasSignal || now - rt.spokeAt < 900);
  const quiet = measured && now - m.voicedAt > 48;
  if (quiet && m.time === 0) return { o: 0, w: .5 };
  if (m.tl.text !== rt.said) {
    m.tl = buildTimeline(rt.said);
    sampleTimeline(m.tl, m.time); // find the current syllable in a longer transcript
  }
  const tl = m.tl;
  // A real breath may begin a little before or after the written comma.
  // Finish the current syllable, then wait at the next one for sound to resume.
  const segment = tl.segs[tl.k];
  const step = dt * 1.18;
  if (quiet && segment) {
    if (!segment.sound || m.time > segment.t0) m.time = Math.min(segment.t1, m.time + step);
  } else {
    m.time = Math.min(tl.total, m.time + step);
    if (measured && segment && !segment.sound && m.time - segment.t0 > 95) {
      m.time = Math.max(m.time, segment.t1);
    }
  }
  const shape = sampleTimeline(tl, m.time);
  m.idx = shape.idx;
  if (quiet) return { o: 0, w: .5 };
  // Audio may lead the first words or outlast the estimated last syllable.
  // Never invent extra syllables after the text ends without a live signal.
  if (!tl.spoken || (measured && m.time >= tl.spoken)) {
    const elapsed = now - rt.spokeAt;
    const phase = elapsed / 194 + .09 * Math.sin(elapsed / 155);
    shape.o = .78 * Math.sin(Math.PI * phase) ** 2;
    shape.w = .63 + .22 * Math.sin(elapsed / 340);
  }
  if (measured) shape.o *= .62 + .43 * Math.sqrt(Math.max(0, lv) / m.peak);
  return shape;
}
function rtFeel(t) {
  const s = t.slice(-40);
  if (/하하|히히|깔깔|재밌|웃기/.test(s)) return "laugh";
  if (/사랑|고마워|보고 싶|좋아해/.test(s)) return "love";
  if (/속상|슬프|미안|아팠|힘들었/.test(s)) return "sad";
  if (/졸려|잘 자|코 자|하암/.test(s)) return "sleepy";
  if (/깜짝|어머|세상에|정말\?|진짜\?/.test(s)) return "surprised";
  if (/대단|멋지|멋있|최고|잘했|해냈/.test(s)) return "proud";
  if (/\?\s*$/.test(s) || /궁금|뭘까|어떤|어땠/.test(s)) return "curious";
  return "happy";
}
function rtSpeaking() {
  if (rt.speaking || (rt.ending && rt.bye < 2)) return;
  rt.speaking = true; rt.spoke = true; rt.spokeAt = performance.now(); rt.feel = "";
  rt.mouth = { tl: buildTimeline(""), time: 0, last: rt.spokeAt, voicedAt: -Infinity, peak: .05, idx: 0 };
  clearTimeout(rt.thinkId); rtMicOff();
  if (call.state !== "ending") setState("speaking");
}
function rtReveal() {
  const idx = Math.min(rt.said.length, rt.mouth.idx);
  revealCaption(idx);
  // Let the face anticipate the next couple of syllables, not a question
  // several sentences ahead in a transcript that arrived all at once.
  const until = Math.min(rt.said.length, idx + 2);
  if (!idx || until === rt.mouth.felt) return;
  rt.mouth.felt = until;
  const feel = rtFeel(rt.said.slice(0, until));
  if (feel !== rt.feel && call.face) { rt.feel = feel; call.face.setEmotion(feel); }
}
function rtCaption() {
  if (!rt.speaking) return;
  setCaption(rt.said); rtReveal();
}
// The friend's voice has stopped coming out of the speaker.
function rtQuiet() {
  clearInterval(rt.watch);
  if (!rt.on || !rt.speaking) return;
  rt.speaking = false; rt.stale = true; revealCaption(rt.said.length);
  if (rt.ending) { if (rt.bye >= 2) finishCall(); return; }
  if (Date.now() - call.startedAt > settings.minutes * 60000) { rtFarewell(); return; }
  if (handsFree && $("scrCall").dataset.mode === "voice") rtListen(); else setState("idle");
}
// A stop event is immediate, but on some phones a turn gets only a start event.
// Watch every completed response. Don't count pre-playback silence as the end.
function rtWatchEnd() {
  clearInterval(rt.watch);
  const t0 = performance.now(), est = rt.said ? Math.max(1200, rt.said.length * 200 - (t0 - rt.spokeAt) + 750) : 5000;
  let quietSince = 0;
  rt.watch = setInterval(() => {
    const now = performance.now(), level = rtLevel();
    if (level > .015) rt.levelWorks = true;
    if (rt.levelWorks && level >= 0 && level < .008) {
      if (!quietSince) quietSince = now;
      if (now - quietSince >= 500) { rtQuiet(); return; }
    } else quietSince = 0;
    if (now - t0 > est + (rt.levelWorks && level >= 0 ? 8000 : 0)) rtQuiet();
  }, 100);
}
function rtEvent(ev) {
  if (typeof ev.type !== "string") return;
  // A previous reply can finish clearing after the next one has started.
  const responseId = ev.response_id || ev.response?.id;
  if (ev.type !== "response.created" && responseId && rt.responseId && responseId !== rt.responseId) return;
  // WebRTC may still negotiate an audio track in a text-output session.
  // Only the local player gets to start and end the speaking turn.
  if (rt.external && (ev.type.startsWith("output_audio_buffer.") || ev.type.includes("audio_transcript."))) return;
  switch (ev.type) {
    case "input_audio_buffer.speech_started":
      if (call.state !== "listening") break;
      rt.heard = true; clearTimeout(rt.waitId);
      // In a noisy room the end of a turn may never be noticed: close the turn here after a long while.
      rt.waitId = setTimeout(() => { if (rt.on && call.state === "listening") { rtMicOff(); rtThink(); } }, 30000);
      break;
    case "input_audio_buffer.speech_stopped":
      if (!rt.heard || rt.ending) break;
      rt.heard = false; rtMicOff(); rt.pending = true; // the service answers a finished turn by itself
      call.childTurns++; call.log.push({ who: "me", text: "", id: String(ev.item_id || "") }); // the words are filled in when they arrive
      if (call.state === "listening" || call.state === "thinking") rtThink();
      break;
    case "conversation.item.input_audio_transcription.completed": {
      const t = String(ev.transcript || "").replace(/\s+/g, " ").trim().slice(0, 200);
      if (!t) break;
      const row = call.log.find((r) => r.id && r.id === ev.item_id) || call.log.find((r) => r.who === "me" && !r.text);
      if (row) row.text = t; else call.log.push({ who: "me", text: t });
      // Late transcripts belong in the log, not on top of the child's next turn.
      const newer = row && call.log.slice(call.log.indexOf(row) + 1).some(r => r.who === "me");
      if (!newer && call.state !== "listening" && !rt.ending) showMe(t, false);
      break;
    }
    case "response.created":
      if (rt.external && responseId && responseId === rt.responseId) break;
      if (rt.reply) { rt.reply.cancel(); rt.reply = null; rt.speaking = false; }
      rt.busy = true; rt.pending = false; rt.stale = false; rt.said = "";
      rt.responseId = responseId || ""; rt.levelWorks = false;
      if (rt.queue) { rt.stale = true; rtSend({ type: "response.cancel" }); break; } // something newer is waiting: drop this answer
      if (rt.ending && rt.bye === 1) rt.bye = 2;
      if (rt.external) rt.reply = liveVoiceReply(call.friend);
      break;
    case "response.output_text.delta":
    case "response.text.delta":
      if (!rt.stale) rt.reply?.append(ev.delta || "");
      break;
    case "response.output_text.done":
    case "response.text.done":
      if (!rt.stale) rt.reply?.complete(ev.text);
      break;
    case "output_audio_buffer.started":
      if (!rt.stale) rtSpeaking();
      break;
    case "response.output_audio_transcript.delta":
    case "response.audio_transcript.delta":
      if (rt.stale) break;
      rt.said += String(ev.delta || ""); rtSpeaking(); rtCaption();
      break;
    case "response.output_audio_transcript.done":
    case "response.audio_transcript.done": {
      const t = String(ev.transcript || rt.said).replace(/\s+/g, " ").trim();
      if (rt.stale || !t) break;
      call.log.push({ who: "friend", text: t });
      rt.said = t; rtCaption();
      break;
    }
    case "response.done": {
      rt.busy = false;
      const r = ev.response || {};
      if (r.status === "failed") {
        const why = oaProblem(0, { error: (r.status_details && r.status_details.error) || {} });
        oa.problem = why; renderStatus();
        if (!rt.spoke) { rtFail(call.token, why); break; }
      }
      if (rt.redo) { rt.redo = false; rtSend({ type: "response.create" }); rt.pending = true; rtGuard(); break; }
      if (rt.queue) { const q = rt.queue; rt.queue = ""; rtAsk(q); break; }
      if (rt.external && rt.reply && !rt.stale) {
        rt.reply.finish(r);
        break;
      }
      if (rt.speaking) rtWatchEnd();
      else if (rt.ending) { if (rt.bye >= 2) finishCall(); }
      else if (call.state === "thinking" && !rt.pending) setState("idle");
      break;
    }
    case "output_audio_buffer.stopped":
    case "output_audio_buffer.cleared":
      rtQuiet();
      break;
    case "error": {
      const e = ev.error || {}, what = String(e.code || "") + " " + String(e.message || "");
      // Our request crossed with an answer the service had already begun: stop that one, then ask again.
      if (/active.response/i.test(what)) { rt.reply?.cancel(); rt.pending = false; rt.redo = true; rt.stale = true; rtSend({ type: "response.cancel" }); break; }
      if (/cancel|buffer/i.test(what)) break; // there was nothing to stop or clear
      oa.problem = String(e.message || e.code || "알 수 없는 오류").slice(0, 180); renderStatus();
      break;
    }
  }
}
function rtSound(stream) {
  const el = audioEl();
  try { el.srcObject = stream; el.muted = voice.muted; playCallAudio(el); }
  catch { rtFail(call.token, "친구 목소리를 재생하지 못했어요"); return; }
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    audio.ctx = audio.ctx || new C();
    if (audio.ctx.resume) audio.ctx.resume().catch(() => {});
    rt.src = audio.ctx.createMediaStreamSource(stream);
    rt.an = audio.ctx.createAnalyser(); rt.an.fftSize = 512; rt.buf = new Uint8Array(rt.an.fftSize);
    rt.src.connect(rt.an);
  } catch (e) { rt.an = null; }
}
function rtClose() {
  releaseSpeaker?.();
  rt.reply?.cancel();
  clearTimeout(rt.waitId); clearTimeout(rt.thinkId); clearTimeout(rt.connectId); clearTimeout(rt.endId); clearInterval(rt.watch);
  const { line, mic, src } = rt;
  Object.assign(rt, rtFresh());
  try { if (src) src.disconnect(); } catch (e) {}
  oaShut(line, mic);
}
// The live line could not be used: note why for the guardian and carry this call on the ordinary way.
function rtFail(tok, why) {
  oa.problem = why; rtClose(); renderStatus();
  if (tok !== call.token || call.state === "off" || !call.friend) return;
  if (call.state === "ending") { finishCall(); return; }
  setMode(canHear() && !typedOnce ? "voice" : "type");
  if (!(brain.api && !brain.off)) callSubtitle("AI 연결 실패", "준비된 말만 해요");
  greetClassic(call.friend);
}
function rtLost(tok) {
  if (!rt.greeted) { rtFail(tok, "통화 연결을 만들지 못했어요"); return; }
  oa.problem = "통화 중에 연결이 끊겼어요"; renderStatus(); finishCall();
}
async function rtBegin(f) {
  const tok = call.token, line = { pc: null, dc: null };
  Object.assign(rt, rtFresh(), { on: true, line, external: useExternalSpeech(f) });
  const live = () => tok === call.token && rt.line === line;
  oa.problem = "";
  setMode("voice");
  setState("thinking"); call.face.setEmotion("happy");
  $("hint").textContent = `${f.name}에게 연결하고 있어요`;
  unlockAudio(); primeDeviceVoice(); // inside the tap, so sound may start later without another tap
  try { if (audio.ctx && audio.ctx.resume) audio.ctx.resume().catch(() => {}); } catch (e) {}
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia(micOptions(settings.preferMedia)); }
  catch (e) { if (live()) rtFail(tok, "마이크를 쓸 수 없어요. 브라우저에서 마이크를 허용해 주세요"); return; }
  if (!live()) { oaShut(null, stream); return; }
  rt.mic = stream; rt.track = stream.getAudioTracks()[0]; rt.track.enabled = false;
  rt.connectId = setTimeout(() => { if (live() && !rt.greeted) rtFail(tok, "연결이 너무 오래 걸려요"); }, 25000);
  try {
    await oaLine(line, oa.key, f, { size: oa.size, found: oa.found, voice: oaVoice(f), textOnly: rt.external }, stream, {
      track: (s) => { if (live() && !rt.external) rtSound(s); },
      event: (ev) => { if (live()) rtEvent(ev); },
      lost: () => { if (live()) rtLost(tok); },
      open: () => {
        if (!live() || rt.greeted) return;
        rt.greeted = true; clearTimeout(rt.connectId);
        $("hint").textContent = HINTS.thinking();
        rtAsk(`(전화가 방금 연결됐어. 네가 먼저 이렇게 인사해: "${f.greet(callName())}")`);
      },
    });
  } catch (e) { if (live()) rtFail(tok, String((e && e.message) || e).slice(0, 180)); }
}
function rtMic() {
  if (!rt.on || !rt.greeted || call.state === "off" || call.state === "ending" ||
      (call.state === "thinking" && !rt.reply)) return;
  if (call.state === "listening") { // a second press: "I have finished"
    rtMicOff();
    if (rt.heard) rtThink(); else { showMe("", false); setState("idle"); }
    return;
  }
  rtHush();
  rtListen();
}
// Words typed or picked on the screen go in as the child's own.
function rtSay(text) {
  if (!rt.greeted || call.state === "ending") return;
  if (call.state === "listening") rtSend({ type: "input_audio_buffer.clear" });
  rtMicOff(); rt.heard = false;
  call.log.push({ who: "me", text }); call.childTurns++;
  showMe(text, false); rtThink();
  rtAsk(text);
}
function rtNudge() {
  rtThink();
  rtAsk(handsFree ? "(아이가 한동안 조용해. 듣고 있다고, 천천히 말해도 된다고 한 문장으로 다정하게 말해 줘.)"
    : "(아이가 한동안 조용해. 노란 단추를 누르고 말해 달라고 한 문장으로 다정하게 말해 줘.)");
}
function rtFarewell() {
  if (rt.ending) return;
  const promise = theme().promise || pick(THEMES.filter((t) => t.promise)).promise;
  call.promise = promise; call.wrapped = true;
  if (call.state === "listening") rtSend({ type: "input_audio_buffer.clear" });
  rtMicOff(); rt.heard = false;
  rt.ending = true; rt.bye = 0;
  setState("ending"); call.face.setEmotion("happy"); showMe("", false);
  rtAsk(`(이제 통화를 끝낼 시간이야. 두 문장 안으로 다정하게 작별 인사를 해. 인사 속에 오늘의 약속 "${promise}"를 꼭 넣어서 말해 줘.)`);
  rt.endId = setTimeout(finishCall, 20000); // never leave the child waiting on a goodbye that does not come
}
function rtHangUp() {
  if (call.state === "ending" || !rt.greeted) { finishCall(); return; }
  rtFarewell();
}
// Once a second during a call: do not keep the line open with nobody there.
function rtTick() {
  if (!rt.on || !rt.greeted || rt.ending || call.state !== "idle") return;
  const idle = Date.now() - call.since, over = Date.now() - call.startedAt > settings.minutes * 60000 + 60000;
  if (idle > 180000 || (over && idle > 30000)) rtFarewell();
}

/* ----- guardian settings ----- */
function oaNote(t) { $("oaState").textContent = t; }
function fillOaVoices() {
  for (const f of FRIENDS) {
    const sel = $("oaVoice_" + f.id);
    sel.textContent = "";
    for (const [id, kind] of OA_VOICES) { const o = document.createElement("option"); o.value = id; o.textContent = `${id} · ${kind}`; sel.append(o); }
    sel.value = oaVoice(f);
  }
}
function readOaForm() {
  const key = $("setOaKey").value.trim();
  if (key !== oa.key) oa.found = noModels();
  oa.key = key; oa.size = $("setOaModel").value === "smart" ? "smart" : "quick";
  for (const f of FRIENDS) oa.voices[f.id] = $("oaVoice_" + f.id).value;
  oa.problem = "";
  if (oaSeen.key === key && oaSeen.found) oa.found = oaSeen.found;
  else if (key && !oa.found.quick.length && !oa.found.smart.length) {
    oaModels(key).then((found) => { oaSeen = { key, found }; if (oa.key === key) { oa.found = found; saveOa(); } }).catch(() => {});
  }
  saveOa();
}
// "연결 확인" and "들어 보기": a real, short call on the same kind of line, in which the friend says hello in the chosen voice.
async function oaProbe(f) {
  stopVoicePreview();
  const key = $("setOaKey").value.trim();
  if (!key) { oaNote("키를 먼저 넣어 주세요."); return; }
  if (!rtcOk) { oaNote("이 브라우저에서는 음성 통화를 쓸 수 없어요. 안드로이드는 크롬, 아이폰은 사파리에서 열어 주세요."); return; }
  const buttons = [$("btnTestOa"), ...FRIENDS.map((x) => $("oaTry_" + x.id))];
  for (const b of buttons) b.disabled = true;
  oaNote("연결하는 중이에요. 마이크를 물으면 허용해 주세요.");
  unlockAudio();
  const size = $("setOaModel").value === "smart" ? "smart" : "quick", line = { pc: null, dc: null };
  // A late preview must not take the shared speaker away from a new call.
  let stream = null, fail = null;
  const stop = () => {
    if (stopOaPreview !== stop) return;
    stopOaPreview = null;
    oaShut(line, stream);
    fail?.(new Error("미리 듣기를 멈췄어요"));
    for (const b of buttons) b.disabled = false;
    oaNote("");
  };
  stopOaPreview = stop;
  try {
    try { stream = await navigator.mediaDevices.getUserMedia(micOptions($("setAudioMode").value === "media")); }
    catch (e) { throw new Error("마이크를 쓸 수 없어요. 브라우저에서 마이크를 허용해 주세요"); }
    if (stopOaPreview !== stop) { stream.getTracks().forEach(t => t.stop()); return; }
    for (const t of stream.getAudioTracks()) t.enabled = false;
    if (oaSeen.key !== key || !oaSeen.found) {
      try { oaSeen = { key, found: await oaModels(key) }; } catch (e) { if (e.status === 401) throw e; }
    }
    if (stopOaPreview !== stop) return;
    const found = oaSeen.key === key ? oaSeen.found : null;
    let finish = null;
    const heard = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    heard.catch(() => {});
    let done = false, endId = 0;
    const guard = setTimeout(() => fail(new Error("대답이 오지 않았어요")), 25000);
    const send = (o) => { try { line.dc.send(JSON.stringify(o)); } catch (e) {} };
    let open;
    try {
      open = await oaLine(line, key, f, { size, found, voice: $("oaVoice_" + f.id).value }, stream, {
        track: (s) => {
          const el = audioEl();
          const blocked = () => fail(new Error("목소리를 재생하지 못했어요. 미디어 음량을 확인하고 다시 눌러 주세요."));
          try { el.srcObject = s; el.muted = false; el.play()?.catch(blocked); } catch { blocked(); }
        },
        open: () => { send(userText(`(목소리를 들어 보려고 해. 이 말만 해: "${voiceSample(f)} 만나서 반가워!")`)); send({ type: "response.create" }); },
        lost: () => { if (!done) fail(new Error("연결이 끊겼어요")); },
        event: (ev) => {
          if (ev.type === "response.done") {
            const r = ev.response || {};
            if (r.status === "failed") { fail(new Error(oaProblem(0, { error: (r.status_details && r.status_details.error) || {} }))); return; }
            done = true; clearTimeout(guard); endId = setTimeout(finish, 9000); // the sound runs on after the words are ready
          } else if (ev.type === "output_audio_buffer.stopped" && done) { clearTimeout(endId); finish(); }
          else if (ev.type === "error") fail(new Error(String((ev.error && (ev.error.message || ev.error.code)) || "알 수 없는 오류").slice(0, 180)));
        },
      });
      if (stopOaPreview !== stop) return;
      oaNote(`${f.name}가 인사하고 있어요.`);
      await heard;
    } finally { clearTimeout(guard); clearTimeout(endId); }
    if (stopOaPreview !== stop) return;
    readOaForm(); renderStatus(); // it works, so keep it: the guardian need not find the save button for the key to count
    oaNote(`연결됐어요. 키를 저장했어요. ${f.name}의 인사가 안 들렸다면 음량을 확인해 주세요. (${open.model})`);
  } catch (e) {
    if (stopOaPreview !== stop) return;
    oaNote(String((e && e.message) || e) + ".");
  }
  oaShut(line, stream);
  stopOaPreview = null;
  for (const b of buttons) b.disabled = false;
}
