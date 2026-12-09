// Outils partagés par les fonctions Netlify de Ravia.
// Rien de secret ici : les clés sont lues dans les variables d'environnement Netlify.
import { getStore } from "@netlify/blobs";

export const USAGE_STORE = "ravia-usage";     // compteurs du jour (effacés après 2 jours)
export const REPORT_STORE = "ravia-reports";  // signalements de réponses de l'IA

const env = name => (typeof Netlify !== "undefined" ? Netlify.env.get(name) : process.env[name]) || "";

export function intEnv(name, def, min = 0, max = 1000000) {
  const v = parseInt(env(name), 10);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
}
export const getEnv = env;

/** Limites quotidiennes, réglables sans toucher au code (variables d'environnement). */
export function limits() {
  return {
    daily: intEnv("RAVIA_DAILY_LIMIT", 40),     // réponses de l'IA par appareil et par jour (coach, photos, estimations…)
    price: intEnv("RAVIA_PRICE_LIMIT", 40),     // estimations de prix par appareil et par jour (compteur séparé)
    network: intEnv("RAVIA_IP_LIMIT", 400),     // appels par connexion internet et par jour (anti-abus)
    reports: intEnv("RAVIA_REPORT_LIMIT", 15),  // signalements par appareil et par jour
  };
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}
export function fail(status, code, message, extra = {}) {
  return json({ error: { code, message, ...extra } }, status);
}

/** Accepte seulement les appels venant de l'appli elle-même (même site). */
export function sameOrigin(req) {
  const host = new URL(req.url).host;
  const origin = req.headers.get("origin");
  if (origin) {
    try { return new URL(origin).host === host; } catch { return false; }
  }
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const referer = req.headers.get("referer");
  if (referer) {
    try { return new URL(referer).host === host; } catch { return false; }
  }
  return false;
}

/** Date du jour en France (AAAA-MM-JJ) : les compteurs repartent à minuit, heure de Paris. */
export function parisDay(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

async function sha(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

// IPv6 : un abonné change souvent d'adresse à l'intérieur de son bloc /64, on compte donc le bloc.
function networkOf(ip) {
  const v4 = ip.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];                       // IPv4, y compris « ::ffff:1.2.3.4 »
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  return full.slice(0, 4).map(x => x.toLowerCase().replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/**
 * Qui appelle : identifiant aléatoire de l'appareil (créé par l'appli) + connexion internet.
 * Les deux sont hachés avant d'être stockés : on ne garde ni l'identifiant brut ni l'adresse IP.
 */
export async function caller(req, context) {
  const raw = (req.headers.get("x-ravia-id") || "").trim();
  if (!/^[A-Za-z0-9-]{16,64}$/.test(raw)) return null;
  const salt = env("RAVIA_SALT") || context?.site?.id || "ravia";
  const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "0.0.0.0";
  const [device, network] = await Promise.all([sha(`${salt}|device|${raw}`), sha(`${salt}|net|${networkOf(ip)}`)]);
  return { device, network, day: parisDay() };
}

export function usageStore() {
  return getStore({ name: USAGE_STORE, consistency: "strong" });
}
export function reportStore() {
  return getStore({ name: REPORT_STORE, consistency: "strong" });
}

// Compteurs : une petite entrée par utilisation, qu'on compte ensuite.
// Pas de « lire, ajouter 1, réécrire » : deux appels simultanés ne peuvent pas s'écraser.
export async function countUses(store, prefix) {
  const { blobs } = await store.list({ prefix });
  return blobs.length;
}
export function addUse(store, prefix) {
  return store.set(`${prefix}${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`, "1");
}

/** Termine un travail après la réponse si la plateforme le permet, sinon l'attend. */
export async function after(context, promise) {
  const safe = Promise.resolve(promise).catch(err => console.error("ravia: écriture du compteur impossible", err?.message || err));
  if (context && typeof context.waitUntil === "function") context.waitUntil(safe);
  else await safe;
}
