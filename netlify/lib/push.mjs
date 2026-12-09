// Notifications hors de l'appli (Web Push) — outils communs.
// Le serveur ne reçoit que l'adresse d'abonnement fournie par le navigateur et les HEURES des prochains rappels.
// Aucun texte de rappel, aucun repas, aucun journal : les messages sont préparés et lus sur le téléphone.
import { getStore } from "@netlify/blobs";
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { getEnv } from "./ravia.mjs";

export const PUSH_STORE = "ravia-push";
export const pushStore = () => getStore({ name: PUSH_STORE, consistency: "strong" });

// Services de notification connus : on n'envoie jamais de requête vers une autre adresse.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9.-]+\.push\.apple\.com$/];

export function validEndpoint(value) {
  if (typeof value !== "string" || value.length > 1000) return null;
  const testBase = getEnv("RAVIA_PUSH_TEST_URL");          // tests locaux uniquement
  if (testBase && value.startsWith(testBase)) return value;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    return PUSH_HOSTS.some(rx => rx.test(u.hostname)) ? u.toString() : null;
  } catch { return null; }
}

export async function endpointKey(endpoint) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return "sub/" + [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

const b64u = buf => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function rawPublic(keyObject) {
  const jwk = keyObject.export({ format: "jwk" });
  return b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]));
}

let cached = null;
/** Clés VAPID : variables RAVIA_VAPID_PRIVATE (JWK JSON) si présentes, sinon créées une fois et rangées dans Blobs. */
export async function vapidKeys(store = pushStore()) {
  if (cached) return cached;
  const fromEnv = getEnv("RAVIA_VAPID_PRIVATE");
  let jwk = null;
  if (fromEnv) { try { jwk = JSON.parse(fromEnv); } catch { jwk = null; } }
  if (!jwk) {
    jwk = await store.get("vapid", { type: "json" });
    if (!jwk) {
      const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      await store.setJSON("vapid", privateKey.export({ format: "jwk" }), { onlyIfNew: true });
      jwk = await store.get("vapid", { type: "json" });   // relit : si deux appels se croisent, une seule clé gagne
    }
  }
  const privateKey = createPrivateKey({ key: jwk, format: "jwk" });
  cached = { privateKey, publicKey: rawPublic(createPublicKey(privateKey)) };
  return cached;
}

/** Jeton VAPID (RFC 8292) signé en ES256, valable 12 h. */
export function vapidJwt(endpoint, keys, subject) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: keys.privateKey, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${b64u(sig)}`;
}

/** Envoie une notification « vide » : le téléphone affiche le rappel qu'il a lui-même préparé. */
export async function sendPush(endpoint, keys, subject, ttl = 1800) {
  const url = validEndpoint(endpoint);
  if (!url) return { status: 0 };
  const res = await fetch(url, {
    method: "POST",
    headers: { TTL: String(ttl), Urgency: "normal", "Content-Length": "0",
      Authorization: `vapid t=${vapidJwt(url, keys, subject)}, k=${keys.publicKey}` },
    signal: AbortSignal.timeout(8000),
  });
  return { status: res.status };
}

/** Nettoie un planning reçu du téléphone : au plus 4 rappels, dans les 48 h, espacés d'au moins 30 min. */
export function cleanPlan(plan, now = Date.now()) {
  if (!Array.isArray(plan)) return [];
  const kinds = new Set(["meal", "day", "water", "streak"]);   // v64.4 : « day » = bilan du soir
  const out = [];
  for (const x of plan.slice(0, 10)) {
    const at = Number(x?.at);
    if (!Number.isSafeInteger(at) || at <= now || at > now + 48 * 3600_000) continue;
    if (!kinds.has(x?.type)) continue;
    if (out.some(y => Math.abs(y.at - at) < 30 * 60_000)) continue;
    out.push({ at, type: x.type });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 4);
}
