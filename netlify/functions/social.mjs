// /api/social — Entre proches v2 : groupes privés, vrai chat 5 cartes, stock/courses LWW,
// partage de dépenses Spliit, pactes personnels asymétriques & Banquet Coopératif (≥80%).
import { addUse, caller, countUses, fail, getEnv, json, limits, sameOrigin, usageStore } from "../lib/ravia.mjs";
import { askUpstream } from "./ai.mjs";
import {
  CARD_TYPES, CHALLENGES, CHAT_KEEP_DAYS, CHAT_MAX_MESSAGES, MAX_CREATES_PER_DAY, MAX_GROUPS,
  MAX_MEMBERS, MAX_SHARED_OPS, REACTIONS, addDays, cleanChatText, cleanCode, cleanGroupName,
  cleanHabits, cleanPseudo, computeSpliitDebts, dayKey, dayPoints, dayValid, deletePrefix,
  identity, listKeys, newCode, parseDayKey, parseReactKey, pausedDaysOf, reactKey,
  sanitizeForGroupChat, socialStore, streakOf, today, updateJSON, weekOf,
} from "../lib/social.mjs";

const MAX_BODY = 16_000;
const isGid = v => typeof v === "string" && /^[0-9a-f]{16}$/.test(v);
const isPid = v => typeof v === "string" && /^[0-9a-f]{12}$/.test(v);

async function profileOf(store, me) {
  return store.get(`prof/${me.key}`, { type: "json" });
}
async function memberOf(store, gid, pid) {
  return store.get(`grp/${gid}/m/${pid}`, { type: "json" });
}
async function groupSummary(store, gid, myPid = null) {
  const [info, memberKeys, chatDoc] = await Promise.all([
    store.get(`grp/${gid}/info`, { type: "json" }),
    listKeys(store, `grp/${gid}/m/`),
    store.get(`grp/${gid}/chat`, { type: "json" }),
  ]);
  if (!info) return null;
  if (myPid && !memberKeys.includes(`grp/${gid}/m/${myPid}`)) return null;
  const msgs = Array.isArray(chatDoc?.messages) ? chatDoc.messages : [];
  const last = msgs.length ? msgs[msgs.length - 1] : null;
  return {
    gid,
    name: info.name,
    memberCount: memberKeys.length,
    leaderPid: info.owner || null,
    lastMsg: last ? {
      pseudo: last.pseudo || "Ravia",
      text: String(last.text || "").slice(0, 90),
      at: last.at || 0,
      isAi: !!last.isAi || last.pid === "ravia_ai",
    } : null,
  };
}

function sanitizeOp(op) {
  if (!op || typeof op !== "object" || Array.isArray(op)) return null;
  const id = typeof op.id === "string" && /^[a-z0-9_-]{2,48}$/i.test(op.id) ? op.id : null;
  const ts = Number(op.ts);
  const kind = op.kind === "del" ? "del" : "put";
  const scope = ["pantry", "shop", "expense"].includes(op.scope) ? op.scope : "shop";
  if (!id || !Number.isFinite(ts) || ts <= 0) return null;
  if (kind === "del") return { id, kind, scope, ts };
  const raw = op.val && typeof op.val === "object" && !Array.isArray(op.val) ? op.val : {};
  if (scope === "expense") {
    const label = sanitizeForGroupChat(String(raw.label || "Courses").slice(0, 60)).text;
    const total = Math.max(0, Math.min(5000, Math.round((Number(raw.total) || 0) * 100) / 100));
    const foodTotal = Math.max(0, Math.min(total, Math.round((Number(raw.foodTotal ?? total) || 0) * 100) / 100));
    const splitBetween = Array.isArray(raw.splitBetween) ? raw.splitBetween.filter(isPid).slice(0, MAX_MEMBERS) : [];
    const payer = isPid(raw.payer) ? raw.payer : null;
    if (!label || total <= 0 || !payer) return null;
    return {
      id, kind, scope, ts,
      val: { id, scope, label, total, foodTotal, nonFoodTotal: +(total - foodTotal).toFixed(2), payer, splitBetween, date: String(raw.date || today()).slice(0, 10) },
    };
  }
  const name = sanitizeForGroupChat(String(raw.name || "").slice(0, 80)).text;
  if (!name) return null;
  const qty = typeof raw.qty === "string" ? raw.qty.trim().slice(0, 32) : "";
  const zone = ["frigo", "congel", "placard"].includes(raw.zone) ? raw.zone : "placard";
  const state = ["normal", "opened", "frozen", "low"].includes(raw.state) ? raw.state : "normal";
  const fromPoll = typeof raw.fromPoll === "string" && /^m_[a-z0-9_]{4,24}$/i.test(raw.fromPoll) ? raw.fromPoll : undefined;
  const done = !!raw.done;
  const checkNote = !done && typeof raw.checkNote === "string" ? sanitizeForGroupChat(raw.checkNote.slice(0, 80), 80).text : "";
  const needsCheck = !done && (raw.needsCheck === true || !!checkNote);
  return {
    id, kind, scope, ts,
    val: {
      id, scope, name, qty, done, zone, state, food: raw.food !== false,
      by: isPid(raw.by) ? raw.by : undefined,
      ...(fromPoll ? { fromPoll } : {}),
      ...(needsCheck ? { needsCheck: true } : {}),
      ...(checkNote ? { checkNote } : {}),
    },
  };
}


const normItemKey = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function parseQtyBaseServer(raw) {
  const s = String(raw || "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const toBase = (val, unitRaw) => {
    const n = Number(String(val).replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) return null;
    const u = String(unitRaw || "").toLowerCase();
    if (/^(?:kg|kilos?|kilogrammes?)$/.test(u)) return { amount: Math.round(n * 1000 * 1000) / 1000, baseUnit: "g" };
    if (/^(?:g|gr|grammes?)$/.test(u)) return { amount: Math.round(n * 1000) / 1000, baseUnit: "g" };
    if (/^(?:l|litres?)$/.test(u)) return { amount: Math.round(n * 1000 * 1000) / 1000, baseUnit: "ml" };
    if (/^(?:dl|d[eé]cilitres?)$/.test(u)) return { amount: Math.round(n * 100 * 1000) / 1000, baseUnit: "ml" };
    if (/^(?:cl|centilitres?)$/.test(u)) return { amount: Math.round(n * 10 * 1000) / 1000, baseUnit: "ml" };
    if (/^(?:ml|millilitres?)$/.test(u)) return { amount: Math.round(n * 1000) / 1000, baseUnit: "ml" };
    if (/^(?:pi[eè]ces?|unit[eé]s?|tranches?)$/.test(u)) return { amount: Math.round(n * 1000) / 1000, baseUnit: "piece" };
    return null;
  };
  const unitPat = "(kilogrammes?|kilos?|kg|grammes?|gr|g|millilitres?|ml|centilitres?|cl|d[eé]cilitres?|dl|litres?|l|pi[eè]ces?|unit[eé]s?|tranches?)";
  let m = s.match(new RegExp(`(?:^|\\s)(\\d{1,4})\\s*[x×*]\\s*(\\d+(?:[.,]\\d+)?)\\s*${unitPat}(?=\\s|$)`, "i"));
  if (m) {
    const b = toBase(m[2], m[3]);
    if (b) return { amount: Math.round(Number(m[1]) * b.amount * 1000) / 1000, baseUnit: b.baseUnit, rawMatch: m[0].trim() };
  }
  m = s.match(new RegExp(`(?:^|\\s)(\\d+(?:[.,]\\d+)?)\\s*${unitPat}(?=\\s|$)`, "i"));
  if (m) {
    const b = toBase(m[1], m[2]);
    if (b) return { ...b, rawMatch: m[0].trim() };
  }
  return null;
}

