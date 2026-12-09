// /api/ai — l'IA de Ravia sans clé pour l'utilisateur (v65 : support natif tool-calling Gemini & OpenRouter).
//
// POST : l'appli envoie { model, messages, tools, max_tokens, temperature, reasoning, kind, timeout_ms }.
//        La fonction vérifie la demande et la limite du jour, ajoute la clé Gemini / OpenRouter (cachée dans
//        les variables d'environnement Netlify) et renvoie la réponse au format unifié
//        { choices: [{ message: { role: "assistant", content, tool_calls } }], model }.
// GET  : renvoie la limite du jour et ce qu'il reste à cet appareil, sans rien consommer.
import { after, addUse, caller, countUses, fail, getEnv, json, limits, sameOrigin, usageStore } from "../lib/ravia.mjs";

const openRouterUrl = () => getEnv("RAVIA_OPENROUTER_URL") || "https://openrouter.ai/api/v1/chat/completions";
const MAX_BODY = 2_500_000;
const MAX_IMAGE = 2_000_000;
const MAX_TEXT = 120_000;
const MAX_MESSAGES = 40;
const MAX_TOKENS = 5000;
const MAX_TOOLS = 40;

const FALLBACKS = [
  { name: "groq", url: "https://api.groq.com/openai/v1/chat/completions", key: "GROQ_API_KEY",
    text: ["GROQ_MODEL", "llama-3.3-70b-versatile"], vision: ["GROQ_VISION_MODEL", "meta-llama/llama-4-scout-17b-16e-instruct"] },
  { name: "cerebras", url: "https://api.cerebras.ai/v1/chat/completions", key: "CEREBRAS_API_KEY",
    text: ["CEREBRAS_MODEL", "gpt-oss-120b"], vision: ["CEREBRAS_VISION_MODEL", ""] },
  { name: "nvidia", url: "https://integrate.api.nvidia.com/v1/chat/completions", key: "NVIDIA_API_KEY",
    text: ["NVIDIA_MODEL", "meta/llama-3.3-70b-instruct"], vision: ["NVIDIA_VISION_MODEL", ""] },
];

let openRouterPausedUntil = 0, openRouterPauseScope = "";
function nextUtcMidnight() {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}
function saturated(scope) {
  return { status: 429, data: { error: { code: "ravia_saturated", scope,
    message: scope === "day" ? "Limite du jour de l'IA gratuite atteinte." : "Trop de demandes en même temps." } } };
}

function readyFallbacks(withImage) {
  return FALLBACKS.map(p => {
    const key = getEnv(p.key);
    const [envName, def] = withImage ? p.vision : p.text;
    const model = getEnv(envName) || def;
    return key && model ? { name: p.name, url: p.url, key, model } : null;
  }).filter(Boolean);
}

function allowedModel(id) {
  if (typeof id !== "string" || id.length > 120) return false;
  if (id === "openrouter/free") return true;
  const extra = getEnv("RAVIA_EXTRA_MODELS").split(",").map(s => s.trim()).filter(Boolean);
  if (extra.includes(id)) return true;
  return /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*:free$/i.test(id);
}

const clampInt = (v, min, max, def) => (Number.isFinite(+v) ? Math.min(max, Math.max(min, Math.round(+v))) : def);
const clampNum = (v, min, max, def) => (Number.isFinite(+v) ? Math.min(max, Math.max(min, +v)) : def);

function sanitizeTools(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_TOOLS) return null;
  const out = [];
  for (const t of raw) {
    if (!t || typeof t !== "object" || Array.isArray(t)) return null;
    const name = typeof t.name === "string" ? t.name.trim() : "";
    const description = typeof t.description === "string" ? t.description.trim().slice(0, 400) : "";
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(name) || !description) return null;
    const parameters = t.parameters && typeof t.parameters === "object" && !Array.isArray(t.parameters)
      ? t.parameters
      : { type: "object", properties: {} };
    if (JSON.stringify(parameters).length > 4000) return null;
    out.push({ name, description, parameters });
  }
  return out;
}

