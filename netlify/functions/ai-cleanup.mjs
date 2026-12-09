// Nettoyage quotidien des compteurs d'utilisation (on garde aujourd'hui et hier).
// Planifié chaque nuit à 02:17 UTC, soit 03:17 à Paris en hiver et 04:17 en été.
// v64.2 : les signalements (ravia-reports) sont gardés 12 mois, puis effacés (durée annoncée dans Confidentialité).
import { parisDay, reportStore, usageStore } from "../lib/ravia.mjs";

const REPORT_KEEP_DAYS = 365;
async function cleanReports(started) {
  const store = reportStore(), limit = parisDay(new Date(Date.now() - REPORT_KEEP_DAYS * 86_400_000));
  let deleted = 0;
  const { directories } = await store.list({ directories: true });
  for (const day of directories.map(d => d.replace(/\/+$/, "")).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < limit).sort()) {
    const { blobs } = await store.list({ prefix: `${day}/` });
    for (let i = 0; i < blobs.length; i += 50) {
      if (Date.now() - started > 25_000) return deleted;
      await Promise.all(blobs.slice(i, i + 50).map(x => store.delete(x.key)));
      deleted += Math.min(50, blobs.length - i);
    }
  }
  return deleted;
}

export default async () => {
  const store = usageStore();
  const today = parisDay();
  const keep = new Set([today, parisDay(new Date(Date.now() - 86_400_000))]);
  const started = Date.now();
  let deleted = 0;
  try { const old = await cleanReports(started); if (old) console.log(`ravia-cleanup: ${old} signalements de plus de 12 mois supprimés`); }
  catch (err) { console.log("ravia-cleanup: nettoyage des signalements reporté", err?.message || err); }
  const { directories } = await store.list({ directories: true });
  const days = directories.map(d => d.replace(/\/+$/, "")).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (const day of days) {
    if (keep.has(day) || day > today) continue;
    const { blobs } = await store.list({ prefix: `${day}/` });
    for (let i = 0; i < blobs.length; i += 50) {
      if (Date.now() - started > 25_000) {   // limite de 30 s des fonctions planifiées : la suite demain
        console.log(`ravia-cleanup: ${deleted} entrées supprimées, reprise la nuit prochaine`);
        return;
      }
      await Promise.all(blobs.slice(i, i + 50).map(x => store.delete(x.key)));
      deleted += Math.min(50, blobs.length - i);
    }
  }
  console.log(`ravia-cleanup: ${deleted} entrées supprimées`);
};

export const config = { schedule: "17 2 * * *" };
