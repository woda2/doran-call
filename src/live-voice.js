/* Preconnect to the chosen provider on the ring screen, without buying audio. */
function warmVoiceConnection() {
  const host = speechProvider() === tc ? TC : EL;
  if (document.querySelector(`link[data-warm-voice][href="${host}"]`)) return;
  const link = document.createElement("link");
  link.rel = "preconnect"; link.href = host; link.crossOrigin = "anonymous";
  link.dataset.warmVoice = "";
  document.head.append(link);
}

// Use the audio element unlocked by the phone tap. Android Chrome can play
// the first MP3 frames while the rest are still arriving. Other browsers
// play the same response as a blob, without a second speech request.
async function playLiveVoice(response, signal, onStart, preview = false) {
  const streaming = response.body?.getReader && window.MediaSource?.isTypeSupported?.("audio/mpeg")
    && /audio\/mpeg/i.test(response.headers.get("content-type") || "");
  const source = streaming ? new MediaSource() : await response.blob();
  if (signal.aborted) return;
  const el = audioEl(), url = URL.createObjectURL(source);
  return new Promise((resolve, reject) => {
    let started = false, closed = false, reader, buffer;
    function close(error) {
      if (closed) return;
      closed = true;
      signal.removeEventListener("abort", abort);
      if (streaming) source.onsourceopen = null;
      if (buffer) buffer.onupdateend = buffer.onerror = null;
      reader?.cancel().catch(() => {});
      if (!preview) releaseSpeaker?.();
      el.onplaying = el.onended = el.onerror = null;
      el.pause();
      el.removeAttribute("src");
      el.load();
      URL.revokeObjectURL(url);
      if (error) reject(error); else resolve();
    }
    const abort = () => close(new Error("목소리 연결 시간이 길어졌어요"));
    const failed = () => close(new Error("목소리를 재생하지 못했어요"));
    signal.addEventListener("abort", abort, { once: true });
    if (streaming) {
      source.onsourceopen = () => {
        if (closed || buffer) return;
        try {
          reader = response.body.getReader();
          buffer = source.addSourceBuffer("audio/mpeg");
          buffer.onerror = failed;
          // Append only after the previous write finishes. Network chunks
          // need not line up with MP3 frames.
          async function push() {
            try {
              const { value, done } = await reader.read();
              if (closed) return;
              if (done) source.endOfStream();
              else buffer.appendBuffer(value);
            } catch { failed(); }
          }
          buffer.onupdateend = push;
          push();
        } catch { failed(); }
      };
    }
    el.onplaying = () => {
      if (started || closed) return;
      started = true;
      onStart(el);
    };
    el.onended = () => started ? close() : failed();
    el.onerror = failed;
    try {
      el.muted = !preview && voice.muted;
      el.src = url;
      if (preview) el.play()?.catch(failed);
      else playCallAudio(el, failed);
    } catch { failed(); }
  });
}