function validate(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: "demande illisible" };
  if (!allowedModel(b.model)) return { error: "modèle non autorisé" };
  if (!Array.isArray(b.messages) || !b.messages.length || b.messages.length > MAX_MESSAGES) return { error: "messages manquants ou trop nombreux" };
  const tools = sanitizeTools(b.tools);
  if (tools === null) return { error: "schéma d'outils invalide" };
  let chars = 0, images = 0;
  const messages = [];
  for (const m of b.messages) {
    if (!m || !["system", "user", "assistant"].includes(m.role)) return { error: "rôle de message invalide" };
    if (typeof m.content === "string") {
      chars += m.content.length;
      messages.push({ role: m.role, content: m.content });
      continue;
    }
    if (!Array.isArray(m.content) || m.role !== "user" || m.content.length > 6) return { error: "contenu de message invalide" };
    const parts = [];
    for (const p of m.content) {
      if (p && p.type === "text" && typeof p.text === "string") {
        chars += p.text.length;
        parts.push({ type: "text", text: p.text });
      } else if (p && p.type === "image_url" && typeof p.image_url?.url === "string"
        && p.image_url.url.length <= MAX_IMAGE && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.image_url.url)) {
        images++;
        parts.push({ type: "image_url", image_url: { url: p.image_url.url } });
      } else return { error: "partie de message invalide" };
    }
    messages.push({ role: "user", content: parts });
  }
  if (chars > MAX_TEXT) return { error: "demande trop longue" };
  if (images > 2) return { error: "trop d'images" };
  return {
    model: b.model,
    messages,
    tools,
    max_tokens: clampInt(b.max_tokens, 1, MAX_TOKENS, 900),
    temperature: clampNum(b.temperature, 0, 1.5, 0.4),
    reasoning: b.reasoning && b.reasoning.enabled === false ? { enabled: false } : undefined,
    timeout: clampInt(b.timeout_ms, 3000, 28000, 20000),
    kind: b.kind === "price" ? "price" : "main",
    withImage: images > 0,
  };
}

const unwrap = data => (Array.isArray(data) ? data[0] : data);
const textOf = raw => {
  const data = unwrap(raw);
  const c = data && Array.isArray(data.choices) && data.choices[0];
  return c && c.message && typeof c.message.content === "string" ? c.message.content.trim() : "";
};
const callsOf = raw => {
  const data = unwrap(raw);
  const c = data && Array.isArray(data.choices) && data.choices[0];
  const rawCalls = c && c.message && Array.isArray(c.message.tool_calls) ? c.message.tool_calls : [];
  return rawCalls.map(tc => {
    if (tc && typeof tc.name === "string") return { name: tc.name, args: tc.args && typeof tc.args === "object" ? tc.args : {} };
    if (tc && tc.function && typeof tc.function.name === "string") {
      let args = {};
      if (typeof tc.function.arguments === "string") {
        try { args = JSON.parse(tc.function.arguments); } catch { args = {}; }
      } else if (tc.function.arguments && typeof tc.function.arguments === "object") {
        args = tc.function.arguments;
      }
      return { name: tc.function.name, args };
    }
    return null;
  }).filter(Boolean);
};
const hasUsableReply = raw => Boolean(textOf(raw) || callsOf(raw).length);
const errMsg = raw => { const data = unwrap(raw); const e = data && data.error; return String((e && (e.message || (typeof e === "string" ? e : JSON.stringify(e)))) || "").slice(0, 300); };

function normalizeOpenAIResponse(data, fallbackModel) {
  const text = textOf(data);
  const calls = callsOf(data);
  if (!text && !calls.length) return data;
  return {
    ...data,
    model: (data && data.model) || fallbackModel,
    choices: [{
      message: {
        role: "assistant",
        content: text,
        ...(calls.length ? { tool_calls: calls } : {}),
      },
    }],
  };
}