function formatQtyBaseServer(amount, baseUnit) {
  if (!Number.isFinite(amount) || amount <= 0) return "";
  const fmt = n => String(Math.round(n * 100) / 100).replace(".", ",");
  if (baseUnit === "g") return amount >= 1000 ? `${fmt(Math.round(amount) / 1000)} kg` : `${fmt(Math.round(amount * 10) / 10)} g`;
  if (baseUnit === "ml") return amount >= 1000 ? `${fmt(Math.round(amount) / 1000)} L` : `${fmt(Math.round(amount * 10) / 10)} ml`;
  const r = Math.round(amount * 10) / 10;
  return `${fmt(r)} ${r > 1 ? "pièces" : "pièce"}`;
}

function stripInlineQtyServer(name) {
  const unitPat = "(?:kilogrammes?|kilos?|kg|grammes?|gr|g|millilitres?|ml|centilitres?|cl|d[eé]cilitres?|dl|litres?|l|pi[eè]ces?|unit[eé]s?|tranches?|bo[iî]tes?|paquets?|sachets?|pots?|bocaux|bocal|bouteilles?|briques?|barquettes?|packs?|conserves?)";
  let s = String(name || "").replace(/[\u00a0\u202f]/g, " ").trim();
  s = s.replace(new RegExp(`^\\d{1,4}\\s*[x×*]\\s*\\d+(?:[.,]\\d+)?\\s*${unitPat}\\s+(?:de\\s+la\\s+|de\\s+l['’]\\s*|du\\s+|des\\s+|de\\s+|d['’]\\s*)?`, "i"), "");
  s = s.replace(new RegExp(`^\\d+(?:[.,]\\d+)?\\s*${unitPat}\\s+(?:de\\s+la\\s+|de\\s+l['’]\\s*|du\\s+|des\\s+|de\\s+|d['’]\\s*)?`, "i"), "");
  s = s.replace(new RegExp(`\\s+\\d{1,4}\\s*[x×*]\\s*\\d+(?:[.,]\\d+)?\\s*${unitPat}$`, "i"), "");
  s = s.replace(new RegExp(`\\s+\\d+(?:[.,]\\d+)?\\s*${unitPat}$`, "i"), "");
  return s.trim() || String(name || "").trim();
}

/** Applique de manière idempotente les articles d'un sondage dîner dans grp/${gid}/shared
 *  (création, complément de quantité, saisie de contenance connue, ou annotation explicite « à vérifier » — jamais ignoré silencieusement). */
async function applyPollConfirmToShared(store, gid, mid, byPid, reqItems = []) {
  let pollAppliedNames = [];
  let pollToVerifyNames = [];
  const idPrefix = "poll_" + mid.replace(/[^a-z0-9_]/gi, "").slice(0, 24) + "_";
  const sharedDoc = await updateJSON(store, `grp/${gid}/shared`, doc => {
    const base = doc && Array.isArray(doc.items) ? doc : { items: [], tombstones: {}, rev: 0 };
    const items = base.items.map(x => (x ? {
      ...x,
      ...(x.pollAugments ? { pollAugments: { ...x.pollAugments } } : {}),
      ...(x.pollChecks ? { pollChecks: { ...x.pollChecks } } : {}),
    } : x));
    const appliedNames = [];
    const appliedKeys = new Set();
    const toVerifyNames = [];
    const toVerifyKeys = new Set();

    const recordApplied = (name, key) => {
      if (!key || appliedKeys.has(key)) return;
      appliedKeys.add(key);
      appliedNames.push(name);
    };
    const recordToVerify = (name, key, detail) => {
      if (!key || toVerifyKeys.has(key) || appliedKeys.has(key)) return;
      toVerifyKeys.add(key);
      toVerifyNames.push(detail ? `${name} (${detail})` : name);
    };

    // 1. Retrouver ce qui a déjà été créé, complété ou marqué « à vérifier » par CE sondage (reprise sur coupure idempotente)
    for (const x of items) {
      if (!x || x.scope !== "shop" || x.done) continue;
      const k = normItemKey(stripInlineQtyServer(x.name));
      if (x.fromPoll === mid) recordApplied(x.name, k);
      else if (x.pollAugments && Object.prototype.hasOwnProperty.call(x.pollAugments, mid)) recordApplied(x.name, k);
      else if (x.pollChecks && Object.prototype.hasOwnProperty.call(x.pollChecks, mid)) recordToVerify(x.name, k, x.pollChecks[mid]);
    }

    let changed = false;
    const nowTs = Date.now();
    reqItems.forEach((it, idx) => {
      const k = it.key || normItemKey(stripInlineQtyServer(it.name));
      if (!k || appliedKeys.has(k) || toVerifyKeys.has(k)) return;

      const addMeasure = parseQtyBaseServer(it.qty);
      const needMeasure = parseQtyBaseServer(it.needQty || it.qty);
      const capMeasure = parseQtyBaseServer(it.resolvedCapacity);

      // Chercher un article actif correspondant dans les courses (priorité targetShopId, puis clé normalisée)
      let existing = it.targetShopId
        ? items.find(x => x && x.id === it.targetShopId && x.scope === "shop" && !x.done)
        : null;
      if (!existing) {
        existing = items.find(x => x && x.scope === "shop" && !x.done && normItemKey(stripInlineQtyServer(x.name)) === k);
      }

      if (existing) {
        if (existing.fromPoll === mid || (existing.pollAugments && Object.prototype.hasOwnProperty.call(existing.pollAugments, mid))) {
          recordApplied(existing.name, k);
          return;
        }
        if (existing.pollChecks && Object.prototype.hasOwnProperty.call(existing.pollChecks, mid)) {
          recordToVerify(existing.name, k, existing.pollChecks[mid]);
          return;
        }

        // Cas A : l'utilisateur a précisé la contenance connue de la ligne existante (ex. « 1 boîte » = 400 g ou 200 g)
        if (capMeasure) {
          const finalAmt = (needMeasure && capMeasure.baseUnit === needMeasure.baseUnit)
            ? Math.max(capMeasure.amount, needMeasure.amount)
            : capMeasure.amount;
          existing.name = stripInlineQtyServer(existing.name);
          existing.qty = formatQtyBaseServer(finalAmt, capMeasure.baseUnit);
          delete existing.needsCheck;
          delete existing.checkNote;
          existing.pollAugments = { ...(existing.pollAugments || {}), [mid]: existing.qty };
          existing.ts = nowTs + idx;
          recordApplied(existing.name, k);
          changed = true;
          return;
        }

        const exFromQty = parseQtyBaseServer(existing.qty);
        const exFromName = !exFromQty ? parseQtyBaseServer(existing.name) : null;
        const exMeasure = exFromQty || exFromName;

        // Cas B : unités compatibles mesurables (ex. 10 g + 390 g → 400 g)
        if (addMeasure && exMeasure && exMeasure.baseUnit === addMeasure.baseUnit) {
          const nextAmount = Math.round((exMeasure.amount + addMeasure.amount) * 1000) / 1000;
          if (exFromName) existing.name = stripInlineQtyServer(existing.name);
          existing.qty = formatQtyBaseServer(nextAmount, exMeasure.baseUnit);
          delete existing.needsCheck;
          delete existing.checkNote;
          existing.pollAugments = { ...(existing.pollAugments || {}), [mid]: it.qty };
          existing.ts = nowTs + idx;
          recordApplied(existing.name, k);
          changed = true;
          return;
        }

        // Cas C : ligne existante sans aucune quantité renseignée
        if (it.qty && !String(existing.qty || "").trim() && !exFromName && stripInlineQtyServer(existing.name) === existing.name) {
          existing.qty = it.qty;
          delete existing.needsCheck;
          delete existing.checkNote;
          existing.pollAugments = { ...(existing.pollAugments || {}), [mid]: it.qty };
          existing.ts = nowTs + idx;
          recordApplied(existing.name, k);
          changed = true;
          return;
        }

        // Cas D : contenant sans contenance connue (« 1 boîte », « 2 pots »…) ou unité incompatible
        // Ne JAMAIS ignorer silencieusement : marquer explicitement la ligne « à vérifier » avec le besoin requis
        const reqLabel = it.needQty || it.qty || "";
        const note = reqLabel ? `à vérifier · ${reqLabel} requis` : "à vérifier pour le dîner";
        existing.needsCheck = true;
        existing.checkNote = note;
        existing.pollChecks = { ...(existing.pollChecks || {}), [mid]: note };
        existing.ts = nowTs + idx;
        recordToVerify(existing.name, k, note);
        changed = true;
        return;
      }

      const itemId = `${idPrefix}${idx}`;
      const existingIdx = items.findIndex(x => x && x.id === itemId);
      const entry = {
        id: itemId,
        scope: "shop",
        name: it.name,
        qty: it.qty || "",
        done: false,
        zone: "placard",
        state: "normal",
        food: it.food !== false,
        by: byPid,
        fromPoll: mid,
        ts: nowTs + idx,
      };
      if (existingIdx >= 0) items[existingIdx] = entry;
      else items.push(entry);
      recordApplied(it.name, k);
      changed = true;
    });

    pollAppliedNames = appliedNames;
    pollToVerifyNames = toVerifyNames;
    if (!changed) return undefined;
    return {
      items: items.sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 300),
      tombstones: base.tombstones || {},
      rev: (base.rev || 0) + 1,
    };
  });
  return { sharedDoc, appliedNames: pollAppliedNames, toVerifyNames: pollToVerifyNames };
}

