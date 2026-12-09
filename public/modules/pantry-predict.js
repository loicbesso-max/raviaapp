// Ravia Super-App — Stock Prédictif EMA winsorisé, Zones Grocy (Frigo/Congél/Placard),
// État Entamé (J+3) / Congelé, Recherche floue 1 faute (uFuzzy-style), Parseur sans unité & Rayons courses.

export const ZONES = {
  frigo: { id: "frigo", label: "Frigo", icon: "❄️" },
  congel: { id: "congel", label: "Congél.", icon: "🧊" },
  placard: { id: "placard", label: "Placard", icon: "🗄️" },
};

export const AISLES = [
  { id: "produce", label: "Fruits & légumes", icon: "🥦", order: 1 },
  { id: "fresh", label: "Frais & laitiers", icon: "🧀", order: 2 },
  { id: "meat", label: "Viandes & poissons", icon: "🍗", order: 3 },
  { id: "bakery", label: "Boulangerie", icon: "🥖", order: 4 },
  { id: "frozen", label: "Surgelés", icon: "🧊", order: 5 },
  { id: "grocery", label: "Épicerie", icon: "🍝", order: 6 },
  { id: "drinks", label: "Boissons", icon: "💧", order: 7 },
  { id: "nonfood", label: "Maison & hygiène (hors alimentaire)", icon: "🧻", order: 8 },
];

const NON_FOOD_RX = /\b(?:lessive|papier toilette|pq|essuie[- ]?tout|sopalin|liquide vaisselle|pastilles? lave[- ]?vaisselle|eponge|eponges|sac poubelle|sacs poubelle|dentifrice|brosse a dents|gel douche|shampoing|shampooing|savon|deodorant|coton|mouchoirs?|javel|nettoyant|adoucissant|aluminium|film alimentaire|papier cuisson|piles?|ampoule|litiere|croquettes?)\b/i;