function toOpenAITools(tools) {
  if (!tools || !tools.length) return undefined;
  return tools.map(t => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

async function post(url, key, body, ms, extraHeaders = {}, googleKeyHeader = false) {
  try {
    const auth = googleKeyHeader ? { "x-goog-api-key": key } : { authorization: `Bearer ${key}` };
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...auth, ...extraHeaders },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(1000, ms)),
    });
    let data = null;
    try { data = await res.json(); } catch { /* réponse non JSON */ }
    return { status: res.status, data };
  } catch (e) {
    return { status: 0, data: { error: { message: e && e.name === "TimeoutError" ? "délai dépassé" : "fournisseur injoignable" } } };
  }
}

const worthFallback = r => r.status === 0 || r.status === 402 || r.status === 408 || r.status === 429 || r.status >= 500;

const geminiBase = () => getEnv("RAVIA_GEMINI_BASE") || "https://generativelanguage.googleapis.com/v1beta";
let geminiPicked = null;

function versionOf(name) {
  const m = name.match(/gemini-(\d+)(?:\.(\d+))?/);
  return m ? +m[1] * 100 + (+m[2] || 0) : 0;
}
async function pickGeminiModel(key, force = false) {
  const fixed = getEnv("GEMINI_MODEL");
  if (fixed) return fixed.replace(/^models\//, "");
  if (geminiPicked && !force) return geminiPicked;
  try {
    const res = await fetch(`${geminiBase()}/models?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(5000) });
    const data = await res.json();
    const names = (data.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map(m => String(m.name || "").replace(/^models\//, ""))
      .filter(n => /^gemini-[\d.]+-flash/.test(n) && !/preview|exp|image|tts|live|audio|thinking|embedding|lite-\d/.test(n));
    const lite = names.filter(n => /flash-lite/.test(n)), any = lite.length ? lite : names;
    any.sort((x, y) => versionOf(y) - versionOf(x) || x.length - y.length);
    if (any[0]) { geminiPicked = any[0]; console.log(`ravia: modèle Gemini choisi : ${geminiPicked}`); return geminiPicked; }
    console.warn(`ravia: liste des modèles Gemini vide (${res.status}) : ${errMsg(data)}`);
  } catch (e) { console.warn(`ravia: liste des modèles Gemini impossible (${e?.name || e})`); }
  return geminiPicked || "gemini-2.5-flash-lite";
}

function toGemini(p) {
  const system = [], contents = [];
  for (const m of p.messages) {
    if (m.role === "system") { system.push(typeof m.content === "string" ? m.content : ""); continue; }
    const parts = typeof m.content === "string" ? [{ text: m.content }] : m.content.map(x => {
      if (x.type === "text") return { text: x.text };
      const mm = x.image_url.url.match(/^data:(image\/[a-z]+);base64,(.*)$/);
      return { inlineData: { mimeType: mm[1], data: mm[2] } };
    });
    contents.push({ role: m.role === "assistant" ? "model" : "user", parts });
  }
  const body = { contents, generationConfig: { maxOutputTokens: Math.min(p.max_tokens + 2048, 8192), temperature: p.temperature } };
  if (system.length) body.systemInstruction = { parts: [{ text: system.join("\n\n") }] };
  if (p.tools && p.tools.length) {
    body.tools = [{
      functionDeclarations: p.tools.map(t => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })),
    }];
  }
  return body;
}

async function askGemini(p, key, deadline) {
  let model = await pickGeminiModel(key);
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline - Date.now();
    if (left < 1500) return { status: 0, data: { error: { message: "délai dépassé" } } };
    let r;
    try {
      const res = await fetch(`${geminiBase()}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(toGemini(p)), signal: AbortSignal.timeout(left),
      });
      let data = null; try { data = await res.json(); } catch {}
      r = { status: res.status, data };
    } catch (e) { return { status: 0, data: { error: { message: e?.name === "TimeoutError" ? "délai dépassé" : "Gemini injoignable" } } }; }
    if (r.status === 404 && attempt === 0 && !getEnv("GEMINI_MODEL")) { model = await pickGeminiModel(key, true); continue; }
    if (r.status !== 200) return r;
    const d = unwrap(r.data), parts = d?.candidates?.[0]?.content?.parts || [];
    const text = parts.filter(x => typeof x.text === "string" && !x.thought).map(x => x.text).join("").trim();
    const calls = parts.filter(x => x && x.functionCall && typeof x.functionCall.name === "string").map(x => ({
      name: x.functionCall.name,
      args: x.functionCall.args && typeof x.functionCall.args === "object" ? x.functionCall.args : {},
    }));
    if (!text && !calls.length) return { status: 502, data: { error: { message: `réponse vide de Gemini (${d?.candidates?.[0]?.finishReason || d?.promptFeedback?.blockReason || "?"})` } } };
    return {
      status: 200,
      data: {
        choices: [{ message: { role: "assistant", content: text, ...(calls.length ? { tool_calls: calls } : {}) } }],
        model: `gemini:${model}`,
      },
    };
  }
}

