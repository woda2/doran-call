/* Public catalogue IDs only. A guardian supplies the API key on their own device. */
const TC = "https://api.typecast.ai";
const TCKEY = "doran.tckey.v1", TCVOICES = "doran.tcvoices.v1";
const TC_CAST = {
  mari:   { id: "tc_5ffda44bcba8f6d3d46fc41f", name: "채린이", sample: "안녕, 난 마리야! 어? 물고기가 왔어!" },
  songi:  { id: "tc_6a98d65b0402016f616a7ac3", name: "준우", sample: "안녕, 난 송이야! 같이 눈사람 만들까?" },
  parang: { id: "tc_6747f7c4b4470b54ab8a06bc", name: "김고트", sample: "안녕, 난 파랑이야! 어디 숨었게? 까꿍!" },
  santa:  { id: "tc_6386d6c8e47053047c6af4c5", name: "산타할아버지", sample: "허허, 반갑구나! 산타 할아버지란다." },
};
const tc = { key: "", voices: {}, fails: 0, problem: "" };
const tcCast = Object.values(TC_CAST);
const tcVoice = id => tcCast.find(v => v.id === id);
try {
  tc.key = localStorage.getItem(TCKEY) || "";
  tc.voices = JSON.parse(localStorage.getItem(TCVOICES) || "{}") || {};
} catch {}
tc.voices = Object.fromEntries(FRIENDS.map(({ id }) => {
  const pick = tc.voices[id];
  return [id, pick === "" || tcVoice(pick) ? pick : TC_CAST[id].id];
}));

function tcCredit(picks) {
  const names = tcCast.filter(v => Object.values(picks).includes(v.id)).map(v => v.name);
  return names.length ? "이 콘텐츠는 인공지능 가상 연기자 서비스, 타입캐스트를 활용하여 제작되었습니다. 출연진 " +
    names.join(", ") + " · https://typecast.ai" : "";
}
function tcKeyProblem(key) {
  if (!key) return "타입캐스트 API 키를 넣어 주세요.";
  if (/^(?:[tu]c_[a-f0-9]{24}$|sk-proj-|sk-ant-)/i.test(key) || /\s/.test(key)
    || key === $("setOaKey").value.trim() || key === $("setElKey").value.trim()) {
    return "타입캐스트 API 콘솔에서 발급받은 키인지 확인해 주세요.";
  }
  return "";
}
function tcProblem(status, detail) {
  // Never render a response body. It can include submitted text or credentials.
  if (status === 401) return "타입캐스트 키를 다시 확인해 주세요";
  if (status === 402 || /quota|credit|balance/i.test(detail)) return "타입캐스트 잔여 크레딧을 확인해 주세요";
  if (status === 403) return "타입캐스트 플랜과 키 권한을 확인해 주세요";
  if (status === 429) return "요청이 많아요. 잠시 뒤에 다시 눌러 주세요";
  if ([400, 404, 422].includes(status)) return "이 목소리로 스마트 이모션을 쓸 수 없어요. 다른 목소리를 골라 주세요";
  return "타입캐스트 연결에 실패했어요. 잠시 뒤에 다시 해 주세요";
}

const tcModels = new Map();
async function tcSpeech(id, text, key, signal, previous = "") {
  const problem = tcKeyProblem(key);
  if (problem) throw new Error(problem);
  const prompt = { emotion_type: "smart" };
  // Only the first part of this same reply can inform the second part.
  if (previous) prompt.previous_text = previous;
  const request = (path, init) => fetch(TC + path, {
    ...init, signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    headers: { "X-API-KEY": key, ...init.headers },
  }).catch(() => { throw new Error("타입캐스트에 연결할 수 없어요. 인터넷을 확인해 주세요"); });
  const speak = model => request("/v1/text-to-speech/stream", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({ voice_id: id, model, language: "kor", text, prompt, output: { audio_format: "mp3" } }),
  });
  // Start with the Smart Emotion demo model without a catalogue round trip.
  // Retry a rejected model only if the catalogue explicitly supports the other one.
  const model = tcModels.get(id) || "ssfm-v30";
  let response = await speak(model);
  if ([400, 404, 422].includes(response.status)) {
    const details = await request("/v3/voices/" + encodeURIComponent(id), {});
    if (details.ok) {
      const data = await details.json().catch(() => null);
      const supported = Array.isArray(data?.models) ? data.models.map(m => m?.version) : [];
      const other = model === "ssfm-v30" ? "ssfm-v31" : "ssfm-v30";
      if (!supported.includes(model) && supported.includes(other)) {
        response = await speak(other);
        if (response.ok) tcModels.set(id, other);
      }
    }
  }
  if (!response.ok) throw new Error(tcProblem(response.status, await response.text().catch(() => "")));
  return response;
}

