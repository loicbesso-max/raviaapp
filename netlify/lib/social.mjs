// Ravia — mode en ligne entre proches v2 (groupes privés, vrai chat, stock LWW, dépenses Spliit, pactes perso).
// Règles « Cloison de Verre » : jamais de poids corporel, de calories, de macros ni de message de soutien privé.
import { getStore } from "@netlify/blobs";
import { getEnv, parisDay } from "./ravia.mjs";

export const SOCIAL_STORE = "ravia-social";
export const socialStore = () => getStore({ name: SOCIAL_STORE, consistency: "strong" });

export const MAX_MEMBERS = 12;
export const MAX_GROUPS = 5;
export const MAX_CREATES_PER_DAY = 3;
export const KEEP_DAYS = 40;
export const CHAT_KEEP_DAYS = 30;
export const CHAT_MAX_MESSAGES = 150;
export const MAX_SHARED_OPS = 30;
export const REACTIONS = ["clap", "fire", "muscle", "leaf", "drop"]; // 👏 🔥 💪 🌱 💧
export const CARD_TYPES = ["text", "pantry", "shop_alert", "expense", "poll", "ai"];
export const CHALLENGES = {
  regularite: { label: "Journées validées", unit: "jours", perMemberWeek: 5 },
  eau: { label: "Verres d'eau", unit: "verres", perMemberWeek: 42 },
  legumes: { label: "Portions de légumes", unit: "portions", perMemberWeek: 21 },
  pas: { label: "Pas", unit: "pas", perMemberWeek: 42000 },
};
const CAPS = { meals: 4, water: 8, veg: 5, steps: 10000 , saved: 20 };
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BAD_WORDS = ["connard", "connasse", "salope", "pute", "encule", "enculé", "batard", "bâtard", "nique", "pd", "fdp", "ntm", "nazi", "hitler", "negro", "bougnoule", "youpin", "pédé", "pede", "tapette", "gouine", "chienne", "merde", "bite", "couille"];

const enc = new TextEncoder();
async function sha(text, len = 64) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, len);
}
function salt() { return getEnv("RAVIA_SALT") || "ravia"; }

export async function identity(req) {
  const raw = (req.headers.get("x-ravia-social") || "").trim();
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(raw)) return null;
  const key = await sha(`${salt()}|social|${raw}`);
  const pid = await sha(`${salt()}|pid|${key}`, 12);
  return { key, pid };
}

export function hasBadWord(text) {
  const flat = String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, " ");
  const words = flat.split(/\s+/), glued = flat.replace(/\s+/g, "");
  return BAD_WORDS.some(w => { const b = w.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); return words.includes(b) || (b.length >= 5 && glued.includes(b)); });
}