/** Finalise dans grp/${gid}/chat une confirmation de sondage en attente (idempotent). */
async function finalizePollConfirmInChat(store, gid, mid, confirming, appliedNames = [], toVerifyNames = []) {
  let alreadyConfirmed = false;
  let finalConfirmed = null;
  const cutoff = addDays(today(), -CHAT_KEEP_DAYS);
  const nextChat = await updateJSON(store, `grp/${gid}/chat`, doc => {
    if (!Array.isArray(doc?.messages)) return undefined;
    const m = doc.messages.find(x => x && x.id === mid && x.cardType === "poll" && Array.isArray(x.meta?.options));
    if (!m) return undefined;
    if (m.meta.confirmed) {
      alreadyConfirmed = true;
      finalConfirmed = m.meta.confirmed;
      return undefined;
    }
    const optIdx = Number.isInteger(confirming?.optionIndex) ? confirming.optionIndex : 0;
    const chosenLabel = confirming?.optionText || m.meta.options[optIdx] || m.meta.options[0] || "";
    const byName = confirming?.by || "Un proche";
    const addedCount = appliedNames.length;
    const toVerifyCount = toVerifyNames.length;
    finalConfirmed = {
      optionIndex: optIdx,
      optionText: chosenLabel,
      by: byName,
      addedCount,
      addedNames: appliedNames,
      toVerifyCount,
      toVerifyNames,
      at: Date.now(),
    };
    const nextMeta = { ...m.meta, confirmed: finalConfirmed };
    delete nextMeta.confirming;
    m.meta = nextMeta;

    const parts = [];
    if (addedCount > 0) {
      parts.push(`${addedCount} ingrédient${addedCount > 1 ? "s ajoutés ou complétés" : " ajouté ou complété"} aux courses du foyer (${appliedNames.join(", ")})`);
    }
    if (toVerifyCount > 0) {
      parts.push(`${toVerifyCount} ligne${toVerifyCount > 1 ? "s à vérifier" : " à vérifier"} (${toVerifyNames.join(", ")})`);
    }
    const sysText = parts.length
      ? `✅ Dîner confirmé par ${byName} : « ${chosenLabel} » · ${parts.join(" · ")}.`
      : `✅ Dîner confirmé par ${byName} : « ${chosenLabel} » · aucun ingrédient manquant à ajouter.`;

    const sysMsg = {
      id: `m_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`,
      cardType: "text",
      pid: "ravia_sys",
      pseudo: "Ravia",
      isSystem: true,
      text: sysText,
      reactions: {},
      at: Date.now(),
      day: today(),
    };
    const prev = doc.messages.filter(x => x && x.day >= cutoff);
    prev.push(sysMsg);
    return { messages: prev.slice(-CHAT_MAX_MESSAGES) };
  });
  return { nextChat, alreadyConfirmed, finalConfirmed };
}

/** Reprise automatique (read-repair) : achève toute confirmation interrompue avant de servir state / chat_list / shared_get. */
async function reconcilePendingPollConfirms(store, gid, chatDocOpt = null, sharedDocOpt = null) {
  let chatDoc = chatDocOpt !== null ? chatDocOpt : await store.get(`grp/${gid}/chat`, { type: "json" });
  let sharedDoc = sharedDocOpt !== null ? sharedDocOpt : await store.get(`grp/${gid}/shared`, { type: "json" });
  const msgs = Array.isArray(chatDoc?.messages) ? chatDoc.messages : [];
  const sharedItems = Array.isArray(sharedDoc?.items) ? sharedDoc.items : [];

  const pendingPolls = msgs.filter(m => m && m.cardType === "poll" && m.meta?.confirming && !m.meta?.confirmed);
  const orphanPolls = msgs.filter(m =>
    m && m.cardType === "poll" && !m.meta?.confirmed && !m.meta?.confirming &&
    sharedItems.some(x => x && x.scope === "shop" && (
      x.fromPoll === m.id
      || (x.pollAugments && Object.prototype.hasOwnProperty.call(x.pollAugments, m.id))
      || (x.pollChecks && Object.prototype.hasOwnProperty.call(x.pollChecks, m.id))
    ))
  );

  for (const poll of [...pendingPolls, ...orphanPolls]) {
    try {
      let confirming = poll.meta?.confirming;
      if (!confirming) {
        const votes = poll.meta?.votes || {};
        const opts = Array.isArray(poll.meta?.options) ? poll.meta.options : [];
        const counts = opts.map((_, i) => Object.values(votes).filter(v => v === i).length);
        const topIdx = counts.reduce((best, c, i) => (c > counts[best] ? i : best), 0);
        confirming = {
          optionIndex: topIdx,
          optionText: opts[topIdx] || "",
          by: "Le foyer",
          byPid: undefined,
          items: [],
          at: Date.now(),
        };
      }
      const applied = await applyPollConfirmToShared(store, gid, poll.id, confirming.byPid, Array.isArray(confirming.items) ? confirming.items : []);
      if (applied.sharedDoc) sharedDoc = applied.sharedDoc;
      const fin = await finalizePollConfirmInChat(store, gid, poll.id, confirming, applied.appliedNames, applied.toVerifyNames);
      if (fin.nextChat) chatDoc = fin.nextChat;
    } catch {
      // Si le stockage reste momentanément indisponible, on garde `confirming` visible ("Confirmation en attente")
    }
  }
  return { chatDoc, sharedDoc };
}

