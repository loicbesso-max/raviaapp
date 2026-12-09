// /api/recipe-import — Extraction de recette depuis une URL publique via JSON-LD schema.org/Recipe (0 € IA).
// Garde-fous : sameOrigin, quota journalier, HTTPS uniquement, blocage strict SSRF (IP privées/locales).
import { addUse, caller, countUses, fail, intEnv, json, sameOrigin, usageStore } from "../lib/ravia.mjs";

const MAX_HTML = 550_000;

function isPrivateHost(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)) return true;
  if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^(?:::1|fc|fd|fe80:)/.test(h)) return true;
  return false;
}

function isoMinutes(iso) {
  if (typeof iso !== "string") return 0;
  const m = iso.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!m) return 0;
  return (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
}

function flattenSteps(raw) {
  const out = [];
  const walk = v => {
    if (!v) return;
    if (typeof v === "string") {
      const s = v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (s) out.push(s.slice(0, 320));
    } else if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (typeof v === "object") {
      if (v.text) walk(v.text);
      else if (v.itemListElement) walk(v.itemListElement);
    }
  };
  walk(raw);
  return out.slice(0, 18);
}

function findRecipeNode(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (Array.isArray(obj)) {
    for (const x of obj) { const r = findRecipeNode(x); if (r) return r; }
    return null;
  }
  const t = obj["@type"];
  const isRecipe = t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"));
  if (isRecipe && obj.name) return obj;
  if (Array.isArray(obj["@graph"])) return findRecipeNode(obj["@graph"]);
  return null;
}

function extractRecipeFromHtml(html) {
  const rx = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = rx.exec(html))) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const node = findRecipeNode(parsed);
      if (!node) continue;
      const name = String(node.name || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 100);
      const ingredients = (Array.isArray(node.recipeIngredient) ? node.recipeIngredient : [])
        .map(x => String(x || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 30);
      const steps = flattenSteps(node.recipeInstructions);
      const totalMin = isoMinutes(node.totalTime) || (isoMinutes(node.prepTime) + isoMinutes(node.cookTime)) || 25;
      const yieldStr = Array.isArray(node.recipeYield) ? String(node.recipeYield[0] || "") : String(node.recipeYield || "");
      const ym = yieldStr.match(/\d+/);
      const servings = ym ? Math.min(12, Math.max(1, +ym[0])) : 2;
      if (name && (ingredients.length || steps.length)) {
        return { name, time: Math.min(240, Math.max(5, totalMin)), servings, ingredients, steps };
      }
    } catch { /* JSON-LD malformé : bloc suivant */ }
  }
  return null;
}

export default async (req, context) => {
  if (req.method !== "POST") return fail(405, "ravia_method", "Méthode non prise en charge.");
  if (!sameOrigin(req)) return fail(403, "ravia_origin", "Appel refusé.");
  const who = await caller(req, context);
  if (!who) return fail(400, "ravia_id", "Identifiant d'appareil manquant.");

  let body;
  try { body = await req.json(); } catch { return fail(400, "ravia_body", "Demande illisible."); }
  let target;
  try { target = new URL(String(body?.url || "").trim()); } catch { return fail(400, "ravia_bad_url", "Adresse de recette invalide."); }
  if (target.protocol !== "https:" || target.port || target.username || isPrivateHost(target.hostname)) {
    return fail(400, "ravia_bad_url", "Seules les adresses HTTPS publiques sont acceptées.");
  }

  const usage = usageStore(), prefix = `${who.day}/ri/${who.device}/`;
  if (await countUses(usage, prefix) >= intEnv("RAVIA_IMPORT_LIMIT", 20)) {
    return fail(429, "ravia_quota", "Limite d'imports du jour atteinte.");
  }
  await addUse(usage, prefix);

  try {
    let curUrl = target;
    let res = null;
    for (let hop = 0; hop < 4; hop++) {
      if (curUrl.protocol !== "https:" || curUrl.port || curUrl.username || isPrivateHost(curUrl.hostname)) {
        return fail(403, "ravia_bad_url", "Redirection refusée.");
      }
      res = await fetch(curUrl.toString(), {
        method: "GET",
        headers: { "user-agent": "Ravia/1.0 (+https://raviaapp.netlify.app)", accept: "text/html,application/xhtml+xml" },
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || hop === 3) return fail(403, "ravia_bad_url", "Redirection non autorisée.");
        try { curUrl = new URL(loc, curUrl); } catch { return fail(403, "ravia_bad_url", "Redirection invalide."); }
        continue;
      }
      break;
    }
    if (!res || !res.ok) return fail(res?.status === 401 || res?.status === 402 || res?.status === 403 ? res.status : 502, "ravia_fetch_fail", `Site inaccessible (HTTP ${res?.status || 0}).`);
    const finalUrl = curUrl;
    const html = (await res.text()).slice(0, MAX_HTML);
    const recipe = extractRecipeFromHtml(html);
    if (!recipe) return fail(404, "ravia_no_recipe", "Aucune fiche recette structurée (schema.org) trouvée sur cette page.");
    return json({ ok: true, source: finalUrl.hostname, recipe });
  } catch (e) {
    return fail(502, "ravia_fetch_fail", e?.name === "TimeoutError" ? "Le site a mis trop de temps à répondre." : "Impossible de lire cette page.");
  }
};

export const config = { path: "/api/recipe-import", method: "POST" };