/** Pare-feu « Cloison de Verre » : censure calories, macros chiffrées et poids corporel avant toute publication groupe. */
export function sanitizeForGroupChat(raw, maxLen = 400) {
  let text = String(raw ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  let redacted = false;
  const rules = [
    /\b\d+(?:[.,]\d+)?\s*(?:k?cal(?:ories?)?|kilocalories?)\b/gi,
    /\b(?:calories?|kcal)\s*[:=]?\s*\d+(?:[.,]\d+)?\b/gi,
    /\b\d+(?:[.,]\d+)?\s*g\s*(?:de\s*)?(?:prot[eé]ines?|glucides?|lipides?|graisses?|sucres?)\b/gi,
    /\b(?:je\s+p[eè]se|mon\s+poids|pes[eé]e|poids\s+actuel|objectif\s+poids)[^.,;!?]{0,28}\d+(?:[.,]\d+)?\s*(?:kg|kilos?)\b/gi,
    /\b(?:poids|pes[eé]e)\s*[:=]?\s*\d+(?:[.,]\d+)?\s*(?:kg|kilos?)\b/gi,
    /\b(?:[3-9]\d|1[0-9]{2}|2\d{2})(?:[.,]\d+)?\s*(?:kg|kilos?)\b/gi,
    /\b(?:imc|bmi)\s*[:=]?\s*\d+(?:[.,]\d+)?\b/gi,
    /\b(?:anorexie|boulimie|09\s*69\s*32\s*59\s*00|ffab\.fr)\b/gi,
  ];
  for (const rx of rules) {
    if (rx.test(text)) {
      redacted = true;
      text = text.replace(rx, "[donnée privée masquée]");
    }
  }
  text = text.replace(/(?:\[donnée privée masquée\]\s*){2,}/g, "[donnée privée masquée] ").trim();
  return { text: text.slice(0, maxLen), redacted };
}

export function cleanChatText(value, maxLen = 400) {
  const { text, redacted } = sanitizeForGroupChat(value, maxLen);
  if (!text || text.length < 1 || hasBadWord(text)) return null;
  return { text, redacted };
}

export function cleanPseudo(value) {
  const p = String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  const len = typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter("fr", { granularity: "grapheme" }).segment(p)].length : [...p].length;
  if (len < 2 || len > 20 || p.length > 80 || !/^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}\uFE0F\u200D ._'-]+$/u.test(p) || hasBadWord(p)) return null;
  return p;
}
export function cleanGroupName(value) {
  const n = String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (n.length < 2 || n.length > 30 || !/^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}\uFE0F\u200D ._'!&/%+-]+$/u.test(n) || hasBadWord(n)) return null;
  return n;
}
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map(b => CODE_CHARS[b % CODE_CHARS.length]).join("");
}
export function cleanCode(value) {
  const c = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === 6 && [...c].every(ch => CODE_CHARS.includes(ch)) ? c : null;
}
export function cleanHabits(body) {
  const out = {};
  for (const [k, cap] of Object.entries(CAPS)) {
    const n = Number(body?.[k]);
    out[k] = Number.isFinite(n) && n > 0 ? Math.min(cap, Math.floor(n)) : 0;
  }
  return out;
}
export function dayPoints(h) {
  return Math.min(3, h.meals) + (h.water >= 6 ? 1 : 0) + (h.veg >= 3 ? 1 : 0) + (h.steps >= 6000 ? 1 : 0) + ((h.saved || 0) >= 1 ? 1 : 0);
}
export const dayValid = h => h.meals >= 2;

export function addDays(day, n) {
  const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function weekOf(day) {
  const d = new Date(day + "T12:00:00Z");
  const start = addDays(day, -((d.getUTCDay() + 6) % 7));
  return { start, end: addDays(start, 6) };
}
export function today() { return parisDay(); }

/** Algorithme glouton de partage des dépenses (inspiré de spliit-app/spliit, licence MIT).
 *  Sépare Alimentaire (budget repas) vs Hors-alimentaire (lessive, ménage) tout en incluant le total dans les virements. */
export function computeSpliitDebts(expenses = []) {
  const balances = new Map();
  let foodTotal = 0, nonFoodTotal = 0;
  for (const exp of expenses) {
    if (!exp || typeof exp.payer !== "string") continue;
    const total = Number(exp.total) || 0;
    const food = Number(exp.foodTotal ?? (exp.food === false ? 0 : total)) || 0;
    const nonFood = Math.max(0, +(total - food).toFixed(2));
    if (total <= 0) continue;
    foodTotal = +(foodTotal + food).toFixed(2);
    nonFoodTotal = +(nonFoodTotal + nonFood).toFixed(2);
    const shares = Array.isArray(exp.splitBetween) && exp.splitBetween.length ? exp.splitBetween : [exp.payer];
    const perPerson = total / shares.length;
    balances.set(exp.payer, (balances.get(exp.payer) || 0) + total);
    for (const pid of shares) {
      balances.set(pid, (balances.get(pid) || 0) - perPerson);
    }
  }
  const debtors = [], creditors = [];
  for (const [pid, bal] of balances.entries()) {
    const r = Math.round(bal * 100) / 100;
    if (r < -0.01) debtors.push({ pid, amt: -r });
    else if (r > 0.01) creditors.push({ pid, amt: r });
  }
  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);
  const transfers = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    const rounded = Math.round(pay * 100) / 100;
    if (rounded >= 0.01) transfers.push({ from: debtors[i].pid, to: creditors[j].pid, amount: rounded });
    debtors[i].amt = +(debtors[i].amt - pay).toFixed(4);
    creditors[j].amt = +(creditors[j].amt - pay).toFixed(4);
    if (debtors[i].amt < 0.01) i++;
    if (creditors[j].amt < 0.01) j++;
  }
  return {
    foodTotal,
    nonFoodTotal,
    grandTotal: +(foodTotal + nonFoodTotal).toFixed(2),
    balances: Object.fromEntries([...balances.entries()].map(([k, v]) => [k, Math.round(v * 100) / 100])),
    transfers,
  };
}