export function normFr(s) {
  return String(s || "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

export function isNonFoodItem(name) {
  return NON_FOOD_RX.test(normFr(name));
}

export function detectPantryZone(name) {
  const n = normFr(name);
  // Priorité 1 : surgelés / congelés (tous genres et pluriels : surgelé, surgelée, surgelés, surgelées)
  if (/\b(?:surgelee?s?|congelee?s?|glaces?|sorbets?|glacons?|picard)\b/.test(n)) return "congel";
  // Priorité 2 : conserves, bocaux et épicerie sèche
  if (/\b(?:conserves?|en boite|boites?|bocaux|bocal|secs?|seches?|pates?|riz|semoule|quinoa|boulgour|lentilles?|pois chiches?|haricots? (?:rouges?|blancs?)|farines?|sucres?|sel|huiles?|vinaigres?|epices?|cafes?|thes?|biscuits?|chocolats?|miel|confitures?|avoine|muesli|cereales?|pain de mie|biscottes?|sauce soja|thon en boite|sardines? en boite)\b/.test(n)) return "placard";
  // Priorité 3 : frais, viandes, poissons, laitiers, œufs, fruits & légumes frais
  if (/\b(?:poulets?|dindes?|boeufs?|steaks?|porc|jambons?|lardons?|bacon|saucisses?|merguez|saumons?|cabillauds?|poissons?|crevettes?|laits?|yaourts?|yogourts?|skyr|fromages?|beurres?|cremes?|mozzarella|emmental|comte|brie|camembert|chevre|feta|tofu|oeufs?|salades?|laitues?|epinards?|tomates?|carottes?|courgettes?|brocolis?|poivrons?|concombres?|fraises?|framboises?|myrtilles?|raisins?|champignons?|haricots? verts?|petits? pois|poireaux?|choux?|houmous|guacamole)\b/.test(n)) return "frigo";
  return "placard";
}

export function shopAisleOf(name) {
  const n = normFr(name);
  if (isNonFoodItem(n)) return AISLES[7];
  if (/\b(?:surgelee?s?|congelee?s?|glaces?|sorbets?|glacons?)\b/.test(n)) return AISLES[4];
  if (/\b(?:eau|jus|soda|coca|biere|vin|limonade|ice tea|perrier|evian|cristaline|boisson|sirop)\b/.test(n)) return AISLES[6];
  if (/\b(?:pain|baguette|croissant|brioche|pain au chocolat|wrap|tortilla|pain de mie)\b/.test(n)) return AISLES[3];
  if (/\b(?:poulet|dinde|canard|boeuf|steak|veau|agneau|porc|jambon|lardon|bacon|saucisse|merguez|chipolata|saumon|cabillaud|poisson|thon frais|crevette|surimi|nugget|cordon bleu)\b/.test(n)) return AISLES[2];
  if (/\b(?:lait|yaourt|yogourt|skyr|fromage|beurre|creme|mozzarella|emmental|comte|brie|camembert|chevre|feta|oeuf|tofu|houmous|guacamole|taboule)\b/.test(n)) return AISLES[1];
  if (/\b(?:tomate|carotte|courgette|brocoli|salade|epinard|oignon|ail|poivron|champignon|concombre|avocat|pomme|banane|orange|citron|fraise|framboise|myrtille|poire|peche|raisin|mangue|ananas|chou|poireau|haricot vert|patate|pomme de terre|legume|fruit|betterave|melon|pasteque|kiwi|clementine)\b/.test(n)) return AISLES[0];
  return AISLES[5];
}

/** Tolérance à 1 faute de frappe française (distance de Damerau-Levenshtein bornée à 1, inspiré d'uFuzzy MIT). */
export function fuzzyMatchFr(query, target) {
  const q = normFr(query), t = normFr(target);
  if (!q || !t) return 0;
  if (t === q) return 100;
  if (t.startsWith(q)) return 90;
  if ((" " + t).includes(" " + q)) return 82;
  if (t.includes(q)) return 72;
  if (q.length < 4) return 0;
  const words = t.split(/[^a-z0-9]+/).filter(Boolean);
  for (const w of words) {
    if (Math.abs(w.length - q.length) > 1 && !w.startsWith(q.slice(0, 3))) continue;
    const cand = w.length > q.length + 1 ? w.slice(0, q.length + 1) : w;
    if (editDistMax1(q, cand)) return 60;
  }
  return 0;
}

function editDistMax1(a, b) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    // Transposition adjacente (ex: "poelt" -> "poulet" ou "yaouth")
    if (i + 1 < la && j + 1 < lb && a[i] === b[j + 1] && a[i + 1] === b[j]) {
      i += 2; j += 2;
    } else if (la > lb) { i++; }
    else if (lb > la) { j++; }
    else { i++; j++; }
  }
  if (i < la || j < lb) edits++;
  return edits <= 1;
}