export async function askUpstream(p, origin) {
  const deadline = Date.now() + p.timeout;
  const gKey = getEnv("GEMINI_API_KEY");
  let gemErr = null;
  if (gKey) {
    const g = await askGemini(p, gKey.trim(), deadline);
    if (g.status === 200) return g;
    console.warn(`ravia: Gemini a répondu ${g.status} : ${errMsg(g.data) || JSON.stringify(g.data).slice(0, 200)}`);
    gemErr = g;
  }
  const orKey = getEnv("OPENROUTER_API_KEY");
  if (gemErr && !orKey && !readyFallbacks(p.withImage).length) {
    if (gemErr.status === 401 || gemErr.status === 403) return { status: 503, data: { error: { code: "ravia_upstream_auth", message: "Le service d'IA de Ravia est mal configuré." } } };
    if (gemErr.status === 429) return { status: 429, data: { error: { code: "ravia_saturated", scope: "minute", message: "Trop de demandes en même temps." } } };
    return { status: gemErr.status || 502, data: { error: { message: errMsg(gemErr.data) || "Gemini indisponible" } } };
  }
  let last = null, authProblem = false;

  const paused = orKey && Date.now() < openRouterPausedUntil;
  let sat = paused ? saturated(openRouterPauseScope) : null;
  const oaTools = toOpenAITools(p.tools);
  if (orKey && !paused) {
    const body = { model: p.model, messages: p.messages, max_tokens: p.max_tokens, temperature: p.temperature };
    if (p.reasoning) body.reasoning = p.reasoning;
    if (oaTools) { body.tools = oaTools; body.tool_choice = "auto"; }
    const r = await post(openRouterUrl(), orKey, body, deadline - Date.now(), { "HTTP-Referer": origin, "X-Title": "Ravia" });
    if (r.status === 200) return { status: 200, data: normalizeOpenAIResponse(r.data, p.model) };
    if (r.status === 401 || (r.status === 403 && !/flag|moderat/i.test(errMsg(r.data)))) {
      authProblem = true;
      console.error(`ravia: OpenRouter refuse la clé du serveur (${r.status}) : ${errMsg(r.data)}`);
    } else if (!worthFallback(r)) {
      return r;
    }
    if (r.status === 429) {
      const m = errMsg(r.data);
      if (/free-models-per-day|per.?day|daily/i.test(m)) { openRouterPausedUntil = nextUtcMidnight(); openRouterPauseScope = "day"; }
      else if (/free-models-per-min|per.?min/i.test(m)) { openRouterPausedUntil = Date.now() + 60_000; openRouterPauseScope = "minute"; }
      if (Date.now() < openRouterPausedUntil) {
        console.warn(`ravia: limite OpenRouter atteinte (${openRouterPauseScope}) : ${m}`);
        last = sat = saturated(openRouterPauseScope);
      } else last = r;
    } else last = r;
  }

  for (const fb of readyFallbacks(p.withImage)) {
    const left = deadline - Date.now();
    if (left < 2500) break;
    const fbBody = { model: fb.model, messages: p.messages, max_tokens: Math.min(p.max_tokens, 4096), temperature: p.temperature };
    if (oaTools) { fbBody.tools = oaTools; fbBody.tool_choice = "auto"; }
    const r = await post(fb.url, fb.key, fbBody, left);
    if (r.status === 200 && hasUsableReply(r.data)) {
      const normData = normalizeOpenAIResponse(r.data, fb.model);
      return { status: 200, data: { ...normData, model: `${fb.name}:${(r.data && r.data.model) || fb.model}` } };
    }
    if (r.status === 401 || r.status === 403) console.error(`ravia: ${fb.name} refuse sa clé (${r.status})`);
    last = r.status === 200 ? { status: 200, data: { choices: [{ message: { content: "" } }], model: fb.name } } : r;
  }

  if (authProblem && (!last || last.status === 401 || last.status === 403)) {
    return { status: 503, data: { error: { code: "ravia_upstream_auth", message: "Le service d'IA de Ravia est mal configuré." } } };
  }
  if (sat) return sat;
  if (!last) return { status: 503, data: { error: { code: "ravia_not_configured", message: "L'IA de Ravia n'est pas encore configurée sur le serveur." } } };
  return { status: last.status || 502, data: { error: { message: errMsg(last.data) || "fournisseur indisponible" } } };
}