async function groupState(store, gid, me) {
  const info = await store.get(`grp/${gid}/info`, { type: "json" });
  if (!info) return null;
  const day = today(), week = weekOf(day), from = addDays(day, -45);
  const memberKeys = await listKeys(store, `grp/${gid}/m/`);
  const members = (await Promise.all(memberKeys.map(k => store.get(k, { type: "json" })))).filter(Boolean);
  const dayRows = (await listKeys(store, `grp/${gid}/d/`)).map(parseDayKey).filter(r => r && r.day >= from);
  const reacts = (await listKeys(store, `grp/${gid}/r/${day}/`)).map(parseReactKey).filter(Boolean);
  const [pactKeys, rawSharedDoc, rawChatDoc] = await Promise.all([
    listKeys(store, `grp/${gid}/c/`),
    store.get(`grp/${gid}/shared`, { type: "json" }),
    store.get(`grp/${gid}/chat`, { type: "json" }),
  ]);
  const { chatDoc, sharedDoc } = await reconcilePendingPollConfirms(store, gid, rawChatDoc, rawSharedDoc);
  const pactRows = (await Promise.all(pactKeys.map(async k => {
    const d = await store.get(k, { type: "json" });
    const pid = k.split("/").pop();
    return d && pid ? { pid, ...d } : null;
  }))).filter(Boolean);

  const ch = info.challenge?.week === week.start ? info.challenge : { type: "regularite", week: week.start };
  const def = CHALLENGES[ch.type] || CHALLENGES.regularite;
  const ghostFrom = addDays(day, -21), seen = new Set(dayRows.filter(r => r.day >= ghostFrom).map(r => r.pid));
  const ghost = m => !seen.has(m.pid) && Number(m.joined || 0) < Date.now() - 21 * 864e5;
  const active = members.filter(m => !m.paused && !ghost(m));
  let progress = 0;
  for (const r of dayRows) {
    if (r.day < week.start || r.day > week.end || !active.some(m => m.pid === r.pid)) continue;
    progress += ch.type === "eau" ? r.h.water : ch.type === "legumes" ? r.h.veg : ch.type === "pas" ? r.h.steps : (dayValid(r.h) ? 1 : 0);
  }
  const target = Math.max(1, active.length) * def.perMemberWeek;

  // Pactes personnels asymétriques & Banquet Coopératif (≥80 % de moyenne d'équipe)
  const pacts = members.map(m => {
    const p = pactRows.find(x => x.pid === m.pid);
    if (!p) return null;
    return { pid: m.pid, pseudo: m.pseudo, me: m.pid === me.pid, title: p.title, pct: p.pct, updated: p.updated };
  }).filter(Boolean);
  const activePacts = pacts.filter(p => !members.find(m => m.pid === p.pid)?.paused);
  const avgPct = activePacts.length ? Math.round(activePacts.reduce((s, p) => s + p.pct, 0) / activePacts.length) : 0;

  const sharedItems = Array.isArray(sharedDoc?.items) ? sharedDoc.items : [];
  const expenses = sharedItems.filter(x => x.scope === "expense");
  const expensesSummary = computeSpliitDebts(expenses);
  const messages = Array.isArray(chatDoc?.messages) ? chatDoc.messages.slice(-50) : [];

  const sortedMembers = [...members].sort((a, b) => (a.joined || 0) - (b.joined || 0));
  const leaderPid = (info.owner && sortedMembers.some(m => m.pid === info.owner))
    ? info.owner
    : (sortedMembers[0]?.pid || null);

  return {
    gid, name: info.name, code: info.code, today: day,
    leaderPid,
    amLeader: !!leaderPid && leaderPid === me.pid,
    challenge: { type: ch.type, label: def.label, unit: def.unit, target, progress: Math.min(progress, target), done: progress >= target, week },
    pacts,
    banquet: { avgPct, targetPct: 80, unlocked: activePacts.length > 0 && avgPct >= 80, count: activePacts.length },
    shared: { rev: sharedDoc?.rev || 0, items: sharedItems, expensesSummary },
    chat: { count: Array.isArray(chatDoc?.messages) ? chatDoc.messages.length : 0, messages },
    members: sortedMembers.map(m => {
      const mine = dayRows.filter(r => r.pid === m.pid);
      const valid = new Set(mine.filter(r => dayValid(r.h)).map(r => r.day));
      const t = mine.find(r => r.day === day);
      const weekMine = mine.filter(r => r.day >= week.start && r.day <= week.end);
      const weekStats = weekMine.reduce((acc, r) => ({
        validDays: acc.validDays + (dayValid(r.h) ? 1 : 0),
        meals: acc.meals + (r.h.meals || 0),
        water: acc.water + (r.h.water || 0),
        veg: acc.veg + (r.h.veg || 0),
        saved: acc.saved + (r.h.saved || 0),
        steps: acc.steps + (r.h.steps || 0),
      }), { validDays: 0, meals: 0, water: 0, veg: 0, saved: 0, steps: 0 });
      const pactRow = pactRows.find(x => x.pid === m.pid);
      const got = {};
      for (const r of reacts) if (r.to === m.pid) got[r.kind] = (got[r.kind] || 0) + 1;
      return {
        pid: m.pid, pseudo: m.pseudo, me: m.pid === me.pid,
        isLeader: m.pid === leaderPid,
        paused: !!m.paused,
        todayValid: !m.paused && !!t && dayValid(t.h),
        todayPoints: t && !m.paused ? dayPoints(t.h) : 0,
        todayHabits: !m.paused && t ? { meals: t.h.meals, water: t.h.water, veg: t.h.veg, steps: t.h.steps, saved: t.h.saved || 0 } : { meals: 0, water: 0, veg: 0, steps: 0, saved: 0 },
        weekStats,
        pact: pactRow ? { title: pactRow.title, pct: pactRow.pct } : null,
        streak: streakOf(valid, day, pausedDaysOf(m, day)), inactive: ghost(m), reactions: got,
      };
    }),
    myReactions: Object.fromEntries(reacts.filter(r => r.from === me.pid).map(r => [r.to, r.kind])),
    myMuted: !!members.find(m => m.pid === me.pid)?.muted,
  };
}

async function removeMemberFromGroup(store, gid, pid) {
  await Promise.all([
    store.delete(`grp/${gid}/m/${pid}`),
    store.delete(`grp/${gid}/c/${pid}`),
  ]);
  const keys = [...await listKeys(store, `grp/${gid}/d/`), ...await listKeys(store, `grp/${gid}/r/`)];
  await Promise.all(keys.filter(k => {
    const d = parseDayKey(k); if (d) return d.pid === pid;
    const r = parseReactKey(k); return r && (r.to === pid || r.from === pid);
  }).map(k => store.delete(k)));
  const left = await listKeys(store, `grp/${gid}/m/`);
  if (!left.length) {
    const info = await store.get(`grp/${gid}/info`, { type: "json" });
    if (info?.code) await store.delete(`code/${info.code}`);
    await deletePrefix(store, `grp/${gid}/`);
    return;
  }
  // Règle vie privée v66.1 : au départ, à l'exclusion ou à la suppression de profil,
  // les messages, votes et réactions du membre dans le chat du groupe sont supprimés.
  try {
    await updateJSON(store, `grp/${gid}/chat`, doc => {
      if (!Array.isArray(doc?.messages)) return undefined;
      const kept = doc.messages.filter(m => m && m.pid !== pid).map(m => {
        const nextM = { ...m };
        if (nextM.reactions && typeof nextM.reactions === "object" && Object.prototype.hasOwnProperty.call(nextM.reactions, pid)) {
          const r = { ...nextM.reactions };
          delete r[pid];
          nextM.reactions = r;
        }
        if (nextM.meta?.votes && typeof nextM.meta.votes === "object" && Object.prototype.hasOwnProperty.call(nextM.meta.votes, pid)) {
          const v = { ...nextM.meta.votes };
          delete v[pid];
          nextM.meta = { ...nextM.meta, votes: v };
        }
        return nextM;
      });
      return { messages: kept };
    });
  } catch { /* chat inexistant */ }
  const info = await store.get(`grp/${gid}/info`, { type: "json" });
  if (info && info.owner === pid) {
    const rem = (await Promise.all(left.map(k => store.get(k, { type: "json" })))).filter(Boolean).sort((a, b) => (a.joined || 0) - (b.joined || 0));
    if (rem[0]?.pid) {
      await updateJSON(store, `grp/${gid}/info`, cur => cur ? { ...cur, owner: rem[0].pid } : cur);
    }
  }
}
async function leaveGroup(store, gid, me) {
  return removeMemberFromGroup(store, gid, me.pid);
}

