// /api/push — abonnement aux rappels hors de l'appli.
// GET  /api/push            → clé publique VAPID
// POST {action:"sync", sub:{endpoint}, plan:[{at,type}]} → enregistre l'abonnement et les heures des prochains rappels
// POST {action:"stop", endpoint}                         → supprime l'abonnement
import { fail, json, sameOrigin } from "../lib/ravia.mjs";
import { cleanPlan, endpointKey, pushStore, validEndpoint, vapidKeys } from "../lib/push.mjs";

export default async (req) => {
  if (!sameOrigin(req)) return fail(403, "ravia_forbidden", "Appel refusé.");
  const store = pushStore();
  if (req.method === "GET") {
    const { publicKey } = await vapidKeys(store);
    return json({ publicKey }, 200, { "cache-control": "public, max-age=3600" });
  }
  if (req.method !== "POST") return fail(405, "ravia_method", "Méthode non prise en charge.");
  const text = await req.text();
  if (text.length > 4000) return fail(413, "ravia_too_big", "Demande trop grande.");
  let body;
  try { body = JSON.parse(text); } catch { return fail(400, "ravia_bad_json", "Demande illisible."); }
  const endpoint = validEndpoint(body?.action === "stop" ? body.endpoint : body?.sub?.endpoint);
  if (!endpoint) return fail(400, "ravia_bad_endpoint", "Abonnement invalide.");
  const key = await endpointKey(endpoint);
  if (body.action === "stop") {
    await store.delete(key);
    return json({ ok: true });
  }
  if (body.action !== "sync") return fail(400, "ravia_bad_action", "Action inconnue.");
  const plan = cleanPlan(body.plan);
  if (!plan.length) {
    // Rien de prévu : on garde l'abonnement, sans rappel en attente.
    await store.setJSON(key, { endpoint, plan: [], updated: Date.now() });
    return json({ ok: true, planned: 0 });
  }
  await store.setJSON(key, { endpoint, plan, updated: Date.now() });
  return json({ ok: true, planned: plan.length });
};

export const config = { path: "/api/push" };