export default async (req, context) => {
  if (!sameOrigin(req)) return fail(403, "ravia_origin", "Appel refusé : il doit venir de l'appli Ravia.");
  const who = await caller(req, context);
  if (!who) return fail(400, "ravia_id", "Identifiant d'appareil manquant.");
  const L = limits();
  const store = usageStore();
  const configured = !!getEnv("GEMINI_API_KEY") || !!getEnv("OPENROUTER_API_KEY") || readyFallbacks(false).length > 0;

  if (req.method === "GET") {
    const used = await countUses(store, `${who.day}/d/${who.device}/a/`);
    return json({ ok: true, configured, limit: L.daily, left: Math.max(0, L.daily - used), toolsSupported: true });
  }
  if (req.method !== "POST") return fail(405, "ravia_method", "Méthode non prise en charge.");

  if ((+req.headers.get("content-length") || 0) > MAX_BODY) return fail(413, "ravia_too_big", "Demande trop lourde.");
  let raw;
  try { raw = await req.text(); } catch { return fail(400, "ravia_body", "Demande illisible."); }
  if (raw.length > MAX_BODY) return fail(413, "ravia_too_big", "Demande trop lourde.");
  let body;
  try { body = JSON.parse(raw); } catch { return fail(400, "ravia_body", "Demande illisible."); }
  const p = validate(body);
  if (p.error) return fail(400, "ravia_bad_request", p.error);

  if (!configured) return fail(503, "ravia_not_configured", "L'IA de Ravia n'est pas encore configurée sur le serveur.");

  const bucket = p.kind === "price" ? "p" : "a";
  const limit = bucket === "p" ? L.price : L.daily;
  const devicePrefix = `${who.day}/d/${who.device}/${bucket}/`;
  const networkPrefix = `${who.day}/n/${who.network}/`;
  const [usedDevice, usedNetwork] = await Promise.all([countUses(store, devicePrefix), countUses(store, networkPrefix)]);
  if (usedDevice >= limit) {
    return fail(429, "ravia_quota", "Limite du jour atteinte.", { limit, left: 0, kind: p.kind });
  }
  if (usedNetwork >= L.network) {
    return fail(429, "ravia_quota_network", "Trop de demandes depuis cette connexion aujourd'hui.", { limit, left: Math.max(0, limit - usedDevice), kind: p.kind });
  }

  await after(context, addUse(store, networkPrefix));
  const r = await askUpstream(p, new URL(req.url).origin);
  let left = limit - usedDevice;
  if (r.status === 200 && hasUsableReply(r.data)) {
    left -= 1;
    await after(context, addUse(store, devicePrefix));
  }
  return json(r.data ?? { error: { message: "réponse vide" } }, r.status, {
    "x-ravia-left": String(Math.max(0, left)),
    "x-ravia-limit": String(limit),
    "x-ravia-kind": p.kind,
  });
};

export const config = { path: "/api/ai", method: ["GET", "POST"] };