// One owner for the lifetime of a reply, including any speech still playing
// after response.done. Cancellation also invalidates already resolved promises.
function liveVoiceReply(friend) {
  const provider = speechProvider(), voiceId = provider.voices[friend.id];
  let cancelled = false, sealed = false, finished = false;
  let raw = "", sent = "", playback = Promise.resolve(), active = null;
  let device = false, guard = 0;
  const jobs = new Set();
  function cancel() {
    cancelled = true;
    clearTimeout(guard);
    for (const ctl of jobs) ctl.abort();
    if (device) stopSpeaking();
    active = null;
  }

  function shape() {
    if (!active || !rt.speaking) return null;
    const { el, tl, offset } = active;
    // Streaming duration may be infinite at first. Switch to the measured
    // duration once known, never moving the highlighted words backwards.
    const d = el.duration;
    const ms = d > 0 && Number.isFinite(d) ? tl.spoken * el.currentTime/d : el.currentTime*1180;
    const pose = sampleTimeline(tl, ms);
    rt.mouth.idx = Math.max(rt.mouth.idx, offset + pose.idx);
    return el.paused || el.readyState < 2 ? { o: 0, w: .5 } : pose;
  }

  // Limit each reply to two speech requests. Fetch the tail while the first
  // sentence plays, but always use the speaker in the original order.
  function enqueue(text, whole) {
    const ctl = new AbortController();
    jobs.add(ctl);
    let audio = null;
    if (!voice.muted && provider.fails < 2) {
      const request = provider === tc
        ? tcSpeech(voiceId, text, tc.key, ctl.signal, whole.slice(0, whole.length - text.length).trim())
        : elSpeech(voiceId, text, cloud.key, cloud.model, ctl.signal, true);
      audio = request.catch(error => ({ error }));
    }
    playback = playback.then(async () => {
      if (cancelled) return;
      // A prefetched sentence may wait behind a long line. Only count the
      // time the child is waiting for sound, not the previous line's audio.
      const timer = setTimeout(() => ctl.abort(), 7000);
      let started = false, drain = 0;
      try {
        const result = await audio;
        if (cancelled) return;
        if (result?.error) throw result.error;
        if (result) {
          await playLiveVoice(result, ctl.signal, el => {
            if (cancelled) return;
            started = true;
            clearTimeout(timer);
            drain = setTimeout(() => ctl.abort(), Math.max(12000, text.length * 400 + 4000));
            provider.fails = 0;
            if (provider.problem) { provider.problem = ""; renderStatus(); }
            const offset = whole.length - text.length;
            active = { el, tl: buildTimeline(text), offset };
            rtSpeaking();
            rt.said = whole; rt.mouth.idx = offset; rtCaption();
          });
          if (ctl.signal.aborted && !cancelled) throw new Error("목소리 연결 시간이 길어졌어요");
          if (!cancelled && started) {
            rt.mouth.idx = whole.length;
            revealCaption(whole.length);
          }
          return;
        }
      } catch (e) {
        if (cancelled) return;
        provider.fails++;
        provider.problem = ctl.signal.aborted ? "목소리 연결 시간이 길어졌어요" : e.message;
        ctl.abort();
        renderStatus();
        // Do not repeat words the child already heard.
        if (started) text = whole.slice(rt.mouth.idx).trim();
      } finally {
        clearTimeout(timer); clearTimeout(drain);
        jobs.delete(ctl);
        active = null;
      }
      if (cancelled || !text) return;
      device = true;
      rtSpeaking();
      rt.said = whole;
      await sayDevice(text, rtFeel(text));
      device = false;
      if (!cancelled) rt.mouth.idx = whole.length;
    });
  }

  function flush(last) {
    // Don't read a stage direction out loud, even when its closing bracket
    // hasn't reached the phone yet.
    const line = cleanSay(raw.replace(/\([^)]*(?:\)|$)|\[[^\]]*(?:\]|$)/g, " "));
    if (!line || !line.startsWith(sent)) return;
    let part = line.slice(sent.length).trim();
    if (!last) {
      if (sent) return;
      const boundary = part.match(/[!?。！？…]+|\.(?!\d)/);
      if (!boundary) return;
      part = part.slice(0, boundary.index + boundary[0].length);
    }
    if (!/[가-힣a-z0-9]/i.test(part)) return;
    sent = line.slice(0, line.indexOf(part, sent.length) + part.length);
    enqueue(part, sent);
  }
  // Once the first sentence starts playing, the normal thinking timer stops.
  // A missing text.done or response.done must not keep the mic closed forever.
  function expectEnd() {
    clearTimeout(guard);
    guard = setTimeout(() => {
      if (!cancelled && !finished) { rt.busy = false; finish({}); }
    }, 8000);
  }
  function append(delta) {
    if (cancelled || sealed) return;
    raw += delta;
    flush(false);
    if (sent) expectEnd();
  }
  function complete(text) {
    if (cancelled || sealed) return;
    if (text) raw = text;
    flush(true);
    sealed = !!sent;
    if (!finished) expectEnd();
  }
  function finish(result) {
    if (cancelled || finished) return;
    finished = true;
    const output = result.output?.flatMap(item => item.content || [])
      .filter(part => part.type === "output_text" || part.type === "text")
      .map(part => part.text).join("");
    complete(output);
    clearTimeout(guard);
    if (!sent) {
      sent = AGAIN.say;
      enqueue(sent, sent);
    }
    call.log.push({ who: "friend", text: sent });
    playback.then(() => {
      if (cancelled) return;
      rt.reply = null;
      rtQuiet();
    });
  }
  return { append, complete, finish, shape, cancel };
}
