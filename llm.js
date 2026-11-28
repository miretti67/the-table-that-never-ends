// Pluggable LLM provider. Every provider speaks the OpenAI-compatible
// /chat/completions API, so swapping is just a base URL + model + key.
//
// On a Fly.io Sprite the intended path is a *Sprites connector*:
//   LLM_PROVIDER=sprites-ollama      SPRITES_CONNECTION_ID=conn_xxx   (Ollama Cloud via the Sprites gateway)
//   LLM_PROVIDER=sprites-openrouter  SPRITES_CONNECTION_ID=conn_xxx   (OpenRouter via the Sprites gateway)
// The gateway attaches the real key, so no key ever lives on the Sprite.
// Off-Sprite fallbacks: ollama (OLLAMA_API_KEY), openrouter (OPENROUTER_API_KEY), groq (GROQ_API_KEY), mock.

const env = process.env;

function pickProvider() {
  if (env.LLM_PROVIDER) return env.LLM_PROVIDER;
  if (env.SPRITES_CONNECTION_ID || env.SPRITES_GATEWAY_URL) return 'sprites-ollama';
  if (env.OLLAMA_API_KEY) return 'ollama';
  if (env.OPENROUTER_API_KEY) return 'openrouter';
  if (env.GROQ_API_KEY) return 'groq';
  return 'mock';
}

const PRESETS = {
  'sprites-ollama': () => ({
    base: env.SPRITES_GATEWAY_URL || `https://api.sprites.dev/v1/gateway/ollama/${env.SPRITES_CONNECTION_ID}/v1`,
    key: 'sprites', // placeholder; the Sprites gateway swaps in the stored Ollama key
    models: 'gpt-oss:20b,gpt-oss:120b',
    connector: 'Sprites connector: Ollama Cloud',
  }),
  'sprites-openrouter': () => ({
    base: env.SPRITES_GATEWAY_URL || `https://api.sprites.dev/v1/gateway/openrouter/${env.SPRITES_CONNECTION_ID}/api/v1`,
    key: 'sprites',
    models: 'openai/gpt-oss-20b,meta-llama/llama-3.3-70b-instruct',
    connector: 'Sprites connector: OpenRouter',
  }),
  ollama: () => ({ base: 'https://ollama.com/v1', key: env.OLLAMA_API_KEY, models: 'gpt-oss:20b,gpt-oss:120b', connector: 'Ollama Cloud (direct key)' }),
  openrouter: () => ({ base: 'https://openrouter.ai/api/v1', key: env.OPENROUTER_API_KEY, models: 'openai/gpt-oss-20b', connector: 'OpenRouter (direct key)' }),
  groq: () => ({ base: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY, models: 'openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3.8-27b', connector: 'Groq (dev fallback, not a Sprites connector)' }),
  mock: () => ({ base: null, key: null, models: 'mock', connector: 'mock (no LLM configured)' }),
};

const provider = pickProvider();
const preset = (PRESETS[provider] || PRESETS.mock)();

// On a Sprite with no SPRITES_CONNECTION_ID, discover the connector from the gateway itself.
let discovered = !provider.startsWith('sprites-') || env.SPRITES_CONNECTION_ID || env.SPRITES_GATEWAY_URL;
async function discover() {
  if (discovered) return; discovered = true;
  const want = provider === 'sprites-openrouter' ? 'openrouter' : 'ollama';
  try {
    const r = await fetch('https://api.sprites.dev/v1/gateway/list');
    const j = await r.json();
    const all = JSON.stringify(j);
    const m = all.match(new RegExp(`https://api\\.sprites\\.dev/v1/gateway/${want}/[A-Za-z0-9_\\-]+`));
    if (m) { preset.base = m[0] + (want === 'ollama' ? '/v1' : '/api/v1'); console.log('[llm] discovered Sprites connector', preset.base); }
    else console.warn('[llm] no', want, 'connector in /v1/gateway/list — set SPRITES_CONNECTION_ID or SPRITES_GATEWAY_URL');
  } catch (e) { console.warn('[llm] gateway discovery failed', e.message); }
}
const models = (env.LLM_MODEL || preset.models).split(/[,;]/).map((s) => s.trim()).filter(Boolean);
const latencies = [];
const cooldown = new Map(); // model -> until timestamp (after a 429)
let lastStatus = null;
// json_object mode: on for groq/openrouter, off for Ollama (unsupported there); override with LLM_JSON_MODE=1/0
const jsonMode = env.LLM_JSON_MODE ? env.LLM_JSON_MODE === '1' : !/ollama/.test(provider);

function extractJson(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

async function chatJson(messages, { maxTokens = 600, temperature = 0.9, timeoutMs = 20000 } = {}) {
  if (provider === 'mock') return null;
  await discover();
  let lastErr;
  // if every model is cooling down after a 429, wait (briefly) for the first one to free up
  const soonest = Math.min(...models.map((m) => cooldown.get(m) || 0));
  if (soonest - Date.now() > 10000) return null; // long backoff (402/401/403): fail fast, caller uses canned lines
  if (soonest > Date.now()) await new Promise((r) => setTimeout(r, Math.min(9000, soonest - Date.now() + 150)));
  const order = [...models].sort((a, b) => (cooldown.get(a) || 0) - (cooldown.get(b) || 0));
  for (const model of order) {
    if ((cooldown.get(model) || 0) > Date.now()) continue;
    const body = { model, messages, max_tokens: maxTokens, temperature };
    // Ollama Cloud doesn't support structured outputs, so only ask for json_object where it's known to work.
    if (jsonMode) body.response_format = { type: 'json_object' };
    if (/gpt-oss/.test(model)) body.reasoning_effort = 'low';
    const t0 = Date.now();
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(`${preset.base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${preset.key}` },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.status === 402 || res.status === 401 || res.status === 403) {
        // out of credits / no access: don't hammer it every turn, back off for 2 minutes
        const txt = (await res.text()).slice(0, 160);
        cooldown.set(model, Date.now() + 2 * 60 * 1000);
        lastErr = new Error(`${model} ${res.status}: ${txt}`);
        lastStatus = res.status;
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        const txt = await res.text();
        const wait = Number((txt.match(/try again in ([\d.]+)s/) || [])[1] || 20);
        cooldown.set(model, Date.now() + wait * 1000);
        lastErr = new Error(`${model} ${res.status}`);
        continue;
      }
      if (!res.ok) { lastErr = new Error(`${model} ${res.status}: ${(await res.text()).slice(0, 200)}`); continue; }
      const data = await res.json();
      const ms = Date.now() - t0;
      latencies.push({ model, ms, at: Date.now() });
      if (latencies.length > 200) latencies.shift();
      const parsed = extractJson(data.choices?.[0]?.message?.content);
      if (parsed) return parsed;
      lastErr = new Error(`${model} returned non-JSON`);
    } catch (e) { lastErr = e; }
  }
  console.warn('[llm] all models failed:', lastErr?.message);
  return null;
}

function stats() {
  const ms = latencies.map((l) => l.ms).sort((a, b) => a - b);
  const q = (p) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] : null);
  return { provider, connector: preset.connector, base: preset.base && preset.base.replace(/conn_[^/]+/, 'conn_…'), models, calls: ms.length, lastStatus, jsonMode, p50_ms: q(0.5), p90_ms: q(0.9), max_ms: ms[ms.length - 1] || null };
}

module.exports = { chatJson, stats, provider, isMock: provider === 'mock' };