export const dayKey = (gid, day, pid, h) => `grp/${gid}/d/${day}/${pid}/${h.meals}-${h.water}-${h.veg}-${h.steps}-${h.saved || 0}`;
export function parseDayKey(key) {
  const m = key.match(/^grp\/([0-9a-f]+)\/d\/(\d{4}-\d{2}-\d{2})\/([0-9a-f]{12})\/(\d+)-(\d+)-(\d+)-(\d+)(?:-(\d+))?$/);
  if (!m) return null;
  const h = { meals: +m[4], water: +m[5], veg: +m[6], steps: +m[7], saved: m[8] ? +m[8] : 0 };
  return { gid: m[1], day: m[2], pid: m[3], h };
}
export const reactKey = (gid, day, to, from, kind) => `grp/${gid}/r/${day}/${to}/${from}/${kind}`;
export function parseReactKey(key) {
  const m = key.match(/^grp\/([0-9a-f]+)\/r\/(\d{4}-\d{2}-\d{2})\/([0-9a-f]{12})\/([0-9a-f]{12})\/([a-z]+)$/);
  return m ? { gid: m[1], day: m[2], to: m[3], from: m[4], kind: m[5] } : null;
}

export async function listKeys(store, prefix) {
  const { blobs } = await store.list({ prefix });
  return blobs.map(b => b.key);
}
export async function deletePrefix(store, prefix) {
  const keys = await listKeys(store, prefix);
  await Promise.all(keys.map(k => store.delete(k)));
  return keys.length;
}

export async function updateJSON(store, key, fn, tries = 5) {
  for (let i = 0; i < tries; i++) {
    const cur = await store.getWithMetadata(key, { type: "json" });
    if (!cur) {
      const created = fn(null);
      if (created === undefined) return null;
      const r = await store.setJSON(key, created, { onlyIfNew: true });
      if (r?.modified !== false) return created;
      continue;
    }
    const next = fn(structuredClone(cur.data));
    if (next === undefined) return cur.data;
    const res = await store.setJSON(key, next, { onlyIfMatch: cur.etag });
    if (res?.modified) return next;
  }
  throw new Error("conflit d'écriture");
}

export function streakOf(validDays, day, pausedDays = new Set()) {
  let n = 0, d = validDays.has(day) ? day : addDays(day, -1), guard = 0;
  while (guard++ < KEEP_DAYS * 2) {
    if (validDays.has(d)) n++;
    else if (!pausedDays.has(d)) break;
    d = addDays(d, -1);
  }
  return n;
}

export function pausedDaysOf(member, day) {
  const out = new Set(), from = addDays(day, -KEEP_DAYS);
  const spans = [...(Array.isArray(member?.pauses) ? member.pauses : [])];
  if (member?.paused && member.pausedFrom) spans.push({ from: member.pausedFrom, to: day });
  for (const sp of spans) {
    if (!sp || typeof sp.from !== "string" || typeof sp.to !== "string") continue;
    let d = sp.from < from ? from : sp.from, guard = 0;
    while (d <= sp.to && guard++ < KEEP_DAYS + 2) { out.add(d); d = addDays(d, 1); }
  }
  return out;
}
