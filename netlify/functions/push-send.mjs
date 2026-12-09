// Envoi des rappels hors de l'appli, toutes les 10 minutes.
// Pour chaque abonnement : si un rappel est dû (heure passée depuis moins de 20 min), on envoie une notification vide.
// Le téléphone affiche alors le message qu'il a préparé, seulement si le repas n'a pas été noté entre-temps.
// Les abonnements expirés (404/410) ou inactifs depuis 30 jours sont supprimés.
import { getEnv } from "../lib/ravia.mjs";
import { pushStore, sendPush, vapidKeys } from "../lib/push.mjs";

export default async () => {
  const store = pushStore();
  const keys = await vapidKeys(store);
  const subject = getEnv("URL") || "https://raviaapp.netlify.app";
  const now = Date.now(), started = now;
  let sent = 0, removed = 0;
  const { blobs } = await store.list({ prefix: "sub/" });
  for (const { key } of blobs) {
    if (Date.now() - started > 25_000) break;                 // limite des fonctions planifiées : la suite au prochain passage
    const rec = await store.get(key, { type: "json" });
    if (!rec?.endpoint) { await store.delete(key); removed++; continue; }
    if (now - (rec.updated || 0) > 30 * 86_400_000) { await store.delete(key); removed++; continue; }
    const plan = Array.isArray(rec.plan) ? rec.plan : [];
    const due = plan.filter(x => x.at <= now && x.at > now - 20 * 60_000);
    const rest = plan.filter(x => x.at > now);
    if (due.length) {
      try {
        const { status } = await sendPush(rec.endpoint, keys, subject);
        if (status === 404 || status === 410) { await store.delete(key); removed++; continue; }
        if (status >= 200 && status < 300) sent++;
        else console.log(`ravia-push: refus ${status}`);
      } catch (err) { console.log("ravia-push: envoi impossible", err?.message || err); }
    }
    if (due.length || rest.length !== plan.length) await store.setJSON(key, { ...rec, plan: rest });
  }
  console.log(`ravia-push: ${sent} rappels envoyés, ${removed} abonnements supprimés`);
};

export const config = { schedule: "*/10 * * * *" };