export default async (req, context) => {
  if (!sameOrigin(req)) return fail(403, "ravia_forbidden", "Appel refusé.");
  if (req.method !== "POST") return fail(405, "ravia_method", "Méthode non prise en charge.");
  const me = await identity(req);
  if (!me) return fail(401, "ravia_social_id", "Identifiant d'appareil manquant.");
  const text = await req.text();
  if (text.length > MAX_BODY) return fail(413, "ravia_too_big", "Demande trop grande.");
  let body;
  try { body = JSON.parse(text); } catch { return fail(400, "ravia_bad_json", "Demande illisible."); }
  const store = socialStore();
  const action = body?.action;

  if (action === "hello") {
    if (body.adult !== true) return fail(403, "ravia_social_adult", "Le mode en ligne est réservé aux adultes.");
    const pseudo = cleanPseudo(body.pseudo);
    if (!pseudo) return fail(400, "ravia_social_pseudo", "Choisis un pseudo de 2 à 20 caractères, sans mot grossier.");
    const old = await profileOf(store, me);
    const prof = { pid: me.pid, pseudo, adult: true, groups: old?.groups || [], created: old?.created || Date.now() };
    await store.setJSON(`prof/${me.key}`, prof);
    await Promise.all(prof.groups.map(async gid => {
      const m = await memberOf(store, gid, me.pid);
      if (m) await store.setJSON(`grp/${gid}/m/${me.pid}`, { ...m, pseudo });
    }));
    return json({ ok: true, pid: me.pid, pseudo });
  }

  const prof = await profileOf(store, me);
  if (!prof) return fail(403, "ravia_social_profile", "Crée d'abord ton pseudo.");

  if (action === "me") {
    const groups = (await Promise.all(prof.groups.map(g => groupSummary(store, g, me.pid)))).filter(Boolean);
    const validIds = groups.map(g => g.gid);
    if (validIds.length !== prof.groups.length) {
      await store.setJSON(`prof/${me.key}`, { ...prof, groups: validIds });
    }
    return json({ ok: true, pid: me.pid, pseudo: prof.pseudo, groups });
  }

  if (action === "create") {
    const name = cleanGroupName(body.name);
    if (!name) return fail(400, "ravia_social_name", "Nom de groupe de 2 à 30 caractères, sans mot grossier.");
    if (prof.groups.length >= MAX_GROUPS) return fail(409, "ravia_social_max_groups", `Tu es déjà dans ${MAX_GROUPS} groupes.`);
    const day = today();
    const made = await listKeys(store, `made/${me.key}/${day}/`);
    if (made.length >= MAX_CREATES_PER_DAY) return fail(429, "ravia_social_rate", "Trop de groupes créés aujourd'hui.");
    const gid = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, "0")).join("");
    let code = null;
    for (let i = 0; i < 8 && !code; i++) {
      const c = newCode();
      const r = await store.set(`code/${c}`, gid, { onlyIfNew: true });
      if (r?.modified !== false) code = c;
    }
    if (!code) return fail(503, "ravia_social_code", "Réessaie dans un instant.");
    const week = weekOf(day);
    await store.setJSON(`grp/${gid}/info`, { gid, name, code, created: Date.now(), owner: me.pid, challenge: { type: "regularite", week: week.start } });
    await store.setJSON(`grp/${gid}/m/${me.pid}`, { pid: me.pid, pseudo: prof.pseudo, joined: Date.now(), paused: false, muted: false });
    await store.setJSON(`prof/${me.key}`, { ...prof, groups: [...new Set([...prof.groups, gid])] });
    await store.set(`made/${me.key}/${day}/${gid}`, "1");
    return json({ ok: true, gid, code, name });
  }

  if (action === "join") {
    const code = cleanCode(body.code);
    const gid = code ? await store.get(`code/${code}`) : null;
    if (!gid) return fail(404, "ravia_social_code", "Code inconnu. Vérifie les 6 caractères.");
    if (prof.groups.includes(gid) && await memberOf(store, gid, me.pid)) return json({ ok: true, gid, already: true });
    if (prof.groups.length >= MAX_GROUPS) return fail(409, "ravia_social_max_groups", `Tu es déjà dans ${MAX_GROUPS} groupes.`);
    const members = await listKeys(store, `grp/${gid}/m/`);
    if (members.length >= MAX_MEMBERS) return fail(409, "ravia_social_full", `Ce groupe est complet (${MAX_MEMBERS} personnes).`);
    await store.setJSON(`grp/${gid}/m/${me.pid}`, { pid: me.pid, pseudo: prof.pseudo, joined: Date.now(), paused: false, muted: false });
    await store.setJSON(`prof/${me.key}`, { ...prof, groups: [...new Set([...prof.groups, gid])] });
    const info = await store.get(`grp/${gid}/info`, { type: "json" });
    return json({ ok: true, gid, name: info?.name || "" });
  }

  if (action === "day") {
    const day = today(), date = body.date || day;
    const okDates = [addDays(day, -2), addDays(day, -1), day, addDays(day, 1)];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || !okDates.includes(date)) return fail(400, "ravia_social_date", "Seuls aujourd'hui et hier peuvent être partagés.");
    const h = cleanHabits(body);
    await Promise.all(prof.groups.map(async gid => {
      const m = await memberOf(store, gid, me.pid);
      // CORRECTIF BLOQUANT v65 (bug Pause L174) : vérifier m.paused AVANT deletePrefix pour ne jamais effacer J-1 !
      if (!m || m.paused) return;
      await deletePrefix(store, `grp/${gid}/d/${date}/${me.pid}/`);
      await store.set(dayKey(gid, date, me.pid, h), "1");
    }));
    return json({ ok: true, date, habits: h, points: dayPoints(h), valid: dayValid(h) });
  }

  if (action === "deleteMe") {
    for (const gid of prof.groups) await leaveGroup(store, gid, me);
    await deletePrefix(store, `made/${me.key}/`);
    await store.delete(`prof/${me.key}`);
    return json({ ok: true, deleted: true });
  }

  const gid = body.gid;
  if (!isGid(gid) || !prof.groups.includes(gid)) return fail(404, "ravia_social_group", "Groupe introuvable.");
  const member = await memberOf(store, gid, me.pid);
  if (!member) return fail(404, "ravia_social_group", "Groupe introuvable.");

  if (action === "state") {
    const state = await groupState(store, gid, me);
    return state ? json({ ok: true, group: state }) : fail(404, "ravia_social_group", "Groupe introuvable.");
  }

  // Pacte personnel asymétrique : chaque proche définit SON propre objectif (0..100 % calculé en local).
  if (action === "myChallenge") {
    const title = cleanGroupName(body.title);
    const pct = Math.max(0, Math.min(100, Math.round(Number(body.pct) || 0)));
    if (!title) return fail(400, "ravia_challenge_title", "Choisis un titre de 2 à 30 caractères, sans mot grossier.");
    const safeTitle = sanitizeForGroupChat(title).text;
    await store.setJSON(`grp/${gid}/c/${me.pid}`, { title: safeTitle, pct, updated: Date.now() });
    return json({ ok: true, title: safeTitle, pct });
  }

  // Synchronisation sans perte hors-ligne (LWW-Element-Set via ETag) : Frigo, Courses & Dépenses Spliit partagés.
  if (action === "shared_get") {
    const { sharedDoc: doc } = await reconcilePendingPollConfirms(store, gid);
    const items = Array.isArray(doc?.items) ? doc.items : [];
    return json({ ok: true, rev: doc?.rev || 0, items, expensesSummary: computeSpliitDebts(items.filter(x => x.scope === "expense")) });
  }

  if (action === "shared_ops") {
    const rawOps = Array.isArray(body.ops) ? body.ops.slice(0, MAX_SHARED_OPS) : [];
    const ops = rawOps.map(sanitizeOp).filter(Boolean);
    const next = await updateJSON(store, `grp/${gid}/shared`, doc => {
      const base = doc && Array.isArray(doc.items) ? doc : { items: [], tombstones: {}, rev: 0 };
      const map = new Map(base.items.map(x => [x.id, x]));
      const tombs = { ...(base.tombstones || {}) };
      for (const op of ops) {
        const cur = map.get(op.id);
        const deadTs = Number(tombs[op.id] || 0);
        const latestTs = Math.max(Number(cur?.ts || 0), deadTs);
        if (op.ts < latestTs) continue;
        if (op.kind === "del") {
          map.delete(op.id);
          tombs[op.id] = op.ts;
        } else {
          delete tombs[op.id];
          map.set(op.id, { ...op.val, ts: op.ts });
        }
      }
      // Limite raisonnable par groupe (300 items actifs, 100 tombstones récents)
      const items = [...map.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 300);
      const keepTombs = Object.fromEntries(Object.entries(tombs).sort((a, b) => b[1] - a[1]).slice(0, 100));
      return { items, tombstones: keepTombs, rev: (base.rev || 0) + 1 };
    });
    const expensesSummary = computeSpliitDebts((next?.items || []).filter(x => x.scope === "expense"));
    return json({ ok: true, rev: next?.rev || 0, items: next?.items || [], expensesSummary });
  }

  // Vrai Chat de groupe (tampon circulaire 150 messages / 30 jours, 5 types de cartes, pare-feu Cloison de Verre).
  if (action === "chat_list") {
    const { chatDoc: doc } = await reconcilePendingPollConfirms(store, gid);
    return json({ ok: true, messages: Array.isArray(doc?.messages) ? doc.messages : [] });
  }

  if (action === "chat_post") {
    const cardType = CARD_TYPES.includes(body.cardType) ? body.cardType : "text";
    const cleaned = cleanChatText(body.text);
    if (!cleaned) return fail(400, "ravia_chat_text", "Message vide ou contenant un mot interdit.");
    const id = `m_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
    const replyTo = typeof body.replyTo === "string" && /^m_[a-z0-9_]{4,24}$/i.test(body.replyTo) ? body.replyTo : undefined;
    let meta = undefined;
    if (cardType === "poll" && Array.isArray(body.meta?.options)) {
      const options = body.meta.options.slice(0, 4).map(o => sanitizeForGroupChat(String(o || "").slice(0, 52)).text).filter(Boolean);
      const recipeIds = Array.isArray(body.meta?.recipeIds)
        ? body.meta.recipeIds.slice(0, options.length).map(id => (typeof id === "string" && /^[a-z0-9_-]{2,64}$/i.test(id) ? id : ""))
        : undefined;
      if (options.length >= 2) meta = { options, votes: {}, ...(recipeIds?.some(Boolean) ? { recipeIds } : {}) };
    } else if (cardType === "shop_alert") {
      const storeName = sanitizeForGroupChat(String(body.meta?.store || "au magasin").slice(0, 40)).text;
      meta = { store: storeName };
    } else if (cardType === "pantry") {
      const item = sanitizeForGroupChat(String(body.meta?.item || "").slice(0, 60)).text;
      meta = { item, action: ["finished", "added", "opened"].includes(body.meta?.action) ? body.meta.action : "finished" };
    } else if (cardType === "expense") {
      const total = Math.max(0, Math.min(5000, Math.round((Number(body.meta?.total) || 0) * 100) / 100));
      const foodTotal = Math.max(0, Math.min(total, Math.round((Number(body.meta?.foodTotal ?? total) || 0) * 100) / 100));
      meta = { total, foodTotal, nonFoodTotal: +(total - foodTotal).toFixed(2) };
    }
    const msg = {
      id,
      cardType,
      pid: me.pid,
      pseudo: prof.pseudo,
      text: cleaned.text,
      redacted: cleaned.redacted || undefined,
      replyTo,
      meta,
      reactions: {},
      at: Date.now(),
      day: today(),
    };
    const cutoff = addDays(today(), -CHAT_KEEP_DAYS);
    const next = await updateJSON(store, `grp/${gid}/chat`, doc => {
      const prev = Array.isArray(doc?.messages) ? doc.messages.filter(m => m && m.day >= cutoff) : [];
      prev.push(msg);
      return { messages: prev.slice(-CHAT_MAX_MESSAGES) };
    });
    return json({ ok: true, message: msg, count: next?.messages?.length || 1 });
  }

  if (action === "chat_vote") {
    const mid = typeof body.mid === "string" ? body.mid : "";
    const option = Number(body.option);
    if (!mid || !Number.isInteger(option) || option < 0 || option > 3) return fail(400, "ravia_poll_vote", "Vote invalide.");
    const next = await updateJSON(store, `grp/${gid}/chat`, doc => {
      if (!Array.isArray(doc?.messages)) return undefined;
      const m = doc.messages.find(x => x.id === mid && x.cardType === "poll" && x.meta?.options);
      if (!m || option >= m.meta.options.length || m.meta.confirmed || m.meta.confirming) return undefined;
      m.meta.votes = { ...(m.meta.votes || {}), [me.pid]: option };
      return doc;
    });
    return json({ ok: true, messages: next?.messages?.slice(-50) || [] });
  }

  if (action === "chat_react") {
    const mid = typeof body.mid === "string" ? body.mid : "";
    if (!mid || !REACTIONS.includes(body.kind)) return fail(400, "ravia_chat_react", "Réaction invalide.");
    const next = await updateJSON(store, `grp/${gid}/chat`, doc => {
      if (!Array.isArray(doc?.messages)) return undefined;
      const m = doc.messages.find(x => x.id === mid);
      if (!m) return undefined;
      m.reactions = { ...(m.reactions || {}), [me.pid]: body.kind };
      return doc;
    });
    return json({ ok: true, messages: next?.messages?.slice(-50) || [] });
  }

  if (action === "react") {
    if (!REACTIONS.includes(body.kind)) return fail(400, "ravia_social_kind", "Encouragement inconnu.");
    if (!isPid(body.to) || body.to === me.pid) return fail(400, "ravia_social_to", "Choisis quelqu'un d'autre du groupe.");
    if (!await memberOf(store, gid, body.to)) return fail(404, "ravia_social_to", "Cette personne n'est plus dans le groupe.");
    const day = today();
    await deletePrefix(store, `grp/${gid}/r/${day}/${body.to}/${me.pid}/`);
    await store.set(reactKey(gid, day, body.to, me.pid, body.kind), "1");
    return json({ ok: true });
  }
  if (action === "challenge") {
    if (!CHALLENGES[body.type]) return fail(400, "ravia_social_challenge", "Défi inconnu.");
    const week = weekOf(today());
    await updateJSON(store, `grp/${gid}/info`, info => ({ ...info, challenge: { type: body.type, week: week.start, by: me.pid } }));
    return json({ ok: true, type: body.type });
  }
  if (action === "pause" || action === "mute") {
    const field = action === "pause" ? "paused" : "muted", on = body[field] === true;
    let next = { ...member, [field]: on };
    if (action === "pause") {
      const d = today(), pauses = Array.isArray(member.pauses) ? member.pauses.slice(-9) : [];
      if (on && !member.paused) next = { ...next, pausedFrom: d };
      else if (!on && member.paused) {
        if (member.pausedFrom) pauses.push({ from: member.pausedFrom, to: addDays(d, -1) });
        next = { ...next, pausedFrom: null, pauses };
      }
    }
    await store.setJSON(`grp/${gid}/m/${me.pid}`, next);
    return json({ ok: true, [field]: body[field] === true });
  }
  // Sécurité v66.1 : aucun client ne peut envoyer un texte libre signé « Ravia IA »
  if (action === "chat_ai_reply") {
    return fail(403, "ravia_ai_server_only", "La signature Ravia IA est générée exclusivement côté serveur.");
  }

  // Ravia IA garantie côté serveur : le serveur lit le contexte du groupe (Cloison de Verre) et appelle l'IA directement
  if (action === "chat_ask_ai") {
    const replyTo = typeof body.replyTo === "string" && /^m_[a-z0-9_]{4,24}$/i.test(body.replyTo) ? body.replyTo : undefined;
    const [info, memberKeys, sharedDoc, chatDoc] = await Promise.all([
      store.get(`grp/${gid}/info`, { type: "json" }),
      listKeys(store, `grp/${gid}/m/`),
      store.get(`grp/${gid}/shared`, { type: "json" }),
      store.get(`grp/${gid}/chat`, { type: "json" }),
    ]);
    if (!info) return fail(404, "ravia_social_group", "Groupe introuvable.");
    const members = (await Promise.all(memberKeys.map(k => store.get(k, { type: "json" })))).filter(Boolean);
    const recentMsgs = (Array.isArray(chatDoc?.messages) ? chatDoc.messages : []).slice(-10);
    const sharedItems = Array.isArray(sharedDoc?.items) ? sharedDoc.items : [];
    const sharedShop = sharedItems.filter(x => x.scope === "shop" && !x.done).map(x => x.name).slice(0, 15);
    const sharedPantry = sharedItems.filter(x => x.scope === "pantry").map(x => x.name).slice(0, 15);
    const memberNames = members.map(m => `${m.pseudo}${info.owner === m.pid ? " (chef)" : ""}`).join(", ");

    // Quotas IA journaliers (identiques à /api/ai)
    const L = limits();
    const uStore = usageStore();
    const dayStr = today();
    const devPrefix = `${dayStr}/d/soc_${me.pid}/a/`;
    const usedDev = await countUses(uStore, devPrefix);
    if (usedDev >= L.daily) {
      return fail(429, "ravia_quota", "Limite quotidienne de demandes Ravia IA atteinte.");
    }

    const sys = [
      "Tu es Ravia, l'assistant culinaire et bienveillant de l'application Ravia, intégré directement dans un groupe « Entre proches ».",
      `Nom de l'application : Ravia. Nom du groupe : « ${info.name} ». Participants : ${memberNames || "les membres du groupe"}.`,
      sharedShop.length ? `Courses partagées du foyer : ${sharedShop.join(", ")}.` : "",
      sharedPantry.length ? `Frigo partagé du foyer : ${sharedPantry.join(", ")}.` : "",
      "RÈGLES STRICTES (CLOISON DE VERRE) : 1) Réponds à tout le groupe en 2 à 4 phrases maximum, ton chaleureux, pratique et direct en français. 2) Ne mentionne JAMAIS de calories, de poids corporel, de macros chiffrées ni de régimes restrictifs. 3) Donne un avis culinaire utile (équilibre, idées d'accompagnement, astuce anti-gaspi, organisation des courses) ou réponds simplement aux questions sur Ravia. 4) N'émets jamais de JSON ni de bloc [[ACTIONS]].",
    ].filter(Boolean).join(" ");

    const history = recentMsgs.map(m => ({
      role: (m.isAi || m.pid === "ravia_ai") ? "assistant" : "user",
      content: `${m.isAi ? "Ravia IA" : m.pseudo} : ${String(m.text || "").slice(0, 320)}`,
    }));
    if (!history.length && typeof body.prompt === "string" && body.prompt.trim()) {
      const cPrompt = cleanChatText(body.prompt, 280);
      if (cPrompt) history.push({ role: "user", content: `${prof.pseudo} : ${cPrompt.text}` });
    }
    if (!history.length) return fail(400, "ravia_chat_text", "Pose d'abord ta question dans le chat.");

    let aiRawText = "";
    const mockReply = getEnv("RAVIA_SOCIAL_AI_MOCK");
    if (mockReply) {
      aiRawText = mockReply;
    } else {
      const origin = new URL(req.url).origin;
      const upstream = await askUpstream({
        model: "openrouter/free",
        messages: [{ role: "system", content: sys }, ...history],
        max_tokens: 320,
        temperature: 0.65,
        timeout: 18000,
        withImage: false,
        kind: "main",
        tools: null,
        reasoning: null,
      }, origin);
      if (upstream.status !== 200) {
        return fail(upstream.status || 502, upstream.data?.error?.code || "ravia_ai_unavailable", upstream.data?.error?.message || "Ravia IA est indisponible pour le moment.");
      }
      aiRawText = String(upstream.data?.choices?.[0]?.message?.content || "").replace(/\[\[ACTIONS\]\][\s\S]*$/i, "").trim();
    }

    const cleaned = cleanChatText(aiRawText, 680);
    if (!cleaned) return fail(502, "ravia_ai_empty", "Ravia IA n'a pas pu formuler une réponse adaptée.");
    await addUse(uStore, devPrefix);

    const id = `m_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
    const msg = {
      id,
      cardType: "ai",
      pid: "ravia_ai",
      pseudo: "Ravia IA",
      isAi: true,
      serverSigned: true,
      askedBy: prof.pseudo,
      text: cleaned.text,
      redacted: cleaned.redacted || undefined,
      replyTo,
      reactions: {},
      at: Date.now(),
      day: today(),
    };
    const cutoff = addDays(today(), -CHAT_KEEP_DAYS);
    const next = await updateJSON(store, `grp/${gid}/chat`, doc => {
      const prev = Array.isArray(doc?.messages) ? doc.messages.filter(m => m && m.day >= cutoff) : [];
      prev.push(msg);
      return { messages: prev.slice(-CHAT_MAX_MESSAGES) };
    });
    return json({ ok: true, message: msg, count: next?.messages?.length || 1 });
  }

  // Confirmation atomique, idempotente et auto-réparable d'un plat voté en sondage (WAL confirming → shared → confirmed)
  if (action === "chat_confirm_poll") {
    const mid = typeof body.mid === "string" && /^m_[a-z0-9_]{4,24}$/i.test(body.mid) ? body.mid : "";
    const optIdx = Number(body.optionIndex);
    if (!mid || !Number.isInteger(optIdx) || optIdx < 0 || optIdx > 3) {
      return fail(400, "ravia_poll_confirm", "Choix de plat invalide.");
    }

    // 1. Nettoyer et dédupliquer la liste des ingrédients demandés
    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 25) : [];
    const reqItems = [];
    const reqSeen = new Set();
    for (const raw of rawItems) {
      const nameRaw = typeof raw === "string" ? raw : raw?.name;
      const name = sanitizeForGroupChat(String(nameRaw || "").slice(0, 80)).text;
      const k = normItemKey(stripInlineQtyServer(name));
      if (!name || !k || reqSeen.has(k)) continue;
      reqSeen.add(k);
      const qtyRaw = typeof raw === "object" && raw?.qty ? String(raw.qty).slice(0, 32) : "";
      const qty = qtyRaw ? sanitizeForGroupChat(qtyRaw, 32).text : "";
      const food = typeof raw === "object" ? raw.food !== false : true;
      const targetShopId = typeof raw === "object" && typeof raw?.targetShopId === "string" && /^[a-z0-9_-]{2,48}$/i.test(raw.targetShopId) ? raw.targetShopId : "";
      const needQtyRaw = typeof raw === "object" && raw?.needQty ? String(raw.needQty).slice(0, 32) : "";
      const needQty = needQtyRaw ? sanitizeForGroupChat(needQtyRaw, 32).text : "";
      const capRaw = typeof raw === "object" && raw?.resolvedCapacity ? String(raw.resolvedCapacity).slice(0, 32) : "";
      const resolvedCapacity = capRaw ? sanitizeForGroupChat(capRaw, 32).text : "";
      reqItems.push({
        name, qty, food, key: k,
        ...(targetShopId ? { targetShopId } : {}),
        ...(needQty ? { needQty } : {}),
        ...(resolvedCapacity ? { resolvedCapacity } : {}),
      });
    }

    // 2. Contrôle anti-TOCTOU sur la révision de la liste/frigo partagés avant toute écriture
    const expectedSharedRev = Number.isInteger(body.expectedSharedRev) && body.expectedSharedRev >= 0 ? body.expectedSharedRev : null;
    let currentSharedRev = null;
    let currentSharedSnap = null;
    if (expectedSharedRev !== null) {
      currentSharedSnap = await store.get(`grp/${gid}/shared`, { type: "json" });
      currentSharedRev = Number(currentSharedSnap?.rev) || 0;
    }

    // 3. Phase 1 (Write-Ahead Intent dans grp/${gid}/chat) : verrouille le sondage AVANT toute écriture dans shared
    let pollFound = false;
    let alreadyConfirmedDoc = null;
    let activeConfirming = null;
    let staleSharedDetected = false;
    const intentChat = await updateJSON(store, `grp/${gid}/chat`, doc => {
      if (!Array.isArray(doc?.messages)) return undefined;
      const m = doc.messages.find(x => x && x.id === mid && x.cardType === "poll" && Array.isArray(x.meta?.options));
      if (!m || optIdx >= m.meta.options.length) return undefined;
      pollFound = true;
      if (m.meta.confirmed) {
        alreadyConfirmedDoc = m.meta.confirmed;
        return undefined;
      }
      if (m.meta.confirming) {
        // Reprise d'une confirmation déjà initiée (garde l'intention d'origine cohérente)
        activeConfirming = m.meta.confirming;
        return undefined;
      }
      // Si la liste ou le frigo partagé a changé depuis l'ouverture de l'aperçu, ne rien modifier et renvoyer l'état à jour
      if (expectedSharedRev !== null && currentSharedRev !== expectedSharedRev) {
        staleSharedDetected = true;
        return undefined;
      }
      activeConfirming = {
        optionIndex: optIdx,
        optionText: m.meta.options[optIdx],
        by: prof.pseudo,
        byPid: me.pid,
        items: reqItems,
        at: Date.now(),
      };
      m.meta = { ...m.meta, confirming: activeConfirming };
      return doc;
    });

    if (!pollFound) return fail(404, "ravia_poll_confirm", "Sondage introuvable.");

    if (staleSharedDetected) {
      const freshItems = Array.isArray(currentSharedSnap?.items) ? currentSharedSnap.items : [];
      return json({
        ok: true,
        staleShared: true,
        confirmed: false,
        shared: { rev: currentSharedRev || 0, items: freshItems, expensesSummary: computeSpliitDebts(freshItems.filter(x => x.scope === "expense")) },
        messages: Array.isArray(intentChat?.messages) ? intentChat.messages.slice(-50) : [],
      });
    }

    if (alreadyConfirmedDoc) {
      const sharedDoc = await store.get(`grp/${gid}/shared`, { type: "json" });
      const sharedItems = Array.isArray(sharedDoc?.items) ? sharedDoc.items : [];
      return json({
        ok: true,
        alreadyConfirmed: true,
        chosen: alreadyConfirmedDoc.optionText,
        addedCount: Number(alreadyConfirmedDoc.addedCount) || 0,
        addedNames: Array.isArray(alreadyConfirmedDoc.addedNames) ? alreadyConfirmedDoc.addedNames : [],
        toVerifyCount: Number(alreadyConfirmedDoc.toVerifyCount) || 0,
        toVerifyNames: Array.isArray(alreadyConfirmedDoc.toVerifyNames) ? alreadyConfirmedDoc.toVerifyNames : [],
        shared: { rev: sharedDoc?.rev || 0, items: sharedItems, expensesSummary: computeSpliitDebts(sharedItems.filter(x => x.scope === "expense")) },
        messages: Array.isArray(intentChat?.messages) ? intentChat.messages.slice(-50) : [],
      });
    }

    // 3. Phase 2 : appliquer/compléter les courses du foyer (idempotent via fromPoll, pollAugments & pollChecks)
    const { sharedDoc, appliedNames, toVerifyNames } = await applyPollConfirmToShared(
      store,
      gid,
      mid,
      activeConfirming.byPid || me.pid,
      Array.isArray(activeConfirming.items) ? activeConfirming.items : reqItems
    );

    // 4. Phase 3 : finaliser la confirmation dans le chat et publier le récapitulatif exact
    const { nextChat, alreadyConfirmed, finalConfirmed } = await finalizePollConfirmInChat(store, gid, mid, activeConfirming, appliedNames, toVerifyNames);
    const sharedItems = Array.isArray(sharedDoc?.items) ? sharedDoc.items : [];
    return json({
      ok: true,
      alreadyConfirmed,
      chosen: finalConfirmed?.optionText || activeConfirming.optionText,
      addedCount: Number(finalConfirmed?.addedCount) || 0,
      addedNames: Array.isArray(finalConfirmed?.addedNames) ? finalConfirmed.addedNames : [],
      toVerifyCount: Number(finalConfirmed?.toVerifyCount) || 0,
      toVerifyNames: Array.isArray(finalConfirmed?.toVerifyNames) ? finalConfirmed.toVerifyNames : [],
      shared: { rev: sharedDoc?.rev || 0, items: sharedItems, expensesSummary: computeSpliitDebts(sharedItems.filter(x => x.scope === "expense")) },
      messages: Array.isArray(nextChat?.messages) ? nextChat.messages.slice(-50) : [],
    });
  }

  // Modération chef de groupe : nommer un autre chef ou exclure un membre
  if (action === "transfer_leader" || action === "kick_member") {
    const targetPid = body.targetPid;
    if (!isPid(targetPid) || targetPid === me.pid) return fail(400, "ravia_social_target", "Choisis un autre membre du groupe.");
    const info = await store.get(`grp/${gid}/info`, { type: "json" });
    if (!info) return fail(404, "ravia_social_group", "Groupe introuvable.");
    const memberKeys = await listKeys(store, `grp/${gid}/m/`);
    const allMembers = (await Promise.all(memberKeys.map(k => store.get(k, { type: "json" })))).filter(Boolean).sort((a, b) => (a.joined || 0) - (b.joined || 0));
    const currentLeader = (info.owner && allMembers.some(m => m.pid === info.owner)) ? info.owner : allMembers[0]?.pid;
    if (currentLeader !== me.pid) return fail(403, "ravia_social_leader", "Seul le chef du groupe peut effectuer cette action.");
    const targetMember = allMembers.find(m => m.pid === targetPid);
    if (!targetMember) return fail(404, "ravia_social_target", "Ce membre n'est plus dans le groupe.");

    const postSystem = async (sysText) => {
      const cutoff = addDays(today(), -CHAT_KEEP_DAYS);
      const sysMsg = {
        id: `m_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`,
        cardType: "text",
        pid: "ravia_sys",
        pseudo: "Ravia",
        isSystem: true,
        text: sysText,
        reactions: {},
        at: Date.now(),
        day: today(),
      };
      await updateJSON(store, `grp/${gid}/chat`, doc => {
        const prev = Array.isArray(doc?.messages) ? doc.messages.filter(m => m && m.day >= cutoff) : [];
        prev.push(sysMsg);
        return { messages: prev.slice(-CHAT_MAX_MESSAGES) };
      });
    };

    if (action === "transfer_leader") {
      await updateJSON(store, `grp/${gid}/info`, cur => cur ? { ...cur, owner: targetPid } : cur);
      await postSystem(`👑 ${targetMember.pseudo} est maintenant chef du groupe.`);
      const state = await groupState(store, gid, me);
      return json({ ok: true, leaderPid: targetPid, group: state });
    }
    await removeMemberFromGroup(store, gid, targetPid);
    await postSystem(`${targetMember.pseudo} a été retiré du groupe.`);
    const state = await groupState(store, gid, me);
    return json({ ok: true, kicked: targetPid, group: state });
  }

  if (action === "leave") {
    await leaveGroup(store, gid, me);
    await store.setJSON(`prof/${me.key}`, { ...prof, groups: prof.groups.filter(g => g !== gid) });
    return json({ ok: true, left: gid });
  }
  return fail(400, "ravia_bad_action", "Action inconnue.");
};

export const config = { path: "/api/social" };