/** Parseur naturel d'ingrédients avec ou sans unité (« 2 pommes », « 1,5 pot de yaourt », « 500 g riz »). */
export function parseNaturalIngredient(raw) {
  const clean = String(raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const unitRx = /^(?:(\d+(?:[.,]\d+)?|\d+\s*\/\s*\d+)\s*)?(kg|g|gr|grammes?|ml|cl|dl|l|litres?|pots?|tranches?|boites?|boîtes?|paquets?|sachets?|bouteilles?|verres?|bols?|portions?|parts?|pi[eè]ces?|c\.?\s*[aà]\s*(?:soupe|caf[eé])|cas|cac)?\s*(?:de\s+|d['’]\s*)?(.+)$/i;
  const m = clean.match(unitRx);
  if (!m) return { qty: 1, unit: "pièce", name: clean, explicit: false };
  let qty = 1, explicit = false;
  if (m[1]) {
    explicit = true;
    if (m[1].includes("/")) {
      const [a, b] = m[1].split("/").map(Number);
      qty = b ? +(a / b).toFixed(2) : 1;
    } else {
      qty = parseFloat(m[1].replace(",", ".")) || 1;
    }
  }
  const rawUnit = (m[2] || "").toLowerCase().trim();
  const unitMap = {
    gr: "g", gramme: "g", grammes: "g",
    litre: "L", litres: "L", l: "L",
    pot: "pot", pots: "pot",
    tranche: "tranche", tranches: "tranche",
    boite: "boîte", boites: "boîte", boîte: "boîte", boîtes: "boîte",
    paquet: "paquet", paquets: "paquet",
    sachet: "sachet", sachets: "sachet",
    bouteille: "bouteille", bouteilles: "bouteille",
    verre: "verre", verres: "verre",
    bol: "bol", bols: "bol",
    portion: "portion", portions: "portion",
    part: "portion", parts: "portion",
    piece: "pièce", pieces: "pièce", pièce: "pièce", pièces: "pièce",
    cas: "c. à soupe", cac: "c. à café",
  };
  const unit = rawUnit ? (unitMap[rawUnit] || rawUnit) : (explicit ? "pièce" : "portion");
  const name = (m[3] || clean).trim();
  return { qty, unit, name, explicit };
}

/** Met à jour la vélocité de consommation par EMA bornée (winsorisation [0.5x ; 1.8x] anti-anomalie fête/crêpes). */
export function updateConsumptionEma(S, famKey, nowTs = Date.now()) {
  const key = normFr(famKey);
  if (!key) return null;
  if (!S.consumptionStats || typeof S.consumptionStats !== "object") S.consumptionStats = {};
  const st = S.consumptionStats[key] || { emaDays: 5, lastEnd: 0, count: 0 };
  if (st.lastEnd > 0) {
    const raw = Math.max(1, (nowTs - st.lastEnd) / 86_400_000);
    const bounded = Math.max(st.emaDays * 0.5, Math.min(st.emaDays * 1.8, raw));
    st.emaDays = +(0.7 * st.emaDays + 0.3 * bounded).toFixed(2);
  }
  st.lastEnd = nowTs;
  st.count = (st.count || 0) + 1;
  S.consumptionStats[key] = st;
  return st;
}

/** Compte combien de repas prévus utilisent cet aliment dans les N prochains jours. */
export function countPlannedUses(S, core, itemName, horizonDays = 5) {
  const needle = normFr(itemName).replace(/\b(?:de|du|des|la|le|les|en|au|a|aux)\b/g, " ").trim();
  if (!needle) return 0;
  const tokens = needle.split(/\s+/).filter(w => w.length >= 3);
  if (!tokens.length) return 0;
  let uses = 0;
  const td = core.todayStr();
  for (let i = 0; i <= horizonDays; i++) {
    const d = core.shift(td, i);
    const day = S.days?.[d];
    if (!day) continue;
    for (const m of core.MEALS) {
      for (const it of (day[m.id] || [])) {
        if (!it || !it.planned) continue;
        const hay = normFr(it.name);
        if (tokens.some(tk => hay.includes(tk))) uses++;
      }
    }
  }
  return uses;
}

/** Calcule les produits risquant une rupture sous horizonDays jours (EMA winsorisée - besoins planifiés). */
export function predictRestock(S, core, horizonDays = 5) {
  const now = Date.now();
  const td = core.todayStr();
  const out = [];
  for (const it of (S.pantry || [])) {
    if (!it || !it.name) continue;
    const fam = normFr(core.priceCategory?.(it.name)?.family || it.name);
    const stat = S.consumptionStats?.[fam] || S.consumptionStats?.[normFr(it.name)];
    const defaultDays = it.state === "opened" ? 3 : it.state === "frozen" ? 60 : (core.pantryExpiryDays?.(it.name) || 7);
    const ema = stat?.emaDays || defaultDays;
    const addedMs = Date.parse((it.state === "opened" && it.openedAt ? it.openedAt : it.added || td) + "T12:00:00");
    const ageDays = Number.isFinite(addedMs) ? Math.max(0, (now - addedMs) / 86_400_000) : 0;
    const plannedUse = countPlannedUses(S, core, it.name, horizonDays);
    const lowPenalty = it.lowStock ? 2.5 : 0;
    const daysLeftEst = Math.max(0, ema - ageDays - plannedUse * 1.2 - lowPenalty);
    if (daysLeftEst <= 1.5 || it.lowStock) {
      out.push({
        id: it.id,
        item: it.name,
        fam,
        zone: it.zone || detectPantryZone(it.name),
        state: it.state || "normal",
        emaDays: +ema.toFixed(1),
        plannedUse,
        daysLeftEst: +daysLeftEst.toFixed(1),
      });
    }
  }
  return out.sort((a, b) => a.daysLeftEst - b.daysLeftEst);
}

/** Change l'état d'un article du stock sans JAMAIS écraser une date saisie par l'utilisateur. */
export function setPantryItemState(S, core, item, state) {
  if (!item) return null;
  const td = core.todayStr();
  const hasManualDate = (exp, sug) => !!exp && sug === false;

  if (state === "opened") {
    if (item.state !== "opened" && item.state !== "frozen") {
      item.baseExpiry = item.expiry || "";
      item.baseExpirySuggested = item.expirySuggested === true;
      item.baseZone = item.zone || detectPantryZone(item.name);
    }
    item.state = "opened";
    item.openedAt = td;
    const openedLimit = core.shift(td, 3);
    item.openedHint = openedLimit;
    if ((item.zone || detectPantryZone(item.name)) === "placard") {
      item.zone = "frigo";
    }
    // Règle prioritaire : ne jamais écraser une date saisie (étiquette) avec un repère automatique
    if (hasManualDate(item.baseExpiry, item.baseExpirySuggested)) {
      item.expiry = item.baseExpiry;
      item.expirySuggested = false;
    } else if (hasManualDate(item.expiry, item.expirySuggested)) {
      item.baseExpiry = item.expiry;
      item.baseExpirySuggested = false;
    } else {
      item.expiry = (item.baseExpiry && item.baseExpiry < openedLimit) ? item.baseExpiry : openedLimit;
      item.expirySuggested = true;
    }
  } else if (state === "frozen") {
    if (item.state !== "opened" && item.state !== "frozen") {
      item.baseExpiry = item.expiry || "";
      item.baseExpirySuggested = item.expirySuggested === true;
      item.baseZone = item.zone || detectPantryZone(item.name);
    }
    item.state = "frozen";
    item.zone = "congel";
    delete item.openedAt;
    delete item.openedHint;
    if (hasManualDate(item.baseExpiry, item.baseExpirySuggested)) {
      item.expiry = item.baseExpiry;
      item.expirySuggested = false;
    } else if (hasManualDate(item.expiry, item.expirySuggested)) {
      item.baseExpiry = item.expiry;
      item.baseExpirySuggested = false;
    } else {
      item.expiry = core.shift(td, 90);
      item.expirySuggested = true;
    }
  } else if (state === "low") {
    item.lowStock = true;
  } else {
    // Retour à l'état normal : restaurer la date (et la zone) d'origine si sauvegardées, sans écraser une date saisie
    item.state = "normal";
    delete item.openedAt;
    delete item.openedHint;
    if (typeof item.baseExpiry === "string") {
      item.expiry = item.baseExpiry;
      item.expirySuggested = !!item.baseExpiry && item.baseExpirySuggested === true;
      if (item.baseZone && ZONES[item.baseZone]) item.zone = item.baseZone;
      delete item.baseExpiry;
      delete item.baseExpirySuggested;
      delete item.baseZone;
    } else if (!hasManualDate(item.expiry, item.expirySuggested)) {
      const days = core.pantryExpiryDays?.(item.name) || 0;
      item.expiry = days ? core.shift(td, days) : "";
      item.expirySuggested = !!days;
    }
  }
  return item;
}
