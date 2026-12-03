// The friend's mind: one short reply per turn from the Claude API.
// Runs in the browser with a key the guardian typed into this device.
import Anthropic from "@anthropic-ai/sdk";

const MODELS = { smart: "claude-opus-5-5", quick: "claude-haiku-5-5" };
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

function makeClient(apiKey) {
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 30_000 });
}

export function errorKind(e) {
  if (e instanceof Anthropic.APIUserAbortError) return "aborted";
  if (e instanceof Anthropic.AuthenticationError) return "auth";
  if (e instanceof Anthropic.PermissionDeniedError) return "auth";
  if (e instanceof Anthropic.RateLimitError) return "rate";
  if (e instanceof Anthropic.BadRequestError) return "request";
  if (e instanceof Anthropic.APIConnectionError) return "network";
  if (e instanceof Anthropic.APIError) return "api";
  return "other";
}

export function createBrain({ apiKey, speed }) {
  const client = makeClient(apiKey);
  const model = speed === "quick" ? MODELS.quick : MODELS.smart;
  let useFallbacks = model === MODELS.smart;

  async function ask(system, messages, signal) {
    const base = {
      model,
      max_tokens: 4000,
      system,
      messages,
      cache_control: { type: "ephemeral" },
      output_config: { effort: "low" },
    };
    if (model === MODELS.quick) {
      return client.messages.create({ ...base, thinking: { type: "disabled" } }, { signal });
    }
    if (useFallbacks) {
      try {
        // A declined turn is re-run on a fallback model inside the same call.
        return await client.beta.messages.create({ ...base, betas: [FALLBACK_BETA], fallbacks: "default" }, { signal });
      } catch (e) {
        if (!(e instanceof Anthropic.BadRequestError)) throw e;
      }
      // The request was rejected. If it passes without the fallback option, that option was the cause: stop sending it.
      const res = await client.messages.create(base, { signal });
      useFallbacks = false;
      return res;
    }
    return client.messages.create(base, { signal });
  }

  return {
    model,
    async reply(system, messages, signal) {
      const res = await ask(system, messages, signal);
      if (res.stop_reason === "refusal") return { refused: true, text: "" };
      let text = "";
      for (const block of res.content) if (block.type === "text") text += block.text;
      return { refused: false, text };
    },
  };
}

export function errorDetail(e) {
  const m = e && e.error && e.error.error && e.error.error.message;
  return String(m || (e && e.message) || "").slice(0, 160);
}

// Full check for the guardian's "연결 확인" button: one tiny real reply through the same path a call uses.
export async function tryTalk(apiKey, speed) {
  try {
    const res = await createBrain({ apiKey, speed }).reply("한 낱말로 인사해.", [{ role: "user", content: "안녕" }]);
    return { kind: res.refused || res.text ? "ok" : "other", detail: "" };
  } catch (e) {
    return { kind: errorKind(e), detail: errorDetail(e) };
  }
}

// Free check that a key works: reads one model's details, spends no tokens.
export async function checkKey(apiKey, speed) {
  const client = makeClient(apiKey);
  try {
    await client.models.retrieve(speed === "quick" ? MODELS.quick : MODELS.smart);
    return "ok";
  } catch (e) {
    return errorKind(e);
  }
}
