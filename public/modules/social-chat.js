// Ravia Super-App v66.5 — Entre proches (Chat temps réel auto-rafraîchi sans saut de lecture,
// Brouillon + Réessayer en cas d'échec, @Ravia IA garantie côté serveur + consentement explicite,
// Signalement par bulle, Parcours Sondage Dîner → Confirmer plat → Manquants dans les courses du foyer,
// Onglet Avancement animé, Chef du groupe & Cloison de Verre).

import { isNonFoodItem, normFr } from "./pantry-predict.js";
import {
  awardEthicalXp, burstEmoji, launchBanquetConfetti,
  progressRingSvg, raviaAvatarSvg, raviaFlameSvg,
} from "./motion-boco.js";

const REACTION_EMOJI = { clap: "👏", fire: "🔥", muscle: "💪", leaf: "🌱", drop: "💧" };
const REACTION_LABELS = { clap: "Bravo", fire: "Super", muscle: "Force", leaf: "Équilibre", drop: "Hydratation" };
const CHALLENGE_LABELS = {
  regularite: ["Journées validées", "journées"],
  eau: ["Hydratation (verres)", "verres"],
  legumes: ["Fruits & légumes", "portions"],
  pas: ["Pas quotidiens", "pas"],
};

/** Pare-feu « Cloison de Verre » côté client (miroir strict du serveur). */
export function sanitizeForGroupChatClient(raw, maxLen = 400) {
  let text = String(raw || "").replace(/\s+/g, " ").trim();
  let redacted = false;
  const patterns = [
    /\b\d+(?:[.,]\d+)?\s*(?:k?cal(?:ories?)?|kilocalories?)\b/gi,
    /\b(?:calories?|kcal)\s*[:=]?\s*\d+(?:[.,]\d+)?\b/gi,
    /\b(?:je\s+p[eè]se|mon\s+poids|pes[eé]e|poids\s+actuel|objectif\s+poids)[^.,;!?]{0,28}\d+(?:[.,]\d+)?\s*(?:kg|kilos?)\b/gi,
    /\b(?:poids|pes[eé]e)\s*[:=]?\s*\d+(?:[.,]\d+)?\s*(?:kg|kilos?)\b/gi,
    /\b(?:perdu|pris|perdre|prendre)\s+\d+(?:[.,]\d+)?\s*(?:kg|kilos?)\b/gi,
    /\b\d+(?:[.,]\d+)?\s*g\s*(?:de\s+|d['’])?(?:prot[eé]ines?|glucides?|lipides?|macros?)\b/gi,
    /\b(?:prot[eé]ines?|glucides?|lipides?|macros?)\s*[:=]?\s*\d+(?:[.,]\d+)?\s*g?\b/gi,
  ];
  for (const rx of patterns) {
    if (rx.test(text)) {
      redacted = true;
      text = text.replace(rx, "[privé]");
    }
  }
  return { text: text.replace(/\s+/g, " ").trim().slice(0, maxLen), redacted };
}

/** Pare-feu exhaustif sur tous les champs sortants d'une action Entre proches. */
export function sanitizeGroupPayload(rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === "object" ? { ...rawArgs } : {};
  let redacted = false;
  for (const field of ["text", "title", "name", "label", "store"]) {
    if (typeof args[field] === "string" && args[field].trim()) {
      const res = sanitizeForGroupChatClient(args[field]);
      args[field] = res.text;
      if (res.redacted) redacted = true;
    }
  }
  if (Array.isArray(args.options)) {
    args.options = args.options.map(opt => {
      const res = sanitizeForGroupChatClient(String(opt ?? ""));
      if (res.redacted) redacted = true;
      return res.text;
    }).filter(Boolean);
  }
  return { args, redacted };
}

/** Calcule localement l'avancement (%) du pacte personnel de l'utilisateur sans JAMAIS exporter le chiffre brut. */
export function computeLocalPactPct(S, core, pact) {
  if (!pact) return 0;
  const td = core.todayStr();
  const mode = pact.mode || "meals";
  if (mode === "manual") return Math.max(0, Math.min(100, Math.round(Number(pact.manualPct) || 0)));
  if (mode === "water") {
    const ml = S.water?.[td] || 0;
    return Math.min(100, Math.round((ml / ((pact.target || 6) * 250)) * 100));
  }
  if (mode === "meals") {
    let ok = 0;
    for (let i = 0; i < 7; i++) {
      const d = core.shift(td, -i);
      const count = core.MEALS.filter(m => (S.days?.[d]?.[m.id] || []).some(it => it && !it.planned)).length;
      if (count >= 2) ok++;
    }
    return Math.min(100, Math.round((ok / (pact.target || 5)) * 100));
  }
  if (mode === "budget") {
    const wb = S.prefs?.weeklyBudget || 0;
    if (!wb) return 50;
    const spent = (S.receiptImports || []).filter(r => r.date >= core.shift(td, -6)).reduce((s, r) => s + (Number(r.total) || 0), 0);
    return spent <= wb ? 100 : Math.max(10, Math.round((wb / spent) * 100));
  }
  if (mode === "protein") {
    const g = S.goals?.prot || 100;
    const eaten = core.MEALS.flatMap(m => (S.days?.[td]?.[m.id] || []).filter(i => !i.planned)).reduce((s, i) => s + (i.prot || 0), 0);
    return Math.min(100, Math.round((eaten / g) * 100));
  }
  return 0;
}

/** Met en file une opération LWW hors-ligne pour le foyer partagé. */
export function enqueueSharedOp(S, core, gid, op) {
  if (!Array.isArray(S.socialLwwQueue)) S.socialLwwQueue = [];
  S.socialLwwQueue.push({ gid, op: { ...op, ts: op.ts || Date.now() } });
  if (S.socialLwwQueue.length > 80) S.socialLwwQueue = S.socialLwwQueue.slice(-80);
  core.saveNow();
}

/** Flush toutes les opérations LWW en attente vers /api/social dès que le réseau est disponible. */
export async function flushSharedOps(S, core, gid) {
  if (!navigator.onLine || !Array.isArray(S.socialLwwQueue) || !S.socialLwwQueue.length) return null;
  const pending = S.socialLwwQueue.filter(x => x.gid === gid);
  if (!pending.length) return null;
  try {
    const res = await core.v61Api({ action: "shared_ops", gid, ops: pending.map(x => x.op) });
    S.socialLwwQueue = S.socialLwwQueue.filter(x => x.gid !== gid);
    core.saveNow();
    return res;
  } catch {
    return null;
  }
}

function pseudoOf(group, pid) {
  if (pid === "ravia_ai") return "Ravia IA";
  if (pid === "ravia_sys") return "Ravia";
  return group?.members?.find(m => m.pid === pid)?.pseudo || "Un proche";
}

function formatDaySep(dayStr, todayStr) {
  if (!dayStr) return "";
  if (dayStr === todayStr) return "Aujourd’hui";
  const d = new Date(dayStr + "T12:00:00");
  const td = new Date(todayStr + "T12:00:00");
  const diff = Math.round((td - d) / 86400000);
  if (diff === 1) return "Hier";
  return d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
}

function formatShortTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

/** Détecte si un message interpelle Ravia IA dans le chat de groupe. */
export function isMentioningRavia(text) {
  return /(?:^|[\s,;:!?("«])@?ravia(?=$|[\s,;:!?.)"»])/i.test(String(text || ""));
}

/** Parse une quantité de stock (depuis row.qty ou embarquée dans row.name, ex. « 20 g de poulet »). */
function parseMeasureStr(str, core) {
  const s = String(str || "").trim();
  if (!s) return null;
  if (typeof core.v53CookStockQty === "function") {
    const m = core.v53CookStockQty({ qty: s });
    if (m && Number.isFinite(m.amount) && m.amount > 0) return m;
  }
  if (typeof core.v656ParseQtyBase === "function") {
    const m = core.v656ParseQtyBase(s);
    if (m && Number.isFinite(m.amount) && m.amount > 0) return m;
  }
  return null;
}

function extractSharedQty(row, core) {
  const fromQty = parseMeasureStr(row?.qty, core);
  if (fromQty) return fromQty;
  const nameStr = String(row?.name || "").trim();
  if (nameStr && typeof core.parseStockItem === "function") {
    const parsed = core.parseStockItem(nameStr);
    if (parsed?.qty) {
      const fromInline = parseMeasureStr(parsed.qty, core);
      if (fromInline) return fromInline;
    }
  }
  return null;
}

function stripContainerLabel(name) {
  return String(name || "")
    .replace(/^\d+(?:[.,]\d+)?\s*(?:bo[iî]tes?|paquets?|sachets?|pots?|bocaux|bocal|bouteilles?|briques?|barquettes?|packs?|conserves?)\s+(?:de\s+la\s+|de\s+l['’]\s*|du\s+|des\s+|de\s+|d['’]\s*)?/i, "")
    .replace(/\s+\d+(?:[.,]\d+)?\s*(?:bo[iî]tes?|paquets?|sachets?|pots?|bocaux|bocal|bouteilles?|briques?|barquettes?|packs?|conserves?)$/i, "")
    .trim();
}

/** Trouve une recette correspondant à une option de sondage et sépare :
 *  - inPantry : quantité mesurée au frigo du foyer >= besoin de la recette
 *  - inShop   : déjà couvert par les courses du foyer (quantité suffisante)
 *  - toCheck  : présent au frigo ou aux courses mais quantité insuffisante, inconnue ou contenant sans contenance (« 1 boîte »)
 *  - missing  : absent du frigo et des courses du foyer
 */
export function computeDinnerPollMissing(optionText, recipeId, group, core, servingsOverride = null, capacityOverrides = null) {
  const S = core.getS();
  const allRecipes = [...(core.RECIPES || []), ...(S.myRecipes || [])];
  const keyOf = s => {
    const clean0 = stripContainerLabel(s);
    const clean = typeof core.parseStockItem === "function" ? (core.parseStockItem(clean0)?.name || clean0) : clean0;
    return typeof core.cookShopBase === "function" ? core.cookShopBase(clean) : normFr(clean);
  };
  const fmtBase = (amount, baseUnit) => {
    if (typeof core.v656FormatBaseQty === "function") return core.v656FormatBaseQty(amount, baseUnit);
    return `${Math.round(amount * 10) / 10} ${baseUnit}`;
  };
  const normOpt = normFr(optionText);
  let recipe = recipeId ? allRecipes.find(r => r.id === recipeId) : null;
  if (!recipe && normOpt) {
    recipe = allRecipes.find(r => normFr(r.name) === normOpt)
      || allRecipes.find(r => normFr(r.name).includes(normOpt) || normOpt.includes(normFr(r.name)));
  }
  if (!recipe) {
    return { recipe: null, servings: servingsOverride || 2, inPantry: [], inShop: [], toCheck: [], missing: [] };
  }

  const baseServings = Number(recipe.servings) > 0 ? Number(recipe.servings) : 2;
  const servings = Number(servingsOverride) > 0 ? Math.min(12, Math.max(1, Math.round(Number(servingsOverride)))) : baseServings;
  const scale = servings / baseServings;

  const shared = Array.isArray(group?.shared?.items) ? group.shared.items : [];
  const pantryRows = shared.filter(x => x && x.scope === "pantry").map(row => ({
    row,
    key: keyOf(row.name),
    measure: extractSharedQty(row, core),
  })).filter(x => x.key);
  const shopRows = shared.filter(x => x && x.scope === "shop" && !x.done).map(row => {
    const capOverrideRaw = capacityOverrides instanceof Map ? String(capacityOverrides.get(row.id) || "").trim() : "";
    const capOverrideMeasure = capOverrideRaw ? parseMeasureStr(capOverrideRaw, core) : null;
    return {
      row,
      key: keyOf(row.name),
      rawQtyLabel: String(row.qty || "").trim(),
      measure: capOverrideMeasure || extractSharedQty(row, core),
      capOverrideRaw,
      capOverrideMeasure,
    };
  }).filter(x => x.key);

  const rowMatchesIng = (rowKey, ing) => {
    const names = [ing.name, ...(ing.aliases || [])].map(keyOf).filter(Boolean);
    for (const n of names) {
      if (rowKey === n) return true;
      if (rowKey.length >= 3 && n.length >= 3 && (rowKey.includes(n) || n.includes(rowKey))) return true;
    }
    return false;
  };

  const sumBucket = (rows, need) => {
    let sameUnit = 0, hasUnknown = false, hasIncompat = false;
    for (const r of rows) {
      if (!r.measure) hasUnknown = true;
      else if (need && r.measure.baseUnit === need.baseUnit) sameUnit += r.measure.amount;
      else hasIncompat = true;
    }
    return { sameUnit: Math.round(sameUnit * 1000) / 1000, hasUnknown, hasIncompat };
  };

  const inPantry = [], inShop = [], toCheck = [], missing = [];
  const essentials = (recipe.ingredients || []).filter(i => i.essential !== false);

  for (const ing of essentials) {
    if (typeof core.v51CookStaple === "function" && core.v51CookStaple(ing.name)) continue;

    const rawNeed = typeof core.v53RecipeQty === "function" ? core.v53RecipeQty(ing) : null;
    const need = rawNeed && Number.isFinite(rawNeed.amount) && rawNeed.amount > 0
      ? { amount: Math.round(rawNeed.amount * scale * 10) / 10, baseUnit: rawNeed.baseUnit }
      : null;
    const needLabel = need
      ? fmtBase(need.amount, need.baseUnit)
      : (Number.isFinite(ing.qty) && ing.qty > 0 && ing.unit ? `${Math.round(ing.qty * scale * 10) / 10} ${ing.unit}` : "");

    const matchedPantry = pantryRows.filter(p => rowMatchesIng(p.key, ing));
    const matchedShop = shopRows.filter(s => rowMatchesIng(s.key, ing));
    const firstShop = matchedShop[0] || null;
    const targetShopId = firstShop?.row?.id || "";
    const existingQtyLabel = firstShop?.rawQtyLabel || "";
    const capOverrideRaw = firstShop?.capOverrideRaw || "";
    const hasCapOverride = !!firstShop?.capOverrideMeasure;

    if (matchedPantry.length || matchedShop.length) {
      const pStat = sumBucket(matchedPantry, need);
      const sStat = sumBucket(matchedShop, need);
      const totalSameUnit = Math.round((pStat.sameUnit + sStat.sameUnit) * 1000) / 1000;

      // 1. Frigo seul couvre le besoin
      if (need && pStat.sameUnit + 1e-6 >= need.amount) {
        inPantry.push({
          name: ing.name,
          haveLabel: fmtBase(pStat.sameUnit, need.baseUnit),
          needLabel,
        });
        continue;
      }

      // 2. Courses seules (ou Frigo + Courses cumulés) couvrent le besoin
      if (need && totalSameUnit + 1e-6 >= need.amount) {
        // Si c'est grâce à une contenance saisie manuellement pour une ligne ambiguë (« 1 boîte »),
        // la garder dans toCheck (résolue) pour enregistrer cette contenance sur la liste à la confirmation.
        if (hasCapOverride && targetShopId) {
          toCheck.push({
            name: ing.name,
            source: "shop",
            reason: "resolved",
            detail: `Contenance saisie (${capOverrideRaw}) · couvre ${needLabel} requis — mettra à jour « ${existingQtyLabel || firstShop.row.name} »`,
            addQty: needLabel,
            needLabel,
            targetShopId,
            existingQtyLabel,
            needsCapacity: true,
            resolvedCapacity: capOverrideRaw,
          });
          continue;
        }
        const haveLabel = pStat.sameUnit > 0
          ? `${fmtBase(pStat.sameUnit, need.baseUnit)} frigo + ${fmtBase(sStat.sameUnit, need.baseUnit)} courses`
          : fmtBase(sStat.sameUnit, need.baseUnit);
        inShop.push({
          name: ing.name,
          haveLabel,
          shopLabel: firstShop?.row?.name || ing.name,
          needLabel,
        });
        continue;
      }

      // 3. Quantité mesurée au frigo et/ou aux courses insuffisante -> « À vérifier » avec manque exact
      if (need && totalSameUnit > 0) {
        const rem = Math.max(0, Math.round((need.amount - totalSameUnit) * 10) / 10);
        const remStr = fmtBase(rem, need.baseUnit);
        const haveParts = [];
        if (pStat.sameUnit > 0) haveParts.push(`${fmtBase(pStat.sameUnit, need.baseUnit)} au frigo`);
        if (sStat.sameUnit > 0) haveParts.push(`${fmtBase(sStat.sameUnit, need.baseUnit)} aux courses${hasCapOverride ? ` (${capOverrideRaw})` : ""}`);
        toCheck.push({
          name: ing.name,
          source: matchedShop.length && matchedPantry.length ? "both" : matchedShop.length ? "shop" : "pantry",
          reason: "short",
          detail: `${haveParts.join(" + ")} · ${needLabel} requis (manque ${remStr})`,
          addQty: remStr,
          needLabel,
          targetShopId,
          existingQtyLabel,
          needsCapacity: hasCapOverride,
          resolvedCapacity: hasCapOverride ? capOverrideRaw : "",
        });
        continue;
      }

      // 4. Présent au frigo et/ou aux courses mais quantité inconnue ou unité différente (ex. « 1 boîte ») -> « À vérifier »
      const where = matchedPantry.length && matchedShop.length
        ? "au frigo et aux courses"
        : matchedShop.length ? "aux courses" : "au frigo";
      const hasIncompat = pStat.hasIncompat || sStat.hasIncompat;
      const hasUnknown = pStat.hasUnknown || sStat.hasUnknown || !need;
      const shopTag = existingQtyLabel ? `« ${existingQtyLabel} » aux courses` : `aux courses`;
      const detail = matchedShop.length && (hasIncompat || hasUnknown)
        ? `${shopTag} (contenance inconnue)${needLabel ? ` · ${needLabel} requis` : ""}`
        : hasIncompat
          ? `Unité différente ${where}${needLabel ? ` · ${needLabel} requis` : ""}`
          : hasUnknown
            ? `Quantité ${where} inconnue${needLabel ? ` · ${needLabel} requis` : ""}`
            : `À vérifier ${where}${needLabel ? ` · ${needLabel} requis` : ""}`;
      toCheck.push({
        name: ing.name,
        source: matchedShop.length && matchedPantry.length ? "both" : matchedShop.length ? "shop" : "pantry",
        reason: hasIncompat ? "unit" : "unknown",
        detail,
        addQty: needLabel || "",
        needLabel,
        targetShopId,
        existingQtyLabel,
        needsCapacity: !!targetShopId && (hasIncompat || hasUnknown),
        resolvedCapacity: capOverrideRaw,
      });
      continue;
    }

    missing.push({
      name: ing.name,
      needLabel,
      addQty: needLabel || "",
    });
  }

  return { recipe, servings, inPantry, inShop, toCheck, missing };
}

/** Améliore la page d'accueil Entre proches (#pgSocial) façon liste de conversations. */
export function renderSocialHome(core) {
  const list = document.getElementById("v61GroupList");
  const me = core.v61Me?.();
  if (!list || !me || !Array.isArray(me.groups)) return;
  const esc = core.esc;
  list.replaceChildren();
  for (const g of me.groups) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "v66-conv-row";
    const last = g.lastMsg;
    const preview = last
      ? `${last.isAi ? "✨ Ravia IA" : last.pseudo} : ${last.text}`
      : "Aucun message · Lance un sondage dîner ou interpelle @Ravia ✨";
    const countTxt = Number.isFinite(g.memberCount) && g.memberCount > 0
      ? `${g.memberCount} participant${g.memberCount > 1 ? "s" : ""}`
      : "Groupe privé";
    btn.innerHTML = `
      ${raviaAvatarSvg(g.name, { size: 46 })}
      <span class="v66-conv-body">
        <span class="v66-conv-top">
          <strong>${esc(g.name)}</strong>
          <small>${last?.at ? esc(formatShortTime(last.at)) : ""}</small>
        </span>
        <span class="v66-conv-preview">${esc(preview)}</span>
        <span class="v66-conv-meta">${esc(countTxt)}</span>
      </span>
      <span class="v66-conv-chev" aria-hidden="true">›</span>`;
    btn.onclick = () => core.v61OpenGroup?.(g.gid);
    list.append(btn);
  }
}

function renderChatBubbleHtml(m, group, core, allMessages) {
  const esc = core.esc;
  if (m.isSystem || m.pid === "ravia_sys") {
    return `<div class="v66-msg-sys" role="status">${esc(m.text)}</div>`;
  }
  const isAi = !!m.isAi || m.pid === "ravia_ai" || m.cardType === "ai";
  const isMe = !isAi && m.pid === core.v61Me()?.pid;
  const senderMember = !isAi ? (group?.members || []).find(x => x.pid === m.pid) : null;
  const isLeader = !!senderMember?.isLeader;
  const time = new Date(m.at || Date.now()).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

  let replyHtml = "";
  if (m.replyTo) {
    const parent = (allMessages || []).find(x => x.id === m.replyTo);
    if (parent) {
      replyHtml = `<div class="v66-reply-quote"><b>${esc(parent.isAi ? "Ravia IA" : parent.pseudo)}</b><span>${esc(String(parent.text || "").slice(0, 75))}</span></div>`;
    }
  }

  let extra = "";
  if (m.cardType === "shop_alert") {
    extra = `<div class="v65-card-pill">🛒 En magasin : <b>${esc(m.meta?.store || "Courses")}</b> — ajoute vite tes oublis !</div>`;
  } else if (m.cardType === "pantry" && m.meta?.item) {
    extra = `<div class="v65-card-pill">🧺 Frigo · <button type="button" class="v65-mini-btn" data-v65-add-shop="${esc(m.meta.item)}">+ Mettre « ${esc(m.meta.item)} » aux courses</button></div>`;
  } else if (m.cardType === "expense" && m.meta) {
    extra = `<div class="v65-card-pill">🧾 ${Number(m.meta.total || 0).toFixed(2)} € (Alim. : ${Number(m.meta.foodTotal || 0).toFixed(2)} €${m.meta.nonFoodTotal > 0 ? ` · Hors alim. : ${Number(m.meta.nonFoodTotal).toFixed(2)} €` : ""})</div>`;
  } else if (m.cardType === "poll" && Array.isArray(m.meta?.options)) {
    const votes = m.meta.votes || {};
    const totalVotes = Object.keys(votes).length;
    const myVote = votes[core.v61Me()?.pid];
    const confirmed = m.meta.confirmed || null;
    const confirming = !confirmed ? (m.meta.confirming || null) : null;
    const locked = !!(confirmed || confirming);
    const counts = m.meta.options.map((_, idx) => Object.values(votes).filter(v => v === idx).length);
    const topIdx = counts.reduce((best, c, i) => (c > counts[best] ? i : best), 0);

    const optsHtml = m.meta.options.map((opt, idx) => {
      const count = counts[idx];
      const pct = totalVotes ? Math.round((count / totalVotes) * 100) : 0;
      const isWinner = (confirmed && confirmed.optionIndex === idx) || (confirming && confirming.optionIndex === idx);
      return `<button type="button" class="v65-poll-opt${myVote === idx ? " is-picked" : ""}${confirmed && confirmed.optionIndex === idx ? " is-confirmed" : ""}" data-v65-vote="${esc(m.id)}:${idx}"${locked ? " disabled" : ""}>
        <i class="v66-poll-fill" style="width:${pct}%"></i>
        <span>${confirmed && confirmed.optionIndex === idx ? "✅ " : confirming && confirming.optionIndex === idx ? "⏳ " : ""}${esc(opt)}</span><b>${count}</b>
      </button>`;
    }).join("");

    const footerHtml = confirmed
      ? `<div class="v661-poll-confirmed">✅ Retenu par ${esc(confirmed.by)} : <b>${esc(confirmed.optionText)}</b>${confirmed.addedCount > 0 ? ` · ${confirmed.addedCount} article(s) ajouté(s) ou complété(s)` : ""}${confirmed.toVerifyCount > 0 ? ` · ⚠️ ${confirmed.toVerifyCount} ligne(s) à vérifier` : ""}${!confirmed.addedCount && !confirmed.toVerifyCount ? " · ingrédients déjà prêts" : ""}</div>`
      : confirming
        ? `<div class="v663-poll-pending" role="status"><span>⏳ Confirmation en attente (${esc(confirming.by)}) : <b>${esc(confirming.optionText)}</b></span><button type="button" class="btn sec v65-btn-sm" data-v663-resume-poll="${esc(m.id)}:${confirming.optionIndex}">↻ Finaliser</button></div>`
        : `<button type="button" class="btn sec v661-poll-confirm-btn" data-v661-confirm-poll="${esc(m.id)}:${topIdx}">✓ Confirmer « ${esc(m.meta.options[topIdx])} » → courses du foyer</button>`;

    extra = `<div class="v65-poll">${optsHtml}${footerHtml}</div>`;
  }

  const reactEntries = m.reactions ? Object.values(m.reactions) : [];
  const reactCounts = {};
  for (const r of reactEntries) reactCounts[r] = (reactCounts[r] || 0) + 1;
  const reactBadges = Object.entries(reactCounts)
    .map(([k, n]) => `<span class="v66-react-pill">${REACTION_EMOJI[k] || ""}${n > 1 ? ` ${n}` : ""}</span>`)
    .join("");

  const avatar = !isMe ? raviaAvatarSvg(isAi ? "Ravia" : m.pseudo, { isAi, isLeader, size: 32 }) : "";
  const authorHead = isAi
    ? `<header class="v66-msg-head"><strong class="is-ai-name">✨ Ravia IA</strong>${m.serverSigned ? `<span class="v661-verified-ai" title="Réponse générée et vérifiée côté serveur">✓</span>` : ""}${m.askedBy ? `<small>pour ${esc(m.askedBy)}</small>` : ""}<small class="v66-msg-time">${time}</small></header>`
    : isMe
      ? `<header class="v66-msg-head is-me-head"><small class="v66-msg-time">${time}</small></header>`
      : `<header class="v66-msg-head"><strong>${esc(m.pseudo)}${isLeader ? " 👑" : ""}</strong><small class="v66-msg-time">${time}</small></header>`;

  const reportBtn = !isMe
    ? `<button type="button" class="v661-report-btn" data-v661-report="${esc(m.id)}" aria-label="Signaler ce message" title="Signaler">🚩</button>`
    : "";

  return `<div class="v66-msg-row${isMe ? " is-me" : isAi ? " is-ai" : ""}">
    ${avatar}
    <article class="v66-bubble${isMe ? " is-me" : isAi ? " is-ai" : ""}">
      ${authorHead}
      ${replyHtml}
      <p class="v66-msg-txt">${esc(m.text)}</p>
      ${extra}
      ${reactBadges ? `<div class="v66-react-summary">${reactBadges}</div>` : ""}
      <div class="v66-msg-actions">
        ${Object.entries(REACTION_EMOJI).map(([k, em]) => `<button type="button" data-v65-mreact="${esc(m.id)}:${k}" aria-label="${REACTION_LABELS[k]}">${em}</button>`).join("")}
        ${reportBtn}
        <button type="button" class="v66-reply-btn" data-v66-reply="${esc(m.id)}" aria-label="Répondre">↩</button>
      </div>
    </article>
  </div>`;
}

export function mountSocialV2(core) {
  const page = document.getElementById("pgSocialGroup");
  if (!page || document.getElementById("v65SocialHub")) return;

  page.classList.add("v66-social-modern");

  const hub = document.createElement("div");
  hub.id = "v65SocialHub";
  hub.className = "v66-social-hub";
  hub.innerHTML = `
    <section class="v66-grp-hero" id="v66GrpHero">
      <div class="v66-grp-top">
        <div class="v66-grp-id">
          <div id="v66GrpAvatar"></div>
          <div class="v66-grp-titles">
            <h1 id="v66GrpName">Entre proches</h1>
            <small id="v66GrpMeta">Groupe privé · Ravia IA intégrée</small>
          </div>
        </div>
        <div class="v66-grp-top-btns">
          <button type="button" class="v66-icon-btn" id="v66MembersBtn" aria-label="Membres et gestion du groupe" title="Membres & Chef">👥</button>
          <button type="button" class="v66-icon-btn" id="v66RefreshBtn" aria-label="Actualiser le groupe" title="Actualiser">↻</button>
        </div>
      </div>
      <div class="v66-stories-strip" id="v66StoriesStrip" role="list" aria-label="Participants du groupe"></div>
      <nav class="v66-main-tabs" role="tablist" aria-label="Onglets du groupe">
        <button type="button" role="tab" data-v66-tab="chat" aria-selected="true">💬 Chat</button>
        <button type="button" role="tab" data-v66-tab="progress" aria-selected="false">🌱 Avancement</button>
        <button type="button" role="tab" data-v66-tab="foyer" aria-selected="false">🛒 Foyer</button>
        <button type="button" role="tab" data-v66-tab="expense" aria-selected="false">💶 Dépenses</button>
      </nav>
    </section>

    <section class="v66-panel" id="v66PanelChat">
      <div class="v66-chat-shell">
        <div class="v661-feed-wrap">
          <div id="v65ChatFeed" class="v66-chat-feed" aria-live="polite"></div>
          <button type="button" id="v661JumpBottom" class="v661-jump-bottom" hidden>↓ Nouveaux messages</button>
        </div>
        <div id="v66AiTyping" class="v66-ai-typing" hidden>
          ${raviaAvatarSvg("Ravia", { isAi: true, size: 26 })}
          <span>Ravia IA réfléchit</span>
          <i class="v66-dots"><b></b><b></b><b></b></i>
        </div>
        <div id="v661DinnerConfirmBox" class="v661-inline-panel" hidden></div>
        <div id="v661PollComposer" class="v661-inline-panel" hidden></div>
        <div id="v661SendErrorBar" class="v661-send-error" role="alert" hidden>
          <span id="v661SendErrorMsg">Envoi impossible. Ton brouillon est conservé.</span>
          <div class="v661-send-error-btns">
            <button type="button" class="btn v65-btn-sm" id="v661RetrySend">↻ Réessayer</button>
            <button type="button" class="btn sec v65-btn-sm" id="v661DismissSendErr" aria-label="Fermer">✕</button>
          </div>
        </div>
        <div id="v66ReplyBar" class="v66-reply-bar" hidden>
          <span id="v66ReplyText"></span>
          <button type="button" id="v66ReplyCancel" aria-label="Annuler la réponse">✕</button>
        </div>
        <div class="v66-quick-chips">
          <button type="button" class="v66-chip is-ai" id="v66AskRaviaChip">✨ @Ravia</button>
          <button type="button" class="v66-chip" id="v65NewPollBtn">📊 Sondage dîner</button>
          <button type="button" class="v66-chip" id="v65AtStoreBtn">🛒 Au magasin</button>
        </div>
        <form id="v65ChatForm" class="v66-composer">
          <input id="v65ChatInput" maxlength="400" autocomplete="off" placeholder="Message… ou tape « Ravia, … »">
          <button type="submit" id="v661ChatSendBtn" class="v66-send-btn" aria-label="Envoyer">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/></svg>
          </button>
        </form>
      </div>
    </section>

    <section class="v66-panel" id="v66PanelProgress" hidden>
      <div id="v66ProgressBody"></div>
    </section>

    <section class="v66-panel" id="v66PanelFoyer" hidden>
      <div class="v61-social-card v66-card">
        <div class="v65-row-between">
          <h2>Foyer partagé</h2>
          <div class="v65-subtabs" role="tablist">
            <button type="button" role="tab" data-v65-stab="shop" aria-selected="true">🛒 Courses</button>
            <button type="button" role="tab" data-v65-stab="pantry" aria-selected="false">❄️ Frigo</button>
          </div>
        </div>
        <div id="v65SharedBody"></div>
      </div>
    </section>

    <section class="v66-panel" id="v66PanelExpense" hidden>
      <div class="v61-social-card v66-card">
        <h2>Partage de dépenses (Spliit)</h2>
        <div id="v66ExpenseBody"></div>
      </div>
    </section>

    <section class="v61-social-card v66-members-drawer" id="v66MembersPanel" hidden>
      <div class="v65-row-between">
        <h2>👥 Membres & gestion</h2>
        <button type="button" class="v66-icon-btn" id="v66MembersClose" aria-label="Fermer">✕</button>
      </div>
      <div id="v66MembersBody"></div>
    </section>
  `;
  page.prepend(hub);

  let activeTab = "chat";
  let sharedSubTab = "shop";
  let replyToId = null;
  let aiBusy = false;
  let sendingChat = false;
  let lastFailedSend = null;
  let lastBanquetUnlocked = false;
  let lastChatSig = "";
  let lastMsgCount = 0;
  let pollTimer = 0;
  let activeDinnerConfirm = null;
  let dinnerConfirmSeq = 0;

  function sharedListSig(shared) {
    const rev = Number(shared?.rev) || 0;
    const rows = (Array.isArray(shared?.items) ? shared.items : [])
      .filter(x => x && (x.scope === "pantry" || x.scope === "shop"))
      .map(x => `${x.id}|${x.scope}|${x.name || ""}|${x.qty || ""}|${x.done ? 1 : 0}|${x.checkNote || ""}`)
      .sort();
    return `${rev}:${rows.join(";")}`;
  }

  // Polling automatique (toutes les 4,5 s) tant que le groupe est affiché, sans faire sauter la lecture
  function syncPolling() {
    const shouldPoll = core.curPage?.() === "pgSocialGroup" && document.visibilityState === "visible";
    if (shouldPoll && !pollTimer) {
      pollTimer = setInterval(() => {
        if (core.curPage?.() !== "pgSocialGroup" || document.visibilityState !== "visible") {
          syncPolling();
          return;
        }
        if (!navigator.onLine || aiBusy || sendingChat) return;
        const g = core.v61Group();
        if (g?.gid) core.v61ReadGroup?.(false, true);
      }, 4500);
    } else if (!shouldPoll && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = 0;
    }
  }
  document.addEventListener("visibilitychange", syncPolling);

  const setActiveTab = tab => {
    activeTab = tab;
    hub.querySelectorAll("[data-v66-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.v66Tab === tab)));
    document.getElementById("v66PanelChat").hidden = tab !== "chat";
    document.getElementById("v66PanelProgress").hidden = tab !== "progress";
    document.getElementById("v66PanelFoyer").hidden = tab !== "foyer";
    document.getElementById("v66PanelExpense").hidden = tab !== "expense";
    document.getElementById("v66MembersPanel").hidden = true;
    const g = core.v61Group();
    if (g) renderSocialHub(false);
  };

  hub.querySelectorAll("[data-v66-tab]").forEach(b => b.onclick = () => setActiveTab(b.dataset.v66Tab));

  document.getElementById("v66MembersBtn").onclick = () => {
    const panel = document.getElementById("v66MembersPanel");
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      const g = core.v61Group();
      if (g) renderMembersDrawer(g);
      panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  };
  document.getElementById("v66MembersClose").onclick = () => {
    document.getElementById("v66MembersPanel").hidden = true;
  };
  document.getElementById("v66RefreshBtn").onclick = () => {
    core.v61ReadGroup?.(true, false);
    core.toast("Groupe actualisé");
  };

  document.getElementById("v661JumpBottom").onclick = () => {
    const feed = document.getElementById("v65ChatFeed");
    if (feed) feed.scrollTop = feed.scrollHeight;
    document.getElementById("v661JumpBottom").hidden = true;
  };

  const clearReply = () => {
    replyToId = null;
    const bar = document.getElementById("v66ReplyBar");
    if (bar) bar.hidden = true;
  };
  document.getElementById("v66ReplyCancel").onclick = clearReply;

  const hideSendError = () => {
    lastFailedSend = null;
    const bar = document.getElementById("v661SendErrorBar");
    if (bar) bar.hidden = true;
  };
  const showSendError = (msg, retryPayload) => {
    lastFailedSend = retryPayload;
    const bar = document.getElementById("v661SendErrorBar");
    const txt = document.getElementById("v661SendErrorMsg");
    if (txt) txt.textContent = `${msg} Ton brouillon est conservé.`;
    if (bar) bar.hidden = false;
  };
  document.getElementById("v661DismissSendErr").onclick = hideSendError;
  document.getElementById("v661RetrySend").onclick = async () => {
    if (!lastFailedSend || sendingChat) return;
    const retry = lastFailedSend;
    await submitChatText(retry.gid, retry.text, retry.replyTo);
  };

  document.getElementById("v66AskRaviaChip").onclick = () => {
    const inp = document.getElementById("v65ChatInput");
    if (!inp) return;
    if (!/^@?ravia\b/i.test(inp.value.trim())) {
      inp.value = "@Ravia " + inp.value.trim();
    }
    inp.focus();
  };

  async function runSharedOp(gid, op) {
    const S = core.getS();
    enqueueSharedOp(S, core, gid, op);
    if (!navigator.onLine) {
      core.toast("Enregistré hors-ligne (synchro dès reconnexion)");
      return { ok: false, queued: true, message: "Enregistré hors-ligne : sera synchronisé dès la reconnexion." };
    }
    const res = await flushSharedOps(S, core, gid);
    if (res?.ok) {
      const g = core.v61Group();
      if (g && g.gid === gid) {
        g.shared = { rev: res.rev, items: res.items, expensesSummary: res.expensesSummary };
        renderSocialHub(false);
      }
      core.toast("Foyer synchronisé ✓");
      return { ok: true, res };
    }
    core.toast("Envoi impossible pour le moment (en attente de synchro).");
    return { ok: false, queued: true, message: "Le serveur n'a pas confirmé la synchronisation." };
  }

  async function postChat(gid, payload) {
    const clean = sanitizeForGroupChatClient(payload.text || "", 400);
    if (!clean.text) { core.toast("Message vide"); return { ok: false, message: "Message vide." }; }
    const meta = payload.meta && typeof payload.meta === "object" ? { ...payload.meta } : undefined;
    let redacted = clean.redacted;
    if (meta?.store) {
      const cs = sanitizeForGroupChatClient(meta.store, 60);
      meta.store = cs.text;
      if (cs.redacted) redacted = true;
    }
    if (Array.isArray(meta?.options)) {
      meta.options = meta.options.map(o => {
        const co = sanitizeForGroupChatClient(o, 52);
        if (co.redacted) redacted = true;
        return co.text;
      }).filter(Boolean);
    }
    try {
      const res = await core.v61Api({ action: "chat_post", gid, ...payload, ...(meta ? { meta } : {}), text: clean.text });
      if (res?.ok) {
        const g = core.v61Group();
        if (g && g.gid === gid) {
          g.chat = g.chat || { count: 0, messages: [] };
          g.chat.messages = [...(g.chat.messages || []), res.message].slice(-60);
          renderSocialHub(true);
        }
        awardEthicalXp(core.getS(), core, "help_close");
        if (redacted) core.toast("Données calories/poids masquées par sécurité 🔒");
        return { ok: true, message: "Envoyé au groupe ✓", res };
      }
      const errMsg = res?.error?.message || "Le serveur n'a pas confirmé l'envoi.";
      core.toast(errMsg);
      return { ok: false, message: errMsg };
    } catch (err) {
      const errMsg = err?.message || "Envoi impossible pour le moment.";
      core.toast(errMsg);
      return { ok: false, message: errMsg };
    }
  }

  /** Consentement explicite avant le premier @Ravia dans un groupe (explique ce qui part à l'IA). */
  function ensureSocialAiConsent() {
    const S = core.getS();
    if (S?.socialAiConsent === true) return Promise.resolve(true);
    const dlg = document.getElementById("v661SocialAiDialog");
    if (!dlg) {
      const ok = window.confirm(
        "Utiliser @Ravia dans les groupes Entre proches ?\n\n" +
        "Les messages récents du groupe, les pseudos des participants et la liste/frigo partagés du foyer sont transmis au service d’IA de Ravia pour répondre.\n\n" +
        "Ton journal privé, ton poids et tes calories ne sont jamais envoyés."
      );
      if (ok) { S.socialAiConsent = true; core.saveNow(); }
      return Promise.resolve(ok);
    }
    return new Promise(resolve => {
      const finish = (accepted, fromPop = false) => {
        if (dlg.open) dlg.close();
        if (!fromPop) core.syncHistory?.();
        if (accepted) { S.socialAiConsent = true; core.saveNow(); }
        resolve(accepted);
      };
      document.getElementById("v661SocialAiNo").onclick = () => finish(false, false);
      document.getElementById("v661SocialAiYes").onclick = () => finish(true, false);
      dlg.oncancel = e => { e.preventDefault?.(); finish(false, true); };
      if (!dlg.open) { dlg.showModal(); core.syncHistory?.(); }
      document.getElementById("v661SocialAiNo")?.focus({ preventScroll: true });
    });
  }

  /** Appelle Ravia IA côté serveur (`chat_ask_ai`) — signature garantie par le serveur, 100 % Cloison de Verre. */
  async function askRaviaInGroup(group, userPrompt, replyMsgId) {
    if (aiBusy || !group?.gid) return;
    if (!navigator.onLine) {
      core.toast("Connexion requise pour interroger Ravia IA dans le groupe.");
      return;
    }
    if (typeof core.requestAiNotice === "function" && !core.getS()?.aiNoticeSeen) {
      const ok = await core.requestAiNotice();
      if (!ok) return;
    }
    const socialConsent = await ensureSocialAiConsent();
    if (!socialConsent) {
      core.toast("@Ravia annulé : rien n’a été envoyé à l’IA.");
      return;
    }
    aiBusy = true;
    const typing = document.getElementById("v66AiTyping");
    if (typing) typing.hidden = false;
    const feed = document.getElementById("v65ChatFeed");
    if (feed) feed.scrollTop = feed.scrollHeight;

    try {
      const res = await core.v61Api({
        action: "chat_ask_ai",
        gid: group.gid,
        prompt: String(userPrompt || "").slice(0, 280),
        ...(replyMsgId ? { replyTo: replyMsgId } : {}),
      });
      if (res?.ok && res.message) {
        const cur = core.v61Group();
        if (cur && cur.gid === group.gid) {
          cur.chat = cur.chat || { count: 0, messages: [] };
          cur.chat.messages = [...(cur.chat.messages || []), res.message].slice(-60);
          renderSocialHub(true);
        }
      }
    } catch (err) {
      core.toast(err?.message || "Ravia IA est indisponible pour le moment.");
    } finally {
      aiBusy = false;
      if (typing) typing.hidden = true;
    }
  }

  /** Envoi d'un message texte en conservant le brouillon et la réponse citée si le serveur échoue. */
  async function submitChatText(gid, txt, curReply) {
    if (sendingChat || !gid || !txt) return;
    sendingChat = true;
    const sendBtn = document.getElementById("v661ChatSendBtn");
    const inp = document.getElementById("v65ChatInput");
    if (sendBtn) sendBtn.disabled = true;
    hideSendError();
    try {
      const posted = await postChat(gid, { cardType: "text", text: txt, ...(curReply ? { replyTo: curReply } : {}) });
      if (posted?.ok) {
        if (inp) inp.value = "";
        clearReply();
        if (isMentioningRavia(txt)) {
          const g = core.v61Group();
          if (g?.gid === gid) void askRaviaInGroup(g, txt, posted.res?.message?.id);
        }
      } else {
        // Brouillon strictement conservé + bouton Réessayer
        if (inp && !inp.value.trim()) inp.value = txt;
        showSendError(posted?.message || "Envoi impossible.", { gid, text: txt, replyTo: curReply });
      }
    } finally {
      sendingChat = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  /** Panneau inline de création de sondage dîner (choix rapide dans le catalogue RECIPES ou plats libres). */
  function openPollComposer(group) {
    const box = document.getElementById("v661PollComposer");
    if (!box || !group) return;
    const esc = core.esc;
    const dinners = (core.RECIPES || []).filter(r => (r.moments || []).includes("dinner")).slice(0, 14);
    const defaults = dinners.slice(0, 3);
    box.hidden = false;
    box.innerHTML = `
      <div class="v65-row-between">
        <strong>📊 Sondage dîner du foyer</strong>
        <button type="button" class="v66-icon-btn" id="v661PollClose" aria-label="Fermer">✕</button>
      </div>
      <form id="v661PollForm" class="v661-poll-form">
        <input id="v661PollQ" maxlength="90" value="On mange quoi ce soir ?" placeholder="Question du sondage" required>
        <div class="v661-poll-inputs">
          ${[0, 1, 2].map(i => `<div class="v661-poll-opt-row">
            <input class="v661-poll-opt-in" data-opt-idx="${i}" maxlength="52" value="${esc(defaults[i]?.name || "")}" data-recipe-id="${esc(defaults[i]?.id || "")}" placeholder="Option ${i + 1}${i < 2 ? " (requis)" : " (facultatif)"}">
          </div>`).join("")}
        </div>
        ${dinners.length ? `<div class="v661-recipe-picks">
          <small>Piocher une recette Ravia (pour détecter automatiquement les ingrédients manquants) :</small>
          <div class="v66-quick-chips">${dinners.slice(0, 8).map(r => `<button type="button" class="v66-chip" data-v661-rec-pick="${esc(r.id)}">+ ${esc(r.name)}</button>`).join("")}</div>
        </div>` : ""}
        <div class="v66-inline-btns">
          <button type="submit" class="btn v65-btn-sm">Publier le sondage</button>
          <button type="button" class="btn sec v65-btn-sm" id="v661PollCancel">Annuler</button>
        </div>
      </form>`;

    const closeBox = () => { box.hidden = true; box.innerHTML = ""; };
    document.getElementById("v661PollClose").onclick = closeBox;
    document.getElementById("v661PollCancel").onclick = closeBox;
    const optInputs = [...box.querySelectorAll(".v661-poll-opt-in")];
    optInputs.forEach(inp => inp.addEventListener("input", () => { delete inp.dataset.recipeId; }));

    box.querySelectorAll("[data-v661-rec-pick]").forEach(btn => btn.onclick = () => {
      const rec = dinners.find(r => r.id === btn.dataset.v661RecPick);
      if (!rec) return;
      const slot = optInputs.find(x => !x.value.trim()) || optInputs[optInputs.length - 1];
      slot.value = rec.name;
      slot.dataset.recipeId = rec.id;
    });

    document.getElementById("v661PollForm").onsubmit = async e => {
      e.preventDefault();
      const q = document.getElementById("v661PollQ").value.trim() || "On mange quoi ce soir ?";
      const filled = optInputs.map(x => ({ name: x.value.trim(), id: x.dataset.recipeId || "" })).filter(x => x.name);
      if (filled.length < 2) { core.toast("Saisis au moins 2 choix."); return; }
      const res = await postChat(group.gid, {
        cardType: "poll",
        text: q,
        meta: { options: filled.map(x => x.name), recipeIds: filled.map(x => x.id) },
      });
      if (res?.ok) closeBox();
    };
  }

  /** Parcours phare : Confirmer un plat voté → conserve les choix décochés, ne signale que ce qui change,
   *  et gère les contenants sans contenance connue (« 1 boîte ») sans jamais les ignorer silencieusement. */
  function openConfirmDinnerBox(groupArg, msgArg, defaultOptIdx = 0) {
    const box = document.getElementById("v661DinnerConfirmBox");
    const liveInitial = core.v61Group() || groupArg;
    const mid = msgArg?.id;
    const liveMsgInit = (liveInitial?.chat?.messages || []).find(x => x && x.id === mid) || msgArg;
    if (!box || !liveInitial?.gid || !liveMsgInit?.meta?.options?.length) return;

    const gid = liveInitial.gid;
    const esc = core.esc;
    const seq = ++dinnerConfirmSeq;
    const options = liveMsgInit.meta.options;
    const recipeIds = Array.isArray(liveMsgInit.meta.recipeIds) ? liveMsgInit.meta.recipeIds : [];
    let selectedIdx = Math.max(0, Math.min(options.length - 1, defaultOptIdx));
    let servingsOverride = null;
    let previewRev = Number(liveInitial.shared?.rev) || 0;
    let previewSig = sharedListSig(liveInitial.shared);
    let staleBannerText = "";
    let refreshingShared = false;

    // Préservation des choix utilisateur sur toute la durée d'ouverture de l'aperçu (jamais écrasés au recalcul)
    const userChoices = new Map();       // normFr(name) -> boolean
    const capacityOverrides = new Map(); // targetShopId -> raw capacity string ("400 g", "200 g"…)
    let freeMissingDraft = "";
    let prevDiffMap = null;
    let changedKeys = new Set();

    const getLiveGroup = () => {
      const g = core.v61Group();
      return (g && g.gid === gid) ? g : liveInitial;
    };

    const buildDiffMap = diff => {
      const m = new Map();
      for (const it of diff.inPantry || []) m.set(normFr(it.name), { bucket: "inPantry", name: it.name, sig: `p|${it.haveLabel}|${it.needLabel}` });
      for (const it of diff.inShop || []) m.set(normFr(it.name), { bucket: "inShop", name: it.name, sig: `s|${it.haveLabel}|${it.needLabel}` });
      for (const it of diff.toCheck || []) m.set(normFr(it.name), { bucket: "toCheck", name: it.name, sig: `c|${it.reason}|${it.addQty}|${it.detail}` });
      for (const it of diff.missing || []) m.set(normFr(it.name), { bucket: "missing", name: it.name, sig: `m|${it.addQty}|${it.needLabel}` });
      return m;
    };

    const closeBox = () => {
      if (activeDinnerConfirm?.seq === seq) activeDinnerConfirm = null;
      box.hidden = true;
      box.innerHTML = "";
    };

    const draw = ({ detectChanges = false, fallbackBanner = "" } = {}) => {
      const liveGroup = getLiveGroup();
      if (!liveGroup) { closeBox(); return; }
      previewRev = Number(liveGroup.shared?.rev) || 0;
      previewSig = sharedListSig(liveGroup.shared);

      const chosenName = options[selectedIdx];
      const chosenRecId = recipeIds[selectedIdx] || "";
      const diff = computeDinnerPollMissing(chosenName, chosenRecId, liveGroup, core, servingsOverride, capacityOverrides);

      const curDiffMap = buildDiffMap(diff);
      if (detectChanges && prevDiffMap) {
        const nextChanged = new Set();
        const changedNames = [];
        for (const [k, curEntry] of curDiffMap.entries()) {
          const prevEntry = prevDiffMap.get(k);
          if (!prevEntry || prevEntry.sig !== curEntry.sig) {
            nextChanged.add(k);
            changedNames.push(curEntry.name);
          }
        }
        changedKeys = nextChanged;
        if (changedNames.length) {
          staleBannerText = `🔄 Mis à jour depuis la liste du foyer : ${changedNames.join(", ")} (tes autres choix sont conservés).`;
        } else if (fallbackBanner) {
          staleBannerText = fallbackBanner;
        }
      } else if (!detectChanges) {
        changedKeys = new Set();
      }
      prevDiffMap = curDiffMap;

      const badgeFor = name => changedKeys.has(normFr(name)) ? `<span class="v665-changed-badge">Modifié</span>` : "";
      const isCheckedFor = name => {
        const k = normFr(name);
        return userChoices.has(k) ? userChoices.get(k) : true;
      };

      const pantryHtml = diff.inPantry.length
        ? `<div class="v661-ing-group"><small>✅ Déjà au frigo du foyer (quantité suffisante) :</small><div class="v661-ing-chips">${diff.inPantry.map(it => `<span class="v661-chip-ok${changedKeys.has(normFr(it.name)) ? " v665-changed" : ""}">${esc(it.name)}${it.haveLabel ? ` (${esc(it.haveLabel)} / ${esc(it.needLabel)})` : ""} ${badgeFor(it.name)}</span>`).join("")}</div></div>`
        : "";
      const shopHtml = diff.inShop.length
        ? `<div class="v661-ing-group"><small>🛒 Déjà couvert par les courses du foyer :</small><div class="v661-ing-chips">${diff.inShop.map(it => `<span class="v661-chip-soft${changedKeys.has(normFr(it.name)) ? " v665-changed" : ""}">${esc(it.name)}${it.haveLabel ? ` (${esc(it.haveLabel)} / ${esc(it.needLabel)})` : ""} ${badgeFor(it.name)}</span>`).join("")}</div></div>`
        : "";
      const toCheckHtml = diff.toCheck.length
        ? `<div class="v661-ing-group v662-check-group"><small>⚠️ À vérifier (frigo / courses — coché par prudence) :</small><div class="v661-missing-checks">${diff.toCheck.map((it, i) => {
            const k = normFr(it.name);
            const checkedAttr = isCheckedFor(it.name) ? " checked" : "";
            const chCls = changedKeys.has(k) ? " v665-changed" : "";
            const capVal = it.targetShopId ? (capacityOverrides.get(it.targetShopId) || "") : "";
            const capBlock = it.needsCapacity && it.targetShopId
              ? `<div class="v665-cap-box">
                  <div class="v665-cap-row">
                    <input type="text" class="v665-cap-in" data-v665-cap-id="${esc(it.targetShopId)}" value="${esc(capVal)}" maxlength="32" placeholder="Contenance connue (ex. ${esc(it.needLabel || "400 g")})" aria-label="Contenance connue pour ${esc(it.name)}">
                    <button type="button" class="btn sec v65-btn-sm v665-cap-apply" data-v665-cap-apply="${esc(it.targetShopId)}">OK</button>
                  </div>
                  <small class="v665-cap-hint">${capVal ? "Contenance prise en compte : la ligne sur les courses sera mise à jour." : `Sans contenance saisie : la ligne « ${esc(it.existingQtyLabel || it.name)} » sera marquée « à vérifier · ${esc(it.needLabel || it.addQty)} requis » sur les courses du foyer.`}</small>
                </div>`
              : "";
            return `<div class="v665-check-wrap${chCls}">
              <label class="v662-check-row"><input type="checkbox" data-v661-miss="chk_${i}" data-ing-key="${esc(k)}" value="${esc(it.name)}" data-qty="${esc(it.addQty || "")}" data-need-qty="${esc(it.needLabel || it.addQty || "")}" data-shop-id="${esc(it.targetShopId || "")}" data-cap="${esc(capVal)}"${checkedAttr}><span><strong>${esc(it.name)} ${badgeFor(it.name)}</strong><small>${esc(it.detail)}</small></span></label>
              ${capBlock}
            </div>`;
          }).join("")}</div></div>`
        : "";
      const missingHtml = diff.missing.length
        ? `<div class="v661-ing-group"><small>➕ Manquants à ajouter aux courses du foyer :</small><div class="v661-missing-checks">${diff.missing.map((it, i) => {
            const k = normFr(it.name);
            const checkedAttr = isCheckedFor(it.name) ? " checked" : "";
            const chCls = changedKeys.has(k) ? " v665-changed" : "";
            return `<label class="${chCls.trim()}"><input type="checkbox" data-v661-miss="mis_${i}" data-ing-key="${esc(k)}" value="${esc(it.name)}" data-qty="${esc(it.addQty || "")}" data-need-qty="${esc(it.needLabel || it.addQty || "")}"${checkedAttr}><span>${esc(it.name)}${it.needLabel ? ` <small>(${esc(it.needLabel)})</small>` : ""} ${badgeFor(it.name)}</span></label>`;
          }).join("")}</div></div>`
        : (!diff.toCheck.length && diff.recipe)
          ? `<p class="v65-muted" style="margin:4px 0">🎉 Tous les ingrédients essentiels sont déjà au frigo en quantité suffisante ou sur les courses du foyer !</p>`
          : !diff.recipe
            ? `<label class="v661-free-ing"><span>Ingrédients manquants à ajouter aux courses du foyer (séparés par des virgules, facultatif)</span><input id="v661FreeMissing" maxlength="180" value="${esc(freeMissingDraft)}" placeholder="Ex. poulet, crème, brocoli"></label>`
            : "";

      const servingsCtrl = diff.recipe
        ? `<label class="v66-ch-pick">Portions prévues
            <select id="v662ConfirmServings">${[1,2,3,4,5,6,8,10,12].map(n => `<option value="${n}"${n === diff.servings ? " selected" : ""}>${n} portion${n > 1 ? "s" : ""}</option>`).join("")}</select>
          </label>`
        : "";

      box.hidden = false;
      box.innerHTML = `
        <div class="v65-row-between">
          <strong>🍽️ Confirmer le dîner du foyer</strong>
          <button type="button" class="v66-icon-btn" id="v661ConfirmClose" aria-label="Fermer">✕</button>
        </div>
        ${staleBannerText ? `<p class="v664-confirm-stale" role="status">${esc(staleBannerText)}</p>` : ""}
        ${refreshingShared ? `<p class="v65-muted" style="margin:0;font-size:11.5px">Actualisation des courses et du frigo du foyer…</p>` : ""}
        ${options.length > 1 ? `<label class="v66-ch-pick">Plat retenu
          <select id="v661ConfirmChoice">${options.map((o, i) => `<option value="${i}"${i === selectedIdx ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>
        </label>` : `<p style="margin:0;font-weight:750">${esc(chosenName)}</p>`}
        ${servingsCtrl}
        ${pantryHtml}
        ${shopHtml}
        ${toCheckHtml}
        ${missingHtml}
        <p id="v662ConfirmErr" class="v662-confirm-err" role="alert" hidden></p>
        <div class="v66-inline-btns">
          <button type="button" class="btn v65-btn-sm" id="v661ConfirmApply"${refreshingShared ? " disabled" : ""}>${refreshingShared ? "Vérification…" : "✓ Confirmer et ajouter les manquants"}</button>
          <button type="button" class="btn sec v65-btn-sm" id="v661ConfirmCancel">Annuler</button>
        </div>`;

      document.getElementById("v661ConfirmClose").onclick = closeBox;
      document.getElementById("v661ConfirmCancel").onclick = closeBox;

      // Mémoriser immédiatement chaque coche/décoche utilisateur
      box.querySelectorAll("[data-v661-miss]").forEach(cb => {
        cb.addEventListener("change", () => {
          if (cb.dataset.ingKey) userChoices.set(cb.dataset.ingKey, cb.checked);
        });
      });
      document.getElementById("v661FreeMissing")?.addEventListener("input", e => {
        freeMissingDraft = e.target.value;
      });

      // Saisie de contenance connue pour les lignes « 1 boîte » / unité différente
      const commitCap = shopId => {
        const inp = box.querySelector(`[data-v665-cap-id="${CSS.escape(shopId)}"]`);
        if (!inp) return;
        const val = inp.value.trim();
        if (!val) {
          capacityOverrides.delete(shopId);
          draw({ detectChanges: false });
          return;
        }
        if (!parseMeasureStr(val, core)) {
          core.toast("Indique une contenance avec unité (ex. 400 g, 500 ml, 1 kg).");
          return;
        }
        capacityOverrides.set(shopId, val);
        draw({ detectChanges: false });
      };
      box.querySelectorAll("[data-v665-cap-apply]").forEach(b => {
        b.onclick = () => commitCap(b.dataset.v665CapApply);
      });
      box.querySelectorAll("[data-v665-cap-id]").forEach(inp => {
        inp.addEventListener("keydown", e => {
          if (e.key === "Enter") { e.preventDefault(); commitCap(inp.dataset.v665CapId); }
        });
      });

      document.getElementById("v661ConfirmChoice")?.addEventListener("change", e => {
        selectedIdx = Number(e.target.value) || 0;
        servingsOverride = null;
        userChoices.clear();
        capacityOverrides.clear();
        prevDiffMap = null;
        staleBannerText = "";
        draw({ detectChanges: false });
      });
      document.getElementById("v662ConfirmServings")?.addEventListener("change", e => {
        servingsOverride = Number(e.target.value) || null;
        staleBannerText = "";
        draw({ detectChanges: false });
      });

      document.getElementById("v661ConfirmApply").onclick = async btnEv => {
        const btn = btnEv.currentTarget;
        const errEl = document.getElementById("v662ConfirmErr");
        if (btn.disabled) return;

        // Enregistrer toute contenance en cours de frappe avant soumission
        box.querySelectorAll("[data-v665-cap-id]").forEach(inp => {
          const v = inp.value.trim();
          if (v && parseMeasureStr(v, core)) capacityOverrides.set(inp.dataset.v665CapId, v);
        });

        // Vérification locale avant envoi : si la liste a changé entre-temps, recalculer en gardant les choix utilisateur
        const curG = getLiveGroup();
        if (curG && sharedListSig(curG.shared) !== previewSig) {
          draw({
            detectChanges: true,
            fallbackBanner: "🔄 La liste ou le frigo du foyer a changé : vérifie les quantités puis confirme (tes choix sont conservés).",
          });
          core.toast("Quantités mises à jour : vérifie avant de confirmer.");
          return;
        }

        btn.disabled = true;
        btn.textContent = "Confirmation…";
        if (errEl) { errEl.hidden = true; errEl.textContent = ""; }

        let items = [];
        if (diff.recipe) {
          items = [...box.querySelectorAll("[data-v661-miss]:checked")].map(el => {
            const shopId = el.dataset.shopId || "";
            const cap = shopId ? (capacityOverrides.get(shopId) || el.dataset.cap || "") : "";
            return {
              name: el.value,
              qty: el.dataset.qty || "",
              needQty: el.dataset.needQty || el.dataset.qty || "",
              food: !isNonFoodItem(el.value),
              ...(shopId ? { targetShopId: shopId } : {}),
              ...(cap ? { resolvedCapacity: cap } : {}),
            };
          }).filter(x => x.name);
        } else {
          const free = document.getElementById("v661FreeMissing")?.value || "";
          items = free.split(/[,;]+/).map(x => x.trim()).filter(Boolean).map(raw => {
            const p = typeof core.parseStockItem === "function" ? core.parseStockItem(raw) : null;
            const name = p?.name || raw;
            return { name, qty: p?.qty || "", needQty: p?.qty || "", food: !isNonFoodItem(name) };
          });
        }

        // Opération unique atomique et idempotente côté serveur avec contrôle anti-TOCTOU (expectedSharedRev)
        try {
          const confRes = await core.v61Api({
            action: "chat_confirm_poll",
            gid,
            mid,
            optionIndex: selectedIdx,
            expectedSharedRev: previewRev,
            items,
          });
          if (confRes?.ok && confRes.staleShared) {
            const gNow = getLiveGroup();
            if (gNow) {
              if (confRes.shared) gNow.shared = confRes.shared;
              if (Array.isArray(confRes.messages)) gNow.chat.messages = confRes.messages;
            }
            draw({
              detectChanges: true,
              fallbackBanner: "🔄 La liste ou le frigo du foyer a changé entre-temps : rien n’a été ajouté. Vérifie le nouveau calcul ci-dessous puis confirme.",
            });
            core.toast("Liste mise à jour : tes choix sont conservés, vérifie avant de confirmer.");
            return;
          }
          if (confRes?.ok) {
            const gNow = getLiveGroup();
            if (gNow) {
              if (confRes.shared) gNow.shared = confRes.shared;
              if (Array.isArray(confRes.messages)) gNow.chat.messages = confRes.messages;
            }
            closeBox();
            renderSocialHub(true);
            const nAdd = Number(confRes.addedCount) || 0;
            const nChk = Number(confRes.toVerifyCount) || 0;
            const summaryParts = [];
            if (nAdd > 0) summaryParts.push(`${nAdd} ingrédient${nAdd > 1 ? "s ajoutés ou complétés" : " ajouté ou complété"}`);
            if (nChk > 0) summaryParts.push(`${nChk} ligne${nChk > 1 ? "s marquées à vérifier" : " marquée à vérifier"}`);
            core.toast(summaryParts.length
              ? `Dîner confirmé · ${summaryParts.join(" · ")} ✓`
              : "Dîner confirmé · aucun ingrédient manquant à ajouter ✓");
            return;
          }
          throw new Error(confRes?.error?.message || "Le serveur n’a pas confirmé l’opération.");
        } catch (err) {
          const errMsg = err?.message || "Coupure réseau : appuie sur Réessayer (aucun doublon ne sera créé).";
          if (errEl) { errEl.textContent = errMsg; errEl.hidden = false; }
          core.toast(errMsg);
          btn.disabled = false;
          btn.textContent = "↻ Réessayer";
        }
      };
    };

    activeDinnerConfirm = {
      seq,
      gid,
      mid,
      onGroupUpdate(nextGroup) {
        if (!nextGroup || nextGroup.gid !== gid || box.hidden) { closeBox(); return; }
        const curPoll = (nextGroup.chat?.messages || []).find(x => x && x.id === mid);
        if (!curPoll || curPoll.meta?.confirmed || curPoll.meta?.confirming) {
          closeBox();
          return;
        }
        const nextSig = sharedListSig(nextGroup.shared);
        if (nextSig !== previewSig) {
          draw({
            detectChanges: true,
            fallbackBanner: "🔄 La liste ou le frigo du foyer a changé : vérifie les quantités puis confirme (tes choix sont conservés).",
          });
        }
      },
    };

    if (navigator.onLine) refreshingShared = true;
    draw({ detectChanges: false });
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });

    if (navigator.onLine) {
      core.v61Api({ action: "shared_get", gid }).then(res => {
        if (activeDinnerConfirm?.seq !== seq) return;
        refreshingShared = false;
        const gNow = getLiveGroup();
        let changed = false;
        if (res?.ok && gNow) {
          const freshShared = { rev: res.rev || 0, items: res.items || [], expensesSummary: res.expensesSummary };
          changed = sharedListSig(freshShared) !== previewSig;
          gNow.shared = freshShared;
        }
        draw({ detectChanges: changed });
      }).catch(() => {
        if (activeDinnerConfirm?.seq !== seq) return;
        refreshingShared = false;
        draw({ detectChanges: false });
      });
    }
  }

  function renderMembersDrawer(group) {
    const body = document.getElementById("v66MembersBody");
    if (!body || !group) return;
    const esc = core.esc;
    const members = Array.isArray(group.members) ? group.members : [];
    const amLeader = !!group.amLeader;
    const myMember = members.find(m => m.me);

    body.innerHTML = `
      ${group.code ? `<div class="v66-invite-pill">
        <div><small>Code d’invitation</small><strong>${esc(group.code)}</strong></div>
        <div class="v66-inline-btns">
          <button type="button" class="btn sec v65-btn-sm" id="v66CopyCode">Copier</button>
          <button type="button" class="btn sec v65-btn-sm" id="v66ShareCode">Partager</button>
        </div>
      </div>` : ""}
      <p class="v65-muted">${amLeader ? "👑 Tu es chef du groupe : tu peux nommer un autre chef ou exclure un membre." : "Seul le chef du groupe (👑) peut transférer la direction ou exclure un membre."} Si un membre quitte le groupe, est exclu ou supprime son profil, ses messages et votes dans ce groupe sont supprimés.</p>
      <ul class="v66-member-manage-list">
        ${members.map(m => `
          <li class="v66-member-manage-row">
            ${raviaAvatarSvg(m.pseudo, { isLeader: m.isLeader, size: 36 })}
            <div class="v66-mm-info">
              <strong>${esc(m.pseudo)}${m.me ? " (toi)" : ""}</strong>
              <small>${m.isLeader ? "👑 Chef du groupe" : "Membre"}${m.paused ? " · En pause" : ""}</small>
            </div>
            ${amLeader && !m.me ? `<div class="v66-mm-actions">
              <button type="button" class="btn sec v65-btn-sm" data-v66-promote="${esc(m.pid)}" title="Nommer chef du groupe">👑 Chef</button>
              <button type="button" class="btn sec v65-btn-sm v66-btn-kick" data-v66-kick="${esc(m.pid)}">Exclure</button>
            </div>` : ""}
          </li>`).join("")}
      </ul>
      <div class="v66-member-footer-actions">
        <button type="button" class="btn sec v65-btn-sm" id="v66TogglePause">${myMember?.paused ? "▶ Reprendre ma participation" : "⏸ Mettre en pause"}</button>
        <button type="button" class="btn sec v65-btn-sm" id="v66ToggleMute">${group.myMuted ? "🔔 Réactiver notifs" : "🔕 Couper notifs"}</button>
        <button type="button" class="btn sec v65-btn-sm v66-btn-kick" id="v66LeaveBtn">Quitter le groupe</button>
      </div>`;

    document.getElementById("v66CopyCode")?.addEventListener("click", () => document.getElementById("v61Copy")?.click());
    document.getElementById("v66ShareCode")?.addEventListener("click", () => document.getElementById("v61Share")?.click());
    document.getElementById("v66TogglePause")?.addEventListener("click", () => document.getElementById("v61GroupPause")?.click());
    document.getElementById("v66ToggleMute")?.addEventListener("click", () => document.getElementById("v61GroupMute")?.click());
    document.getElementById("v66LeaveBtn")?.addEventListener("click", () => document.getElementById("v61GroupLeave")?.click());

    body.querySelectorAll("[data-v66-promote]").forEach(b => b.onclick = async () => {
      const targetPid = b.dataset.v66Promote;
      const target = members.find(m => m.pid === targetPid);
      if (!target || !window.confirm(`Nommer « ${target.pseudo} » chef du groupe ? Tu deviendras membre classique.`)) return;
      b.disabled = true;
      try {
        const res = await core.v61Api({ action: "transfer_leader", gid: group.gid, targetPid });
        if (res?.ok) {
          core.toast(`👑 ${target.pseudo} est maintenant chef du groupe`);
          await core.v61ReadGroup?.(false);
        }
      } catch (err) {
        core.toast(err?.message || "Impossible de transférer le rôle.");
        b.disabled = false;
      }
    });

    body.querySelectorAll("[data-v66-kick]").forEach(b => b.onclick = async () => {
      const targetPid = b.dataset.v66Kick;
      const target = members.find(m => m.pid === targetPid);
      if (!target || !window.confirm(`Exclure « ${target.pseudo} » du groupe « ${group.name} » ? Ses messages et votes dans ce groupe seront supprimés.`)) return;
      b.disabled = true;
      try {
        const res = await core.v61Api({ action: "kick_member", gid: group.gid, targetPid });
        if (res?.ok) {
          core.toast(`${target.pseudo} a été retiré du groupe`);
          await core.v61ReadGroup?.(false);
        }
      } catch (err) {
        core.toast(err?.message || "Impossible d'exclure ce membre.");
        b.disabled = false;
      }
    });
  }

  function renderProgressTab(group) {
    const body = document.getElementById("v66ProgressBody");
    if (!body || !group) return;
    if (body.contains(document.activeElement) && ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
    const esc = core.esc;
    const S = core.getS();
    const calm = !!S.bocoRpg?.calmMode;
    const members = Array.isArray(group.members) ? group.members : [];
    const ch = group.challenge || { type: "regularite", progress: 0, target: 1, done: false };
    const chPct = Math.min(100, Math.round(((Number(ch.progress) || 0) / Math.max(1, Number(ch.target) || 1)) * 100));
    const banquet = group.banquet || { avgPct: 0, targetPct: 80, unlocked: false };

    if (banquet.unlocked && !lastBanquetUnlocked) {
      lastBanquetUnlocked = true;
      launchBanquetConfetti(S);
      core.toast("🎉 Banquet Coopératif d'équipe débloqué !");
    }

    const memberCards = members.map((m, i) => {
      const th = m.todayHabits || { meals: 0, water: 0, veg: 0, steps: 0, saved: 0 };
      const ws = m.weekStats || { validDays: 0, meals: 0, water: 0, veg: 0, saved: 0, steps: 0 };
      const mealsPct = Math.min(100, Math.round((th.meals / 3) * 100));
      const waterPct = Math.min(100, Math.round((th.water / 6) * 100));
      const vegPct = Math.min(100, Math.round((th.veg / 3) * 100));
      const antiGaspiPct = Math.min(100, Math.round(((ws.saved || 0) / 3) * 100));
      const statusPill = m.paused
        ? `<span class="v66-status-pill is-muted">⏸ En pause</span>`
        : m.todayValid
          ? `<span class="v66-status-pill is-ok">✓ Journée validée</span>`
          : `<span class="v66-status-pill">En cours aujourd’hui</span>`;

      const pactHtml = m.pact
        ? `<div class="v66-member-pact">
            <div class="v65-row-between"><span>🎯 ${esc(m.pact.title)}</span><strong class="tnum">${m.pact.pct} %</strong></div>
            <div class="v66-meter-bar"><i style="width:${m.pact.pct}%"></i></div>
          </div>`
        : "";

      let reactRow = "";
      if (m.me) {
        const rec = Object.entries(REACTION_EMOJI)
          .filter(([k]) => Number(m.reactions?.[k]) > 0)
          .map(([k, em]) => `${em} ${m.reactions[k]}`);
        reactRow = rec.length ? `<div class="v66-received-reacts">Reçu aujourd’hui : ${rec.join(" · ")}</div>` : "";
      } else {
        reactRow = `<div class="v66-cheer-bar" role="group" aria-label="Encourager ${esc(m.pseudo)}">
          ${Object.entries(REACTION_EMOJI).map(([k, em]) => {
            const on = group.myReactions?.[m.pid] === k;
            return `<button type="button" class="v66-cheer-btn${on ? " is-on" : ""}" data-v66-cheer="${esc(m.pid)}:${k}" aria-pressed="${on}" aria-label="${REACTION_LABELS[k]} pour ${esc(m.pseudo)}">${em}</button>`;
          }).join("")}
        </div>`;
      }

      return `<article class="v66-progress-card" style="--v66-i:${Math.min(i, 8)}">
        <div class="v66-pc-head">
          ${raviaAvatarSvg(m.pseudo, { isLeader: m.isLeader, size: 42 })}
          <div class="v66-pc-name">
            <strong>${esc(m.pseudo)}${m.me ? " (toi)" : ""}${m.isLeader ? " 👑" : ""}</strong>
            ${statusPill}
          </div>
          <div class="v66-pc-flame" title="Série quotidienne">
            ${raviaFlameSvg(m.streak || 0, { size: 28, calm })}
            <strong class="tnum">${m.streak || 0} j</strong>
          </div>
        </div>
        <div class="v66-pc-rings">
          <div class="v66-pc-ring-item">
            ${progressRingSvg(mealsPct, { color: "#16b364", size: 52, valueText: `${th.meals}/3` })}
            <span>Repas</span>
            <small>${ws.validDays} j/sem</small>
          </div>
          <div class="v66-pc-ring-item">
            ${progressRingSvg(antiGaspiPct, { color: "#f59e0b", size: 52, valueText: `${ws.saved}` })}
            <span>Anti-gaspi</span>
            <small>sauvés/sem</small>
          </div>
          <div class="v66-pc-ring-item">
            ${progressRingSvg(waterPct, { color: "#0ea5e9", size: 52, valueText: `${th.water}/6` })}
            <span>Eau</span>
            <small>verres/j</small>
          </div>
          <div class="v66-pc-ring-item">
            ${progressRingSvg(vegPct, { color: "#84cc16", size: 52, valueText: `${th.veg}/3` })}
            <span>Végétaux</span>
            <small>portions/j</small>
          </div>
        </div>
        ${pactHtml}
        ${reactRow}
      </article>`;
    }).join("");

    const myPact = S.myPact || { title: "", mode: "meals" };

    body.innerHTML = `
      <section class="v66-banquet-hero${banquet.unlocked ? " is-unlocked" : ""}">
        <div class="v66-banquet-top">
          <div>
            <span class="v66-kicker">${banquet.unlocked ? "🎉 Banquet débloqué !" : "🍽️ Banquet Coopératif"}</span>
            <h2>Ensemble cette semaine</h2>
          </div>
          ${progressRingSvg(banquet.avgPct, { color: banquet.unlocked ? "#f59e0b" : "#16b364", size: 60 })}
        </div>
        <div class="v66-challenge-inline">
          <div class="v65-row-between">
            <span>Défi d’équipe : <b>${esc((CHALLENGE_LABELS[ch.type] || CHALLENGE_LABELS.regularite)[0])}</b></span>
            <strong class="tnum">${ch.progress} / ${ch.target}</strong>
          </div>
          <div class="v66-meter-bar is-lg"><i style="width:${chPct}%"></i></div>
          <label class="v66-ch-pick">Changer le défi
            <select id="v66ChallengeSelect">
              <option value="regularite"${ch.type === "regularite" ? " selected" : ""}>Journées validées</option>
              <option value="eau"${ch.type === "eau" ? " selected" : ""}>Verres d’eau</option>
              <option value="legumes"${ch.type === "legumes" ? " selected" : ""}>Fruits & légumes</option>
              <option value="pas"${ch.type === "pas" ? " selected" : ""}>Pas quotidiens</option>
            </select>
          </label>
        </div>
        <p class="v66-glass-note">🔒 Cloison de Verre : aucun poids, aucune calorie ni aliment privé n’est partagé.</p>
      </section>

      <div class="v66-progress-grid">${memberCards}</div>

      <section class="v61-social-card v66-card">
        <h3>🎯 Mon pacte personnel de la semaine</h3>
        <form id="v65MyPactForm" class="v65-pact-form">
          <input id="v65PactTitle" maxlength="30" value="${esc(myPact.title || "")}" placeholder="Ex. 4 repas maison, zéro gaspi…">
          <select id="v65PactMode" aria-label="Calcul du pacte">
            <option value="meals"${myPact.mode === "meals" ? " selected" : ""}>Suivi régulier (sans chiffres)</option>
            <option value="water"${myPact.mode === "water" ? " selected" : ""}>Hydratation (6 verres/j)</option>
            <option value="budget"${myPact.mode === "budget" ? " selected" : ""}>Budget courses respecté</option>
            <option value="protein"${myPact.mode === "protein" ? " selected" : ""}>Objectif protéines (calcul local)</option>
            <option value="manual"${myPact.mode === "manual" ? " selected" : ""}>Avancement manuel (%)</option>
          </select>
          <button type="submit" class="btn">Enregistrer mon pacte</button>
        </form>
      </section>`;

    document.getElementById("v66ChallengeSelect")?.addEventListener("change", async e => {
      try {
        await core.v61Api({ action: "challenge", gid: group.gid, type: e.target.value });
        core.toast("Défi d’équipe mis à jour ✓");
        await core.v61ReadGroup?.(false);
      } catch (err) { core.toast(err?.message || "Impossible de changer le défi."); }
    });

    body.querySelectorAll("[data-v66-cheer]").forEach(btn => btn.onclick = async () => {
      const [to, kind] = btn.dataset.v66Cheer.split(":");
      burstEmoji(btn, REACTION_EMOJI[kind] || "👏", S);
      try {
        await core.v61Api({ action: "react", gid: group.gid, to, kind });
        group.myReactions = { ...(group.myReactions || {}), [to]: kind };
        renderProgressTab(group);
        core.toast(`Encouragement ${REACTION_EMOJI[kind]} envoyé !`);
      } catch (err) { core.toast(err?.message || "Impossible d'envoyer l'encouragement."); }
    });

    document.getElementById("v65MyPactForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const title = document.getElementById("v65PactTitle").value.trim();
      const mode = document.getElementById("v65PactMode").value;
      if (title.length < 2) { core.toast("Choisis un titre (2 à 30 caractères)."); return; }
      const manualPct = mode === "manual" ? Number(prompt("Ton avancement actuel (0 à 100 %) :", "50")) || 0 : 0;
      const pact = { title, mode, target: mode === "water" ? 6 : 5, manualPct };
      S.myPact = pact;
      const pct = computeLocalPactPct(S, core, pact);
      core.saveNow();
      try {
        await core.v61Api({ action: "myChallenge", gid: group.gid, title, pct });
        core.toast("Pacte enregistré ✓");
        await core.v61ReadGroup?.(false);
      } catch (err) { core.toast(err?.message || "Impossible d'enregistrer ton pacte."); }
    });
  }

  function renderFoyerTab(group) {
    const body = document.getElementById("v65SharedBody");
    if (!body || !group) return;
    if (body.contains(document.activeElement) && document.activeElement?.tagName === "INPUT") return;
    const esc = core.esc;
    const items = (group.shared?.items || []).filter(x => x.scope === sharedSubTab);
    const listHtml = items.length
      ? `<ul class="v65-shared-list">${items.map(x => {
          const warn = !x.done && (x.needsCheck || x.checkNote);
          return `<li class="${warn ? "v665-shop-warn-row" : ""}"><button type="button" class="v65-shared-toggle${x.done ? " is-done" : ""}" data-v65-stoggle="${esc(x.id)}">${x.done ? "✓" : "○"} ${esc(x.name)}${x.qty ? ` <small>(${esc(x.qty)})</small>` : ""}${warn ? `<span class="v665-shop-check-badge">⚠️ ${esc(x.checkNote || "à vérifier")}</span>` : ""}</button>${warn ? `<button type="button" class="btn sec v65-btn-sm v665-clarify-btn" data-v665-clarify="${esc(x.id)}">Préciser</button>` : ""}<button type="button" class="del" data-v65-sdel="${esc(x.id)}" aria-label="Retirer">✕</button></li>`;
        }).join("")}</ul>`
      : `<p class="v65-muted">${sharedSubTab === "shop" ? "Liste partagée vide." : "Frigo partagé vide."}</p>`;
    body.innerHTML = `
      <form id="v65SharedAddForm" class="v65-chat-form">
        <input id="v65SharedInput" maxlength="70" placeholder="${sharedSubTab === "shop" ? "Ajouter aux courses du foyer…" : "Ajouter au frigo commun…"}">
        <button type="submit" class="btn sec">+</button>
      </form>
      ${listHtml}`;
    document.getElementById("v65SharedAddForm").onsubmit = async e => {
      e.preventDefault();
      const val = document.getElementById("v65SharedInput").value.trim();
      if (!val) return;
      document.getElementById("v65SharedInput").value = "";
      const parsed = typeof core.parseStockItem === "function" ? core.parseStockItem(val) : null;
      const cleanName = (parsed?.name || val).trim();
      const cleanQty = (parsed?.qty || "").trim();
      await runSharedOp(group.gid, {
        id: sharedSubTab + "_" + core.uid(), kind: "put", scope: sharedSubTab, ts: Date.now(),
        val: { name: cleanName, qty: cleanQty, done: false, food: !isNonFoodItem(cleanName), by: core.v61Me()?.pid },
      });
    };
    body.querySelectorAll("[data-v65-stoggle]").forEach(b => b.onclick = async () => {
      const it = items.find(x => x.id === b.dataset.v65Stoggle);
      if (!it) return;
      const nextDone = !it.done;
      const nextVal = { ...it, done: nextDone };
      if (nextDone) { delete nextVal.needsCheck; delete nextVal.checkNote; }
      await runSharedOp(group.gid, { id: it.id, kind: "put", scope: sharedSubTab, ts: Date.now(), val: nextVal });
    });
    body.querySelectorAll("[data-v665-clarify]").forEach(b => b.onclick = async () => {
      const it = items.find(x => x.id === b.dataset.v665Clarify);
      if (!it) return;
      const entered = prompt(`Contenance ou quantité pour « ${it.name} » (actuellement : ${it.qty || "non précisée"}) :`, "400 g");
      if (!entered || !entered.trim()) return;
      const nextVal = { ...it, qty: entered.trim().slice(0, 32) };
      delete nextVal.needsCheck;
      delete nextVal.checkNote;
      await runSharedOp(group.gid, { id: it.id, kind: "put", scope: sharedSubTab, ts: Date.now(), val: nextVal });
    });
    body.querySelectorAll("[data-v65-sdel]").forEach(b => b.onclick = async () => {
      const it = items.find(x => x.id === b.dataset.v65Sdel);
      await runSharedOp(group.gid, { id: b.dataset.v65Sdel, kind: "del", scope: sharedSubTab, ts: Date.now() });
      if (sharedSubTab === "pantry" && it) {
        await postChat(group.gid, { cardType: "pantry", text: `J'ai fini : ${it.name}`, meta: { item: it.name, action: "finished" } });
      }
    });
  }

  function renderExpenseTab(group) {
    const body = document.getElementById("v66ExpenseBody");
    if (!body || !group) return;
    if (body.contains(document.activeElement) && document.activeElement?.tagName === "INPUT") return;
    const esc = core.esc;
    const items = (group.shared?.items || []).filter(x => x.scope === "expense");
    const sum = group.shared?.expensesSummary || { foodTotal: 0, nonFoodTotal: 0, transfers: [] };
    const transfersHtml = sum.transfers.length
      ? sum.transfers.map(t => `<li><b>${esc(pseudoOf(group, t.from))}</b> doit <b>${t.amount.toFixed(2)} €</b> à <b>${esc(pseudoOf(group, t.to))}</b></li>`).join("")
      : `<li>Tout le monde est quitte ✓</li>`;
    const expRows = items.slice(0, 15).map(x => `<li><span>${esc(x.label)} · <b>${Number(x.total).toFixed(2)} €</b> <small>(alim. ${Number(x.foodTotal).toFixed(2)} €${x.nonFoodTotal > 0 ? ` · hors alim. ${Number(x.nonFoodTotal).toFixed(2)} €` : ""})</small></span></li>`).join("");
    body.innerHTML = `
      <div class="v65-spliit-kpis">
        <div><small>Alimentaire</small><strong>${Number(sum.foodTotal).toFixed(2)} €</strong></div>
        <div><small>Hors alim.</small><strong>${Number(sum.nonFoodTotal).toFixed(2)} €</strong></div>
      </div>
      <ul class="v65-spliit-transfers">${transfersHtml}</ul>
      <form id="v65ExpForm" class="v65-inline-form">
        <input id="v65ExpLabel" maxlength="48" placeholder="Ex. Lidl semaine" required>
        <input id="v65ExpTotal" type="number" step="0.01" min="0.1" placeholder="Total €" required>
        <input id="v65ExpNonFood" type="number" step="0.01" min="0" placeholder="Hors alim. € (lessive…)">
        <button type="submit" class="btn">+ Partager la dépense</button>
      </form>
      ${expRows ? `<ul class="v65-shared-list">${expRows}</ul>` : ""}`;
    document.getElementById("v65ExpForm").onsubmit = async e => {
      e.preventDefault();
      const label = document.getElementById("v65ExpLabel").value.trim();
      const total = parseFloat(document.getElementById("v65ExpTotal").value) || 0;
      const nonFood = Math.min(total, Math.max(0, parseFloat(document.getElementById("v65ExpNonFood").value) || 0));
      if (!label || total <= 0) return;
      const foodTotal = +(total - nonFood).toFixed(2);
      const mePid = core.v61Me()?.pid;
      const members = (group.members || []).map(m => m.pid);
      await runSharedOp(group.gid, {
        id: "exp_" + core.uid(), kind: "put", scope: "expense", ts: Date.now(),
        val: { label, total, foodTotal, payer: mePid, splitBetween: members, date: core.todayStr() },
      });
      await postChat(group.gid, { cardType: "expense", text: `Ticket partagé : ${label} (${total.toFixed(2)} €)`, meta: { total, foodTotal } });
    };
  }

  function renderChatTab(group, forceScroll = false) {
    const feed = document.getElementById("v65ChatFeed");
    if (!feed || !group) return;
    const msgs = group.chat?.messages || [];
    const sig = JSON.stringify([group.gid, msgs.map(m => [m.id, m.text, m.reactions, m.meta?.votes, m.meta?.confirming, m.meta?.confirmed])]);
    if (!forceScroll && sig === lastChatSig && feed.childElementCount > 0) return;

    const prevScrollTop = feed.scrollTop;
    const isNearBottom = !lastChatSig || (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 76);
    const hadNewMsgs = msgs.length > lastMsgCount && lastMsgCount > 0;
    lastChatSig = sig;
    lastMsgCount = msgs.length;

    const td = core.todayStr();
    if (!msgs.length) {
      feed.innerHTML = `<div class="v66-chat-empty">
        ${raviaAvatarSvg("Ravia", { isAi: true, size: 52 })}
        <strong>Bienvenue dans « ${core.esc(group.name)} » !</strong>
        <p>Lancez un <b>📊 Sondage dîner</b> pour voter puis envoyer automatiquement les ingrédients manquants aux courses du foyer, ou interpellez <b>@Ravia</b>.</p>
      </div>`;
      return;
    }
    let lastDay = "";
    const parts = [];
    for (const m of msgs) {
      const d = m.day || (m.at ? new Date(m.at).toISOString().slice(0, 10) : "");
      if (d && d !== lastDay) {
        lastDay = d;
        parts.push(`<div class="v66-day-sep"><span>${core.esc(formatDaySep(d, td))}</span></div>`);
      }
      parts.push(renderChatBubbleHtml(m, group, core, msgs));
    }
    feed.innerHTML = parts.join("");

    const jumpBtn = document.getElementById("v661JumpBottom");
    if (forceScroll || isNearBottom) {
      feed.scrollTop = feed.scrollHeight;
      if (jumpBtn) jumpBtn.hidden = true;
    } else {
      feed.scrollTop = prevScrollTop;
      if (jumpBtn && hadNewMsgs) jumpBtn.hidden = false;
    }

    const currentLiveGroup = () => core.v61Group() || group;
    const currentLiveMsgs = () => currentLiveGroup()?.chat?.messages || msgs;

    feed.querySelectorAll("[data-v65-vote]").forEach(b => b.onclick = async () => {
      const gNow = currentLiveGroup();
      const [mid, opt] = b.dataset.v65Vote.split(":");
      const res = await core.v61Api({ action: "chat_vote", gid: gNow.gid, mid, option: +opt }).catch(() => null);
      if (res?.ok) { gNow.chat.messages = res.messages; renderChatTab(gNow, false); }
    });
    feed.querySelectorAll("[data-v661-confirm-poll]").forEach(b => b.onclick = () => {
      const gNow = currentLiveGroup();
      const [mid, idxStr] = b.dataset.v661ConfirmPoll.split(":");
      const msg = (gNow?.chat?.messages || msgs).find(x => x.id === mid);
      if (msg) openConfirmDinnerBox(gNow, msg, Number(idxStr) || 0);
    });
    feed.querySelectorAll("[data-v663-resume-poll]").forEach(b => b.onclick = async () => {
      const gNow = currentLiveGroup();
      const [mid, idxStr] = b.dataset.v663ResumePoll.split(":");
      if (b.disabled) return;
      b.disabled = true;
      b.textContent = "Reprise…";
      try {
        const res = await core.v61Api({ action: "chat_confirm_poll", gid: gNow.gid, mid, optionIndex: Number(idxStr) || 0, items: [] });
        if (res?.ok) {
          if (res.shared) gNow.shared = res.shared;
          if (Array.isArray(res.messages)) gNow.chat.messages = res.messages;
          renderSocialHub(true);
          core.toast("Confirmation finalisée ✓");
          return;
        }
      } catch (err) {
        core.toast(err?.message || "Reprise impossible pour le moment.");
      }
      b.disabled = false;
      b.textContent = "↻ Finaliser";
    });
    feed.querySelectorAll("[data-v65-mreact]").forEach(b => b.onclick = async () => {
      const gNow = currentLiveGroup();
      const [mid, kind] = b.dataset.v65Mreact.split(":");
      burstEmoji(b, REACTION_EMOJI[kind] || "👏", core.getS());
      const res = await core.v61Api({ action: "chat_react", gid: gNow.gid, mid, kind }).catch(() => null);
      if (res?.ok) { gNow.chat.messages = res.messages; renderChatTab(gNow, false); }
    });
    feed.querySelectorAll("[data-v661-report]").forEach(b => b.onclick = () => {
      const gNow = currentLiveGroup();
      const mid = b.dataset.v661Report;
      const target = currentLiveMsgs().find(x => x.id === mid);
      if (!target || typeof core.openReport !== "function") return;
      const isAiMsg = !!target.isAi || target.pid === "ravia_ai";
      core.openReport({
        where: isAiMsg ? "social_ai" : "social_chat",
        model: isAiMsg ? "social_ai" : "",
        text: `[Groupe ${gNow.name}] ${isAiMsg ? "Ravia IA" : target.pseudo} : ${target.text}`,
      });
    });
    feed.querySelectorAll("[data-v66-reply]").forEach(b => b.onclick = () => {
      const mid = b.dataset.v66Reply;
      const target = currentLiveMsgs().find(x => x.id === mid);
      if (!target) return;
      replyToId = mid;
      const bar = document.getElementById("v66ReplyBar");
      document.getElementById("v66ReplyText").textContent = `↩ Réponse à ${target.isAi ? "Ravia IA" : target.pseudo} : « ${String(target.text || "").slice(0, 48)} »`;
      bar.hidden = false;
      document.getElementById("v65ChatInput")?.focus();
    });
    feed.querySelectorAll("[data-v65-add-shop]").forEach(b => b.onclick = () => {
      const item = b.dataset.v65AddShop;
      const rows = core.v62ShopRows();
      if (!rows.some(x => !x.done && normFr(x.name) === normFr(item))) {
        rows.push({ id: core.uid(), name: item, done: false, food: !isNonFoodItem(item) });
        core.saveNow();
        core.toast(`« ${item} » ajouté à ta liste ✓`);
      }
    });
  }

  function renderSocialHub(scrollChat = false) {
    syncPolling();
    const group = core.v61Group();
    if (!group || !group.gid) {
      hub.hidden = true;
      return;
    }
    hub.hidden = false;
    const esc = core.esc;
    const members = Array.isArray(group.members) ? group.members : [];
    const calm = !!core.getS()?.bocoRpg?.calmMode;

    document.getElementById("v66GrpAvatar").innerHTML = raviaAvatarSvg(group.name, { size: 42 });
    document.getElementById("v66GrpName").textContent = group.name || "Entre proches";
    document.getElementById("v66GrpMeta").textContent = `${members.length} participant${members.length > 1 ? "s" : ""}${group.amLeader ? " · 👑 Tu es chef" : ""}${group.code ? ` · Code ${group.code}` : ""}`;

    const strip = document.getElementById("v66StoriesStrip");
    strip.innerHTML = [
      ...members.map(m => `<button type="button" class="v66-story-chip${m.todayValid ? " is-valid" : ""}" data-v66-story="${esc(m.pid)}" role="listitem" title="${esc(m.pseudo)}${m.isLeader ? " (Chef)" : ""}">
        <span class="v66-story-ring">${raviaAvatarSvg(m.pseudo, { isLeader: m.isLeader, size: 40 })}${!calm && m.streak >= 2 ? `<span class="v66-story-flame">${raviaFlameSvg(m.streak, { size: 16, calm })}</span>` : ""}</span>
        <span class="v66-story-lbl">${esc(m.me ? "Toi" : m.pseudo.split(" ")[0])}</span>
      </button>`),
      `<button type="button" class="v66-story-chip is-ai" id="v66StoryAi" role="listitem" title="Interpeller Ravia IA dans le chat">
        <span class="v66-story-ring">${raviaAvatarSvg("Ravia", { isAi: true, size: 40 })}</span>
        <span class="v66-story-lbl">Ravia IA</span>
      </button>`,
    ].join("");

    strip.querySelectorAll("[data-v66-story]").forEach(b => b.onclick = () => setActiveTab("progress"));
    document.getElementById("v66StoryAi")?.addEventListener("click", () => {
      setActiveTab("chat");
      document.getElementById("v66AskRaviaChip")?.click();
    });

    if (activeTab === "chat") renderChatTab(group, scrollChat);
    else if (activeTab === "progress") renderProgressTab(group);
    else if (activeTab === "foyer") renderFoyerTab(group);
    else if (activeTab === "expense") renderExpenseTab(group);

    if (activeDinnerConfirm) activeDinnerConfirm.onGroupUpdate(group);

    const membersPanel = document.getElementById("v66MembersPanel");
    if (membersPanel && !membersPanel.hidden) renderMembersDrawer(group);
  }

  hub.querySelectorAll("[data-v65-stab]").forEach(b => b.onclick = () => {
    sharedSubTab = b.dataset.v65Stab;
    hub.querySelectorAll("[data-v65-stab]").forEach(x => x.setAttribute("aria-selected", String(x === b)));
    const g = core.v61Group();
    if (g) renderFoyerTab(g);
  });

  document.getElementById("v65ChatForm").onsubmit = async e => {
    e.preventDefault();
    const g = core.v61Group();
    if (!g?.gid) return;
    const inp = document.getElementById("v65ChatInput");
    const txt = inp.value.trim();
    if (!txt) return;
    await submitChatText(g.gid, txt, replyToId);
  };

  document.getElementById("v65AtStoreBtn").onclick = async () => {
    const g = core.v61Group();
    if (!g?.gid) return;
    const store = prompt("Dans quel magasin es-tu ? (ex. Lidl, Leclerc…)", "Lidl");
    if (!store) return;
    await postChat(g.gid, { cardType: "shop_alert", text: `Je suis chez ${store}, besoin de quelque chose ?`, meta: { store } });
  };

  document.getElementById("v65NewPollBtn").onclick = () => {
    const g = core.v61Group();
    if (!g?.gid) return;
    openPollComposer(g);
  };

  window.addEventListener("online", () => {
    const g = core.v61Group();
    if (g?.gid) flushSharedOps(core.getS(), core, g.gid);
  });

  function resolveTargetGroup(args = {}) {
    const meGroups = Array.isArray(core.v61Me()?.groups) ? core.v61Me().groups : [];
    const active = core.v61Group();
    if (args.gid) {
      const hit = (active && active.gid === args.gid) ? active : meGroups.find(g => g.gid === args.gid);
      if (hit) return { gid: hit.gid, name: hit.name || hit.gid, group: active?.gid === hit.gid ? active : hit };
      return { error: "Groupe cible introuvable." };
    }
    if (args.groupName) {
      const q = normFr(args.groupName);
      const pool = active ? [active, ...meGroups.filter(g => g.gid !== active.gid)] : meGroups;
      const hit = pool.find(g => normFr(g.name || "").includes(q) || q.includes(normFr(g.name || "")));
      if (hit) return { gid: hit.gid, name: hit.name || hit.gid, group: active?.gid === hit.gid ? active : hit };
      return { error: `Aucun groupe nommé « ${args.groupName} » trouvé.` };
    }
    if (active?.gid) return { gid: active.gid, name: active.name || active.gid, group: active };
    if (meGroups.length === 1) return { gid: meGroups[0].gid, name: meGroups[0].name || meGroups[0].gid, group: meGroups[0] };
    if (meGroups.length > 1) return { error: "Plusieurs groupes existent : choisis le groupe cible avant de confirmer." };
    return { error: "Rejoins ou ouvre un groupe Entre proches d'abord." };
  }

  window.RaviaSocialV2 = {
    refresh: () => renderSocialHub(false),
    refreshHome: () => renderSocialHome(core),
    syncPolling,
    computeDinnerPollMissing: (opt, recId, g, srv, caps) => computeDinnerPollMissing(opt, recId, g || core.v61Group(), core, srv, caps),
    resolveTargetGroup,
    async runAgentAction(name, rawArgs = {}) {
      const { args } = sanitizeGroupPayload(rawArgs);
      const target = resolveTargetGroup(args);
      if (target.error) {
        core.toast(target.error);
        return { ok: false, message: target.error };
      }
      const gid = target.gid;
      let grp = target.group;
      if (!grp?.members || (name === "group_sync_shared" && args.op === "del" && !grp?.shared?.items)) {
        try {
          const st = await core.v61Api({ action: "state", gid });
          if (st?.ok && st.group) grp = st.group;
        } catch {}
      }

      if (name === "group_post_chat") {
        return await postChat(gid, {
          cardType: args.cardType || "text",
          text: args.text || "",
          meta: args.store ? { store: args.store } : args.options ? { options: args.options } : undefined,
        });
      }

      if (name === "group_sync_shared") {
        const scope = args.scope === "pantry" ? "pantry" : "shop";
        const needle = normFr(args.name || "");
        if (!needle) return { ok: false, message: "Nom d'article manquant." };
        const existingItems = (grp?.shared?.items || []).filter(x => x && x.scope === scope);
        if (args.op === "del") {
          const hit = existingItems.find(x => normFr(x.name || "") === needle || normFr(x.name || "").includes(needle));
          if (!hit?.id) {
            const msg = `« ${args.name} » est introuvable dans ${scope === "pantry" ? "le frigo partagé" : "les courses partagées"}. Rien n'a été supprimé.`;
            core.toast(msg);
            return { ok: false, message: msg };
          }
          const r = await runSharedOp(gid, { id: hit.id, kind: "del", scope, ts: Date.now() });
          return r.ok ? { ok: true, message: `« ${hit.name} » retiré du foyer (${target.name}) ✓` } : r;
        }
        const existing = existingItems.find(x => !x.done && normFr(x.name || "") === needle);
        const r = await runSharedOp(gid, {
          id: existing?.id || `${scope}_${core.uid()}`,
          kind: "put",
          scope,
          ts: Date.now(),
          val: { name: args.name, done: false, food: !isNonFoodItem(args.name), by: core.v61Me()?.pid },
        });
        return r.ok ? { ok: true, message: `« ${args.name} » synchronisé dans ${target.name} ✓` } : r;
      }

      if (name === "group_set_challenge") {
        const S = core.getS();
        const title = String(args.title || "").trim().slice(0, 30);
        if (!title) return { ok: false, message: "Titre de pacte manquant." };
        const pct = Number.isFinite(+args.pct) ? core.clamp(Math.round(+args.pct), 0, 100) : computeLocalPactPct(S, core, S.myPact || { mode: "meals", target: 5 });
        try {
          const res = await core.v61Api({ action: "myChallenge", gid, title, pct });
          if (res?.ok === false) return { ok: false, message: res?.error?.message || "Impossible de mettre à jour le pacte." };
          S.myPact = { ...(S.myPact || { mode: "manual", target: 5 }), title, manualPct: pct };
          core.saveNow();
          core.toast("Ton pacte personnel a été mis à jour ✓");
          return { ok: true, message: `Ton pacte personnel (« ${title} ») a été mis à jour dans ${target.name} ✓` };
        } catch (err) {
          const msg = err?.message || "Impossible de mettre à jour le pacte.";
          core.toast(msg);
          return { ok: false, message: msg };
        }
      }

      if (name === "group_split_expense") {
        const total = Number(args.total) || 0;
        if (total <= 0) return { ok: false, message: "Montant invalide." };
        const foodTotal = Number.isFinite(+args.foodTotal) ? Math.min(total, Math.max(0, +args.foodTotal)) : total;
        const me = core.v61Me();
        const members = Array.isArray(grp?.members) ? grp.members : [];
        const resolveMemberPid = token => {
          const t = normFr(token);
          if (!t || /^(?:moi|me|je)$/.test(t)) return me?.pid || null;
          const hit = members.find(m => normFr(m.pseudo || "") === t || normFr(m.pseudo || "").includes(t));
          return hit?.pid || null;
        };
        const payerPid = resolveMemberPid(args.payer || "moi");
        if (!payerPid) return { ok: false, message: `Payeur « ${args.payer} » introuvable dans ${target.name}.` };
        const rawParts = Array.isArray(args.participants) && args.participants.length ? args.participants : [];
        if (rawParts.length < 2) {
          return { ok: false, message: "Précise les participants (au moins 2 personnes) pour partager cette dépense." };
        }
        const splitBetween = [];
        const missing = [];
        for (const p of rawParts) {
          const pid = resolveMemberPid(p);
          if (!pid) missing.push(p);
          else if (!splitBetween.includes(pid)) splitBetween.push(pid);
        }
        if (missing.length || splitBetween.length < 2) {
          return { ok: false, message: `Participant introuvable dans ${target.name} : ${missing.join(", ") || "vérifie les prénoms"}. Aucune répartition inventée.` };
        }
        const r = await runSharedOp(gid, {
          id: "exp_" + core.uid(),
          kind: "put",
          scope: "expense",
          ts: Date.now(),
          val: { label: args.label || "Courses", total, foodTotal, payer: payerPid, splitBetween, date: core.todayStr() },
        });
        return r.ok ? { ok: true, message: `Dépense « ${args.label || "Courses"} » (${total.toFixed(2)} €) partagée entre ${splitBetween.length} participants ✓` } : r;
      }

      return { ok: false, message: "Action sociale inconnue." };
    },
  };
}