const tcPicks = () => Object.fromEntries(FRIENDS.map(f => [f.id, $("tcVoice_" + f.id).value]));
function readTcForm() {
  const key = $("setTcKey").value.trim();
  tc.key = tcKeyProblem(key) ? "" : key;
  tc.voices = tcPicks();
  tc.fails = 0; tc.problem = "";
  try {
    if (tc.key) localStorage.setItem(TCKEY, tc.key);
    else localStorage.removeItem(TCKEY);
    localStorage.setItem(TCVOICES, JSON.stringify(tc.voices));
  } catch { window.__oops("타입캐스트 설정을 이 기기에 저장하지 못했어요."); }
}
function fillTcForm() {
  $("setTcKey").value = tc.key;
  for (const f of FRIENDS) $("tcVoice_" + f.id).value = tc.voices[f.id];
  updateTcForm();
}
function updateTcForm() {
  stopTcPreview();
  const picks = tcPicks();
  for (const f of FRIENDS) $("tcTry_" + f.id).disabled = !picks[f.id];
  $("tcCredit").textContent = tcCredit(picks);
  const key = $("setTcKey").value.trim();
  if (key) $("tcState").textContent = tcKeyProblem(key);
}
function initTcForm() {
  for (const f of FRIENDS) {
    const row = document.createElement("div"), label = document.createElement("label");
    const select = document.createElement("select"), button = document.createElement("button");
    row.className = "elrow";
    label.textContent = f.name;
    label.htmlFor = select.id = "tcVoice_" + f.id;
    for (const v of tcCast) select.add(new Option(v.name, v.id));
    select.add(new Option("OpenAI", ""));
    select.addEventListener("change", updateTcForm);
    button.type = "button"; button.className = "secondary"; button.id = "tcTry_" + f.id;
    button.textContent = "들어 보기";
    button.setAttribute("aria-label", f.name + " 목소리 듣기 또는 멈추기");
    button.addEventListener("click", () => tryTcVoice(f));
    row.append(label, select, button);
    $("tcVoices").append(row);
  }
  $("setTcKey").addEventListener("input", updateTcForm);
}

let tcPreview = null;
function stopTcPreview() {
  if (tcPreview) {
    tcPreview.ctl.abort();
    tcPreview.button.textContent = "들어 보기";
    tcPreview.button.setAttribute("aria-pressed", "false");
    tcPreview = null;
  }
  $("tcState").textContent = "";
}
async function tryTcVoice(f) {
  const button = $("tcTry_" + f.id), same = tcPreview?.button === button;
  stopVoicePreview();
  if (same) return;
  const state = $("tcState"), id = $("tcVoice_" + f.id).value, key = $("setTcKey").value.trim();
  const problem = tcKeyProblem(key);
  if (problem) { state.textContent = problem; $("setTcKey").focus(); return; }
  if (!id) return;
  unlockAudio();
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
  tcPreview = { button, ctl };
  button.textContent = "멈추기"; button.setAttribute("aria-pressed", "true");
  state.textContent = f.name + " 목소리를 준비하고 있어요.";
  let note = "";
  try {
    const res = await tcSpeech(id, TC_CAST[f.id].sample, key, ctl.signal);
    await playLiveVoice(res, ctl.signal, () => { state.textContent = f.name + " · " + tcVoice(id).name + " 재생 중"; }, true);
    note = f.name + " · " + tcVoice(id).name + " 미리 듣기를 마쳤어요.";
  } catch (e) {
    note = ctl.signal.aborted ? "응답이 늦어요. 다시 눌러 주세요." : e.message;
  } finally {
    clearTimeout(timer);
    if (tcPreview?.ctl === ctl) { stopTcPreview(); state.textContent = note; }
  }
}
