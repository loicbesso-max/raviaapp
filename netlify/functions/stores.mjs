// /api/stores — magasins autour d'une position, via OpenStreetMap (serveurs Overpass).
// Passer par le serveur de Ravia permet : un vrai identifiant d'appli auprès d'Overpass,
// des délais plus longs, plusieurs serveurs de secours et un cache partagé de 7 jours.
// La position est arrondie à environ 1 km avant d'être utilisée ou mise en cache.
import { getStore } from "@netlify/blobs";
import { addUse, caller, countUses, fail, getEnv, intEnv, json, sameOrigin, usageStore } from "../lib/ravia.mjs";

const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const CACHE_DAYS = 7;
const KEEP_TAGS = ["shop", "name", "brand", "operator", "addr:city", "addr:place", "addr:municipality", "contact:city", "is_in:city", "addr:postcode"];

function slim(elements) {
  return elements.map(e => {
    const tags = {};
    for (const k of KEEP_TAGS) if (e.tags && typeof e.tags[k] === "string") tags[k] = e.tags[k].slice(0, 120);
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    return Number.isFinite(lat) && Number.isFinite(lon) ? { type: e.type, id: e.id, lat, lon, tags } : null;
  }).filter(Boolean);
}

async function overpass(query, origin) {
  const started = Date.now();
  // RAVIA_OVERPASS_URL sert uniquement aux tests locaux : ne pas la définir sur Netlify.
  for (const url of getEnv("RAVIA_OVERPASS_URL") ? [getEnv("RAVIA_OVERPASS_URL")] : ENDPOINTS) {
    const left = 24_000 - (Date.now() - started);
    if (left < 3000) break;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": `Ravia/1.0 (+${origin})`, referer: origin + "/" },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(Math.min(left, 15_000)),
      });
      if (!res.ok) { console.warn(`ravia-stores: ${new URL(url).host} a répondu ${res.status}`); continue; }
      const data = await res.json();
      if (data?.remark || !Array.isArray(data?.elements)) { console.warn(`ravia-stores: ${new URL(url).host} : ${String(data?.remark || "réponse illisible").slice(0, 120)}`); continue; }
      return data.elements;
    } catch (e) {
      console.warn(`ravia-stores: ${new URL(url).host} injoignable (${e?.name || e})`);
    }
  }
  return null;
}

export default async (req, context) => {
  if (!sameOrigin(req)) return fail(403, "ravia_origin", "Appel refusé : il doit venir de l'appli Ravia.");
  const who = await caller(req, context);
  if (!who) return fail(400, "ravia_id", "Identifiant d'appareil manquant.");
  const q = new URL(req.url).searchParams;
  const lat = Number(q.get("lat")), lon = Number(q.get("lon")), radius = Number(q.get("r"));
  if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) || ![5, 10].includes(radius)) {
    return fail(400, "ravia_bad_request", "Position ou rayon invalide.");
  }
  // Arrondi à 0,01° (environ 1 km) : on élargit d'autant le rayon pour ne rien perdre au bord.
  const rLat = Math.round(lat * 100) / 100, rLon = Math.round(lon * 100) / 100;
  const key = `${radius}/${rLat.toFixed(2)}/${rLon.toFixed(2)}`;
  const cache = getStore({ name: "ravia-stores" });
  try {
    const hit = await cache.getWithMetadata(key, { type: "json" });
    if (hit && hit.metadata && hit.metadata.expires > Date.now()) return json({ elements: hit.data, cached: true });
  } catch { /* cache illisible : on refait la recherche */ }

  const usage = usageStore(), prefix = `${who.day}/s/${who.device}/`;
  if (await countUses(usage, prefix) >= intEnv("RAVIA_STORES_LIMIT", 20)) {
    return fail(429, "ravia_quota", "Trop de recherches de magasins aujourd'hui.");
  }
  await addUse(usage, prefix);

  const around = radius * 1000 + 800;
  const query = `[out:json][timeout:20];(nwr["shop"~"^(supermarket|convenience|greengrocer|frozen_food)$"](around:${around},${rLat},${rLon}););out center tags;`;
  const elements = await overpass(query, new URL(req.url).origin);
  if (!elements) return fail(502, "ravia_stores_down", "Le service de recherche de magasins ne répond pas.");
  const data = slim(elements);
  try { await cache.setJSON(key, data, { metadata: { expires: Date.now() + CACHE_DAYS * 86_400_000 } }); } catch { /* cache facultatif */ }
  return json({ elements: data, cached: false });
};

export const config = { path: "/api/stores", method: "GET" };
