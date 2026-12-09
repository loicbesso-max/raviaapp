// /api/report — « Signaler » : réponse de l'IA (règle Google Play), bug ou avis.
// Enregistre le signalement dans le stockage Netlify Blobs « ravia-reports ».
// L'appli envoie aussi une copie au formulaire Netlify « signalement » : c'est elle qui te
// prévient par e-mail (Netlify > Forms > Form notifications).
// Pour les lire : Netlify > ton projet > Data & Storage > Blobs > ravia-reports.
import { addUse, caller, countUses, fail, json, limits, reportStore, sameOrigin, usageStore } from "../lib/ravia.mjs";

const REASONS = ["offensive", "dangerous", "wrong", "bug", "idea", "other"];
const cut = (v, n) => (typeof v === "string" ? v.replace(/\u0000/g, "").trim().slice(0, n) : "");

export default async (req, context) => {
  if (req.method !== "POST") return fail(405, "ravia_method", "Méthode non prise en charge.");
  if (!sameOrigin(req)) return fail(403, "ravia_origin", "Appel refusé : il doit venir de l'appli Ravia.");
  const who = await caller(req, context);
  if (!who) return fail(400, "ravia_id", "Identifiant d'appareil manquant.");

  let raw;
  try { raw = await req.text(); } catch { return fail(400, "ravia_body", "Signalement illisible."); }
  if (raw.length > 40_000) return fail(413, "ravia_too_big", "Signalement trop long.");
  let b;
  try { b = JSON.parse(raw); } catch { return fail(400, "ravia_body", "Signalement illisible."); }
  const reason = REASONS.includes(b && b.reason) ? b.reason : null;
  const text = cut(b && b.text, 6000);
  if (!reason || !text) return fail(400, "ravia_bad_request", "Motif ou texte manquant.");

  const usage = usageStore();
  const prefix = `${who.day}/r/${who.device}/`;
  if (await countUses(usage, prefix) >= limits().reports) {
    return fail(429, "ravia_report_quota", "Trop de signalements aujourd'hui depuis cet appareil.");
  }

  const at = new Date().toISOString();
  const key = `${who.day}/${at.slice(11, 19).replace(/:/g, "")}-${crypto.randomUUID().slice(0, 8)}`;
  await reportStore().setJSON(key, {
    at,
    reason,
    comment: cut(b.comment, 1000),
    text,
    model: cut(b.model, 120),
    where: cut(b.where, 40),
    version: cut(b.version, 20),
    device: who.device.slice(0, 10),   // empreinte anonyme : regroupe les signalements d'un même appareil
  });
  await addUse(usage, prefix);
  console.log(`ravia: nouveau signalement ${key} (${reason})`);
  return json({ ok: true });
};

export const config = { path: "/api/report", method: "POST" };
