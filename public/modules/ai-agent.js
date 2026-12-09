// Ravia Super-App v66.5 — Agent IA Central (29 outils typés RAVIA_TOOLS,
// Routeur Local Hors-Ligne sécurisé, RaviaActionBus idempotent + Undo chirurgical hors-ordre, Pare-feu Privé).

import {
  detectPantryZone, isNonFoodItem, normFr, parseNaturalIngredient,
  predictRestock, setPantryItemState, shopAisleOf, updateConsumptionEma,
} from "./pantry-predict.js";
import { animateMealDrop, awardEthicalXp, setCoachBocoMood } from "./motion-boco.js";
import { sanitizeForGroupChatClient, sanitizeGroupPayload } from "./social-chat.js";

/** Les 29 outils typés de l'IA Centrale Ravia (JSON Schema strict). */
export const RAVIA_TOOLS = [
  // Domaine 1 : Mémoire & Profil (NIV. 1)
  {
    name: "prefs_update",
    level: 1,
    description: "Met à jour les préférences durables (aliments refusés/aimés, régime, allergies officielles, temps max de cuisine, mode sans chiffres, taille du foyer). Ne supprime jamais une allergie silencieusement.",
    parameters: {
      type: "object",
      properties: {
        addDisliked: { type: "array", items: { type: "string" } },
        removeDisliked: { type: "array", items: { type: "string" } },
        addLikes: { type: "array", items: { type: "string" } },
        removeLikes: { type: "array", items: { type: "string" } },
        diet: { type: "string" },
        addAllergies: { type: "array", items: { type: "string" } },
        maxMinutes: { type: "number" },
        noNumbers: { type: "boolean" },
        householdSize: { type: "number" },
      },
    },
  },
  {
    name: "memory_save",
    level: 1,
    description: "Enregistre un fait durable catégorisé en mémoire sémantique (gout, habitude, contrainte, foyer, sante). Ne modifie pas le planning.",
    parameters: {
      type: "object",
      properties: {
        category: { type: "string" },
        fact: { type: "string" },
      },
      required: ["fact"],
    },
  },
  {
    name: "memory_delete",
    level: 1,
    description: "Oublie et supprime réellement un élément de la mémoire (S.memory, S.memorySemantic) et optionnellement des goûts aimés.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        includeLikes: { type: "boolean" },
      },
      required: ["query"],
    },
  },
  {
    name: "goals_update",
    level: 1,
    description: "Met à jour les objectifs journaliers (calories >= 1200, protéines, glucides, lipides, objectif d'eau en ml ou L). Ne modifie jamais l'eau déjà bue.",
    parameters: {
      type: "object",
      properties: {
        kcal: { type: "number" },
        prot: { type: "number" },
        carb: { type: "number" },
        fat: { type: "number" },
        waterGoal: { type: "number" },
      },
    },
  },
  // Domaine 2 : Journal, Eau, Poids & Repas (NIV. 1)
  {
    name: "meal_log",
    level: 1,
    description: "Note un aliment ou repas dans le journal (consommé ou prévu si date future). Laisse kcal/prot/carb/fat à null si inconnus.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        qty: { type: "number" },
        unit: { type: "string" },
        meal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
        date: { type: "string" },
        kcal: { type: "number" },
        prot: { type: "number" },
        carb: { type: "number" },
        fat: { type: "number" },
        planned: { type: "boolean" },
      },
      required: ["name"],
    },
  },
  {
    name: "meal_move",
    level: 1,
    confirmLocal: true,
    description: "Prépare le déplacement d'un plat spécifique ou d'un repas entier (moveAll: true) avec aperçu et confirmation 1-tap avant toute modification.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        moveAll: { type: "boolean" },
        fromDate: { type: "string" },
        fromMeal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
        toDate: { type: "string" },
        toMeal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
      },
      required: ["fromDate", "fromMeal", "toDate", "toMeal"],
    },
  },
  {
    name: "meal_swap",
    level: 1,
    confirmLocal: true,
    description: "Prépare le remplacement d'un plat existant du journal/planning avec aperçu et confirmation 1-tap avant toute modification.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string" },
        meal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
        oldName: { type: "string" },
        newName: { type: "string" },
        kcal: { type: "number" },
        prot: { type: "number" },
        carb: { type: "number" },
        fat: { type: "number" },
      },
      required: ["meal", "newName"],
    },
  },
  {
    name: "meal_update_qty",
    level: 1,
    description: "Ajuste la quantité/portion d'un aliment déjà noté avec conversion d'unités (g/kg, ml/cl/dl/L) avant recalcul proportionnel.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string" },
        meal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
        name: { type: "string" },
        qty: { type: "number" },
        unit: { type: "string" },
      },
      required: ["name", "qty"],
    },
  },
  {
    name: "meal_delete",
    level: 1,
    confirmLocal: true,
    description: "Prépare la suppression d'un aliment précis ou d'un créneau repas avec aperçu et confirmation 1-tap avant toute suppression.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string" },
        meal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
        name: { type: "string" },
      },
      required: ["meal"],
    },
  },
  {
    name: "meal_mark_eaten",
    level: 1,
    description: "Passe uniquement le plat prévu demandé à 'Mangé' (sans supprimer tout un lot du garde-manger).",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string" },
        meal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
        name: { type: "string" },
      },
      required: ["meal"],
    },
  },
  {
    name: "meal_copy",
    level: 1,
    description: "Copie un repas complet (avec toutes ses quantités) d'une date/créneau ou du dernier repas similaire vers une date cible.",
    parameters: {
      type: "object",
      properties: {
        fromDate: { type: "string" },
        fromMeal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
        toDate: { type: "string" },
        toMeal: { type: "string", enum: ["bfast", "lunch", "dinner", "snack"] },
        usual: { type: "boolean" },
      },
      required: ["fromMeal"],
    },
  },
  {
    name: "water_log",
    level: 1,
    description: "Enregistre l'eau bue aujourd'hui ou à une date (glasses de 250 ml ou ml). Ne modifie jamais l'objectif d'eau.",
    parameters: {
      type: "object",
      properties: {
        glasses: { type: "number" },
        ml: { type: "number" },
        date: { type: "string" },
        op: { type: "string", enum: ["add", "set"] },
      },
    },
  },
  {
    name: "weight_log",
    level: 1,
    description: "Enregistre une pesée dans S.weights (en kg) à la date donnée. Refusé si le mode sans chiffres est actif.",
    parameters: {
      type: "object",
      properties: {
        weightKg: { type: "number" },
        date: { type: "string" },
      },
      required: ["weightKg"],
    },
  },
  // Domaine 3 : Stock, Restes & Prévision (NIV. 1 / NIV. 0)
  {
    name: "pantry_upsert",
    level: 1,
    description: "Ajoute ou met à jour un aliment du garde-manger avec sa zone (frigo, congel, placard), quantité et date repère.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        qty: { type: "string" },
        zone: { type: "string", enum: ["frigo", "congel", "placard"] },
        expiry: { type: "string" },
      },
      required: ["name"],
    },
  },
  {
    name: "pantry_set_state",
    level: 1,
    description: "Passe un aliment du stock en 'opened' (entamé J+3), 'frozen' (congelé J+90), 'low' (bientôt fini, sans ajout courses implicite) ou 'finished' (retire uniquement l'article identifié).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        state: { type: "string", enum: ["opened", "frozen", "low", "finished", "normal"] },
      },
      required: ["name", "state"],
    },
  },
  {
    name: "pantry_predict_restock",
    level: 0,
    description: "Lecture seule : estime les produits qui risquent de manquer dans les prochains jours sans rien ajouter aux courses.",
    parameters: {
      type: "object",
      properties: { horizonDays: { type: "number" } },
    },
  },
  {
    name: "dish_save_leftover",
    level: 1,
    description: "Enregistre un plat cuisiné et ses portions restantes dans S.dishes (restes disponibles).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        portionsRemaining: { type: "number" },
        perPortionKcal: { type: "number" },
        perPortionProt: { type: "number" },
        perPortionCarb: { type: "number" },
        perPortionFat: { type: "number" },
      },
      required: ["name", "portionsRemaining"],
    },
  },
  // Domaine 4 : Courses, Budget & Dépenses (NIV. 1)
  {
    name: "budget_set",
    level: 1,
    description: "Modifie le budget courses hebdomadaire (en euros) et ajoute éventuellement une enseigne préférée. Jamais pour une simple consultation.",
    parameters: {
      type: "object",
      properties: {
        weeklyBudget: { type: "number" },
        store: { type: "string" },
      },
      required: ["weeklyBudget"],
    },
  },
  {
    name: "shop_manage",
    level: 1,
    description: "Gère une liste de courses (ajouter, retirer, cocher, trier par rayon). Permet de cibler listName (ex. 'Moi', 'Mon foyer').",
    parameters: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["add", "remove", "check", "sort_aisle"] },
        items: { type: "array", items: { type: "string" } },
        listName: { type: "string" },
      },
      required: ["op"],
    },
  },
  {
    name: "receipt_log",
    level: 1,
    description: "Enregistre un ticket de caisse dans S.receiptImports en séparant alimentaire et hors-alimentaire, avec détection de doublon.",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string" },
        date: { type: "string" },
        total: { type: "number" },
        nonFoodTotal: { type: "number" },
        forceDuplicate: { type: "boolean" },
      },
      required: ["total"],
    },
  },
  // Domaine 5 : Cuisine, Minuteur, Recettes & Écrans natifs (NIV. 0)
  {
    name: "recipe_suggest",
    level: 0,
    description: "Lecture seule : propose des recettes compatibles allergies/refus (onlyPantry strict, maxMissing=1, preferOpened, equipment/dietTemp temporaires sans modifier les préférences).",
    parameters: {
      type: "object",
      properties: {
        maxMinutes: { type: "number" },
        onlyPantry: { type: "boolean" },
        maxMissing: { type: "number" },
        preferOpened: { type: "boolean" },
        equipment: { type: "string" },
        dietTemp: { type: "string" },
        excludeIngredients: { type: "array", items: { type: "string" } },
        includeIngredients: { type: "array", items: { type: "string" } },
        servings: { type: "number" },
      },
    },
  },
  {
    name: "recipe_import",
    level: 0,
    description: "Importe une recette publique depuis une URL HTTPS via /api/recipe-import (jamais de contournement d'abonnement).",
    parameters: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    },
  },
  {
    name: "cook_start_mode",
    level: 0,
    description: "Ouvre une recette précise en Mode Mains Sales plein écran (ou demande laquelle si aucune n'est trouvée).",
    parameters: {
      type: "object",
      properties: { recipeName: { type: "string" } },
    },
  },
  {
    name: "cook_timer",
    level: 0,
    description: "Démarre un vrai minuteur indépendant dans l'application (distinct du Mode Mains Sales).",
    parameters: {
      type: "object",
      properties: {
        minutes: { type: "number" },
        seconds: { type: "number" },
        label: { type: "string" },
      },
    },
  },
  {
    name: "ui_open",
    level: 0,
    description: "Ouvre un écran natif de Ravia (scanner, photo_meal, compare_stores, settings_allergies, settings_account) sans prétendre avoir déjà lu ou supprimé des données.",
    parameters: {
      type: "object",
      properties: {
        target: { type: "string", enum: ["scanner", "photo_meal", "compare_stores", "settings_allergies", "settings_account"] },
      },
      required: ["target"],
    },
  },
  // Domaine 6 : Chat Proches & Défis (NIV. 2 — CONFIRMATION 1-TAP + PARE-FEU PRIVÉ)
  {
    name: "group_post_chat",
    level: 2,
    description: "Prépare un message ou sondage à envoyer à un groupe précis (groupName) après confirmation 1-tap et filtrage vie privée.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string" },
        cardType: { type: "string", enum: ["text", "pantry", "shop_alert", "poll"] },
        store: { type: "string" },
        options: { type: "array", items: { type: "string" } },
        groupName: { type: "string" },
      },
      required: ["text"],
    },
  },
  {
    name: "group_sync_shared",
    level: 2,
    description: "Prépare l'ajout ou la suppression réelle d'un article sur le frigo ou les courses partagés d'un groupe (validation 1-tap).",
    parameters: {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["pantry", "shop"] },
        name: { type: "string" },
        op: { type: "string", enum: ["put", "del"] },
        groupName: { type: "string" },
      },
      required: ["scope", "name"],
    },
  },
  {
    name: "group_set_challenge",
    level: 2,
    description: "Prépare la mise à jour de TON pacte personnel de la semaine (jamais celui d'un autre membre), validation 1-tap.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        pct: { type: "number" },
        groupName: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    name: "group_split_expense",
    level: 2,
    description: "Prépare une dépense partagée Spliit avec payeur et participants explicitement confirmés (validation 1-tap).",
    parameters: {
      type: "object",
      properties: {
        label: { type: "string" },
        total: { type: "number" },
        foodTotal: { type: "number" },
        payer: { type: "string" },
        participants: { type: "array", items: { type: "string" } },
        groupName: { type: "string" },
      },
      required: ["label", "total"],
    },
  },
];

export const TOOL_MAP = new Map(RAVIA_TOOLS.map(t => [t.name, t]));
export const RaviaUndoStack = [];
const _recentExecMap = new Map();
const IDEMPOTENCY_MS = 15000;

const ALLERGEN_ALIASES = [
  [/\b(?:arachides?|cacahuetes?)\b/, "peanuts"],
  [/\b(?:lait|lactose|produits? laitiers?)\b/, "milk"],
  [/\b(?:gluten|ble|froment|seigle|orge)\b/, "gluten"],
  [/\b(?:oeufs?)\b/, "eggs"],
  [/\b(?:poissons?)\b/, "fish"],
  [/\b(?:crustaces?|crevettes?|crabes?|homards?)\b/, "crustaceans"],
  [/\b(?:soja)\b/, "soy"],
  [/\b(?:fruits? a coque|noix(?!\s+de\s+(?:coco|muscade))|noisettes?|amandes?|pistaches?|cajou|pecan|macadamia|pignons?)\b/, "tree-nuts"],
  [/\b(?:celeri)\b/, "celery"],
  [/\b(?:moutarde)\b/, "mustard"],
  [/\b(?:sesame)\b/, "sesame"],
  [/\b(?:sulfites?)\b/, "sulphites"],
  [/\b(?:lupin)\b/, "lupin"],
  [/\b(?:mollusques?|moules?|huitres?|calamars?)\b/, "molluscs"],
];

const UNIT_TO_BASE = {
  mg: { dim: "mass", factor: 0.001 },
  g: { dim: "mass", factor: 1 },
  gr: { dim: "mass", factor: 1 },
  gramme: { dim: "mass", factor: 1 },
  grammes: { dim: "mass", factor: 1 },
  kg: { dim: "mass", factor: 1000 },
  kilo: { dim: "mass", factor: 1000 },
  kilos: { dim: "mass", factor: 1000 },
  kilogramme: { dim: "mass", factor: 1000 },
  kilogrammes: { dim: "mass", factor: 1000 },
  ml: { dim: "vol", factor: 1 },
  millilitre: { dim: "vol", factor: 1 },
  millilitres: { dim: "vol", factor: 1 },
  cl: { dim: "vol", factor: 10 },
  centilitre: { dim: "vol", factor: 10 },
  centilitres: { dim: "vol", factor: 10 },
  dl: { dim: "vol", factor: 100 },
  decilitre: { dim: "vol", factor: 100 },
  decilitres: { dim: "vol", factor: 100 },
  l: { dim: "vol", factor: 1000 },
  litre: { dim: "vol", factor: 1000 },
  litres: { dim: "vol", factor: 1000 },
};

const FR_NUM_WORDS = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
};

const FR_MONTHS = {
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6,
  juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
};

export function mapAllergenKey(raw) {
  const n = normFr(raw);
  for (const [rx, key] of ALLERGEN_ALIASES) if (rx.test(n)) return key;
  return null;
}

export function convertUnitRatio(oldQty, oldUnit, newQty, newUnit) {
  const oq = Number(oldQty), nq = Number(newQty);
  if (!(oq > 0) || !(nq > 0)) return null;
  const ou = normFr(oldUnit || "");
  const nu = normFr(newUnit || oldUnit || "");
  const a = UNIT_TO_BASE[ou];
  const b = UNIT_TO_BASE[nu];
  if (a && b) return a.dim === b.dim ? (nq * b.factor) / (oq * a.factor) : null;
  if (ou === nu) return nq / oq;
  return null;
}

export function splitShopItems(raw) {
  const protectedDec = String(raw || "").replace(/(\d)\s*,\s*(\d)/g, "$1__DEC__$2");
  return protectedDec
    .split(/\s*,\s*|\s+et\s+|\s*;\s*/i)
    .map(x => x.replace(/__DEC__/g, ",").replace(/^(?:du|de la|des|de l['’]|un|une)\s+/i, "").trim())
    .filter(Boolean);
}

function isQuestionOrReadOnly(raw) {
  const t = String(raw || "").trim();
  const n = normFr(t);
  if (t.endsWith("?")) return true;
  return /^(?:qu['’ ]?est[- ]ce que|que puis[- ]?je|peux[- ]?tu\s+(?:afficher|montrer|me dire|lire|comparer|expliquer|faire)|affiche|montre|quel(?:le)?s?\s+(?:est|sont)|combien|est[- ]ce que|dis[- ]moi|lis[- ]moi|explique|compare|fais[- ]moi un bilan|fais un graphique|propose|donne[- ]moi une idee)\b/i.test(n);
}

export function parseFoodPreferenceList(rawSpan) {
  let s = String(rawSpan || "").trim();
  if (!s) return [];
  // Couper avant une nouvelle proposition, une négation ou une contrainte distincte
  s = s.split(/[.!?\n]|\b(?:mais|sauf|par\s+contre|cependant|en\s+revanche|donc|car|parce\s+que|puisque)\b|\b(?:et|ou)\s+(?:je|j['’]|tu|il|elle|on|nous|vous|ils|elles|ne|n['’]|pas|en\s+\d+|pour\s+\d+|fixe|passe|mets|ajoute|note|deplace|decale)\b|\ben\s+\d+\s*(?:min|minutes?)\b|,\s*\b(?:pas|non|ni)\b/i)[0];
  const rawParts = s.split(/\s*[,;/]\s*|\s+ainsi\s+qu(?:e|['’])\s+|\s+(?:et|ou)\s+/i);
  const out = [];
  const seen = new Set();
  for (const part of rawParts) {
    let v = part.trim();
    if (!v || /^(?:pas|non|ni|aucune?)\b/i.test(normFr(v))) continue;
    // Retirer prépositions et articles en tête (y compris composés : "aux ", "à la ", "de l'", "tous les ")
    for (let k = 0; k < 3; k++) {
      const next = v.replace(/^(?:tous\s+les\s+|toutes\s+les\s+|tout\s+ce\s+qui\s+contient\s+|[àa]\s+la\s+|[àa]\s+l['’]\s*|aux\s+|au\s+|[àa]\s+|de\s+la\s+|de\s+l['’]\s*|des\s+|du\s+|de\s+|d['’]\s*|les\s+|la\s+|le\s+|l['’]\s*)/i, "").trim();
      if (next === v) break;
      v = next;
    }
    v = v.replace(/[.,!?;:]+$/, "").trim();
    const nv = normFr(v);
    if (v.length < 2 || /^(?:pas|non|ni|aucune?|rien|tout)$/.test(nv)) continue;
    if (!seen.has(nv)) {
      seen.add(nv);
      out.push(v);
    }
  }
  return out;
}

export function isConditionalOrHypothetical(raw) {
  const n = normFr(raw).replace(/\bs['’ ]il\s+(?:te|vous)\s+plait\b/g, " ").replace(/\s+/g, " ").trim();
  if (!n) return false;
  // Condition ou déclencheur en tête ("Si je rentre tard, ...", "Quand je rentre tard, ...", "Lorsque...", "Dès que...", "À chaque fois que...")
  if (/^(?:si\s+(?!(?:possible|tu\s+veux\s+bien)\s*$)|s['’ ](?:il|ils|elle|elles|on)\b|(?:quand|lorsque|lorsqu['’ ]|des\s+que|aussitot\s+que|a\s+chaque\s+fois\s+que|chaque\s+fois\s+que|une\s+fois\s+que|tant\s+que)\b)/.test(n)) return true;
  // Condition ou déclencheur embarqué ("décale le curry si/quand je rentre tard", "au cas où", "sauf si", "à condition que")
  if (/\b(?:au\s+cas\s+ou|en\s+cas\s+d(?:e|\s+)|a\s+condition\s+qu|sous\s+reserve|dans\s+le\s+cas\s+ou|dans\s+l['’\s]*hypothese|dans\s+l['’\s]*eventualite|seulement\s+si|uniquement\s+si|sauf\s+si|a\s+moins\s+qu)\b/.test(n)) return true;
  if (/\b(?:si|quand|lorsque|lorsqu['’ ]|des\s+que|aussitot\s+que|une\s+fois\s+que|a\s+chaque\s+fois\s+que|chaque\s+fois\s+que)\s+(?:je|j['’ ]|tu|il|elle|on|nous|vous|ils|elles|jamais|toutefois|finalement|besoin|necessaire|tard)\b/.test(n)) return true;
  if (/\bs['’ ](?:il|ils|elle|elles|on)\s+(?:n\s*y|y|reste|manque|faut|est|fait|pleut|rentre|arrive|vient|a)\b/.test(n)) return true;
  // Hésitation / incertitude
  if (/\b(?:peut[- ]?etre|eventuellement|j['’\s]*hesite|je\s+verrai|on\s+verra|selon\s+si|suivant\s+si)\b/.test(n)) return true;
  // Équivalents anglais
  if (/^(?:if\s+|when\s+|whenever\s+|once\s+|as\s+soon\s+as\s+|in\s+case\b|maybe\b|perhaps\b)|\b(?:if|when|whenever|as\s+soon\s+as)\s+(?:i|we|you|it|he|she|they|there)\b|\bin\s+case\b/.test(n)) return true;
  return false;
}

function isNegatedNoOp(raw) {
  const n = normFr(raw);
  // Si la phrase combine une négation ET une affirmation après "mais", laisser le LLM arbitrer (zéro écriture locale)
  if (/\bmais\b/.test(n) && /\b(?:ne|pas|jamais)\b/.test(n)) return null;
  if (/\b(?:ne|n)\s+(?:supprime|retire|enleve|efface|change|modifie|ajoute|mets)\w*\s+pas\b/.test(n)) {
    return "D'accord, je n'ai rien supprimé ni modifié.";
  }
  if (/\b(?:ne\s+suis\s+pas|pas|aucune?)\s+allergi/i.test(n)) {
    return "Compris, aucune allergie n'a été ajoutée. Pour vérifier ou retirer une allergie déjà renseignée, passe par Réglages > Préférences.";
  }
  return null;
}

function isCompoundMultiIntent(raw) {
  const n = normFr(raw);
  if (/\b(?:liste du foyer|liste partagee|courses partagees|pas a la mienne|pas dans|sans l ajouter|sans l'ajouter|avant d ajouter|avant d'ajouter)\b/.test(n)) return true;
  let hits = 0;
  if (/\b(?:ajoute|mets|enleve|retire|coche)\b/.test(n) && /\b(?:course|liste|lait|oeuf|lessive|fraise|pomme)\b/.test(n)) hits++;
  if (/\b(?:note|mange|deplace|remplace|supprime)\b/.test(n) && /\b(?:midi|matin|soir|dejeuner|diner|gouter|riz|curry|poulet)\b/.test(n)) hits++;
  if (/\b(?:budget|ticket|objectif|allergi|vegetarien|sans chiffres|minuteur)\b/.test(n)) hits++;
  return hits >= 2;
}

function resolveDateToken(str, core) {
  const n = normFr(str);
  const td = core.todayStr();
  const iso = String(str || "").match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  if (/\b(?:apres[- ]?demain)\b/.test(n)) return core.shift(td, 2);
  if (/\b(?:demain|tomorrow)\b/.test(n)) return core.shift(td, 1);
  if (/\b(?:hier|yesterday|last night)\b/.test(n)) return core.shift(td, -1);
  if (/\b(?:aujourd|ce soir|ce midi|ce matin|tonight|this morning)\b/.test(n)) return td;
  const dm = n.match(/\b(\d{1,2})\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(\d{4}))?\b/);
  if (dm) {
    const day = Math.min(31, Math.max(1, +dm[1]));
    const month = FR_MONTHS[dm[2]];
    const year = dm[3] ? +dm[3] : +td.slice(0, 4);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  return td;
}

function resolveMealToken(str, fallback = "dinner") {
  const n = normFr(str);
  if (/\b(?:petit[- ]?dej|matin|bfast|breakfast)\b/.test(n)) return "bfast";
  if (/\b(?:midi|dejeuner|lunch)\b/.test(n)) return "lunch";
  if (/\b(?:soir|diner|dinner)\b/.test(n)) return "dinner";
  if (/\b(?:gouter|collation|snack)\b/.test(n)) return "snack";
  return fallback;
}

function findLocalFoodMacros(name, qty, unit, core) {
  const n = normFr(name);
  const f = (core.FOODS || []).find(x => normFr(x.name) === n || x._n?.includes(n));
  if (!f || !f.per100) return { kcal: 0, prot: 0, carb: 0, fat: 0, unknown: true };
  let grams = qty;
  const u = normFr(unit);
  if (u === "kg" || u === "l") grams = qty * 1000;
  else if (u === "dl") grams = qty * 100;
  else if (u === "cl") grams = qty * 10;
  else if (u !== "g" && u !== "ml") grams = qty * (f.serving || 100);
  const k = grams / 100;
  return {
    kcal: Math.round(f.per100.kcal * k),
    prot: +(f.per100.prot * k).toFixed(1),
    carb: +(f.per100.carb * k).toFixed(1),
    fat: +(f.per100.fat * k).toFixed(1),
    unknown: false,
  };
}

function safeReceiptLine(line, S, core) {
  if (!S.prefs?.noNumbers) return line;
  if (typeof core.coachSafeLanguage === "function") {
    const cleaned = core.coachSafeLanguage(line);
    if (cleaned) return cleaned;
  }
  return String(line || "")
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:k?cal|g\s*prot\.?|kg)\b/gi, "")
    .replace(/\(\s*[·,\s]*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function resolveShopListTarget(listName, core) {
  const S = core.getS();
  const activeId = core.v62ListKey();
  const activeRec = core.v62ListRecord?.(activeId);
  const activeLabel = core.v62ListName(activeRec);
  if (!listName) return { listId: activeId, listName: activeLabel };
  const q = normFr(listName);
  if (/^(?:moi|perso|personnelle|ma liste|la mienne)$/.test(q)) {
    return { listId: "me", listName: "Moi" };
  }
  const lists = Array.isArray(S.shopLists) ? S.shopLists : [];
  const hit = lists.find(l => {
    const nm = normFr(core.v62ListName(l));
    return nm === q || nm.includes(q) || (q.includes("foyer") && l.kind === "home");
  });
  if (hit) return { listId: hit.id, listName: core.v62ListName(hit) };
  return { error: `Liste « ${listName} » introuvable dans tes listes locales (disponibles : ${["Moi", ...lists.map(l => core.v62ListName(l))].join(", ")}). Rien n'a été ajouté.` };
}

/** Routeur Hybride Local Hors-Ligne (< 6 ms, 0 € API) avec garde-fous P0. */
export const RaviaLocalRouter = {
  route(rawText, core) {
    const t0 = performance.now();
    const txt = String(rawText || "").trim();
    const n = normFr(txt);
    const td = core.todayStr();
    const calls = [];

    // 0a. Prévision lecture seule ("qu'est-ce qui va manquer dans les prochains jours ?")
    if (/\b(?:va\s+manquer|vont\s+manquer|prevision\s+(?:achat|course|stock)|reassort|bientot\s+manquer)\b/.test(n)) {
      calls.push({ name: "pantry_predict_restock", args: { horizonDays: 5 } });
      return { handled: true, calls, ms: +(performance.now() - t0).toFixed(2) };
    }

    // 0b. Négation explicite → réponse locale sans aucune écriture
    const negReply = isNegatedNoOp(txt);
    if (negReply) {
      return { handled: true, calls: [], localReply: negReply, ms: +(performance.now() - t0).toFixed(2) };
    }

    // 0c. Condition / hypothèse non confirmée → zéro écriture locale (renvoi au Coach pour clarification)
    if (isConditionalOrHypothetical(txt)) {
      return { handled: false, calls: [], reason: "conditional", ms: +(performance.now() - t0).toFixed(2) };
    }

    // 0d. Négation mixte ("Je ne suis pas allergique aux pommes mais aux arachides") → déléguer au Coach
    if (/\b(?:ne\s+suis\s+pas|pas|jamais)\s+allergi/i.test(n)) {
      return { handled: false, calls: [], reason: "mixed_negation", ms: +(performance.now() - t0).toFixed(2) };
    }

    // 0e. Question / consultation lecture seule ou commande multi-intentions → laisser au modèle IA (zéro écriture locale)
    if (isQuestionOrReadOnly(txt) || isCompoundMultiIntent(txt)) {
      return { handled: false, calls: [], ms: +(performance.now() - t0).toFixed(2) };
    }

    // 1. Import URL recette publique (JSON-LD 0 € IA) — refuser le contournement paywall
    const urlMatch = txt.match(/https:\/\/[^\s]+/i);
    if (urlMatch && /\b(?:import|recette|ajouter|sauve|lis)\b/.test(n) && !/\b(?:abonnement|paywall|payant|contourne)\b/.test(n)) {
      calls.push({ name: "recipe_import", args: { url: urlMatch[0].replace(/[),.;]+$/, "") } });
      return { handled: true, calls, ms: +(performance.now() - t0).toFixed(2) };
    }

    // 2. Minuteur indépendant ("mets un minuteur de 12 min", "lance un timer de 5 minutes")
    const timerM = n.match(/\b(?:mets?|lance|demarre|regle|ajoute)\s+(?:un\s+)?(?:minuteur|timer|chrono)\s+(?:de\s+)?(\d+(?:[.,]\d+)?)\s*(h|heure|heures|min|minutes?|s|sec|secondes?)\b/);
    if (timerM) {
      const val = parseFloat(timerM[1].replace(",", "."));
      const u = timerM[2];
      const args = u.startsWith("h") ? { minutes: val * 60 } : u.startsWith("s") ? { seconds: val } : { minutes: val };
      calls.push({ name: "cook_timer", args });
      return { handled: true, calls, ms: +(performance.now() - t0).toFixed(2) };
    }

    // 3. Eau bue ("ajoute deux verres d'eau aujourd'hui", "j'ai bu 500 ml d'eau") — distinct de l'objectif d'eau
    if (!/\bobjectif\b/.test(n)) {
      const waterGlassM = n.match(/\b(?:ajoute|note|j ai bu|jai bu|bu)\s+(\d+|un|une|deux|trois|quatre|cinq|six|sept|huit)\s+verres?\s+d\s*eau\b/);
      const waterMlM = n.match(/\b(?:ajoute|note|j ai bu|jai bu|bu)\s+(\d+(?:[.,]\d+)?)\s*(ml|cl|l|litres?)\s+d\s*eau\b/);
      if (waterGlassM) {
        const g = FR_NUM_WORDS[waterGlassM[1]] || parseInt(waterGlassM[1], 10) || 1;
        calls.push({ name: "water_log", args: { glasses: g, date: resolveDateToken(txt, core), op: "add" } });
        return { handled: true, calls, ms: +(performance.now() - t0).toFixed(2) };
      }
      if (waterMlM) {
        const v = parseFloat(waterMlM[1].replace(",", "."));
        const u = waterMlM[2];
        const ml = u.startsWith("l") ? v * 1000 : u === "cl" ? v * 10 : v;
        calls.push({ name: "water_log", args: { ml: Math.round(ml), date: resolveDateToken(txt, core), op: "add" } });
        return { handled: true, calls, ms: +(performance.now() - t0).toFixed(2) };
      }
    }

    // 4. Budget & Enseigne (ordre explicite uniquement : "fixe mon budget courses à 45 € chez Lidl")
    const budgetRx = /\b(?:passe|fixe|mets?|change|regle|definis?)\s+(?:mon\s+|le\s+)?(?:budget|limite)(?:\s+courses?)?[^0-9]{0,20}(\d+(?:[.,]\d+)?)\s*(?:€|eur|euros?)?(?:.*?\bchez\s+([a-z0-9 '&-]{2,24}))?/i;
    const bm = txt.match(budgetRx);
    if (bm) {
      const store = bm[2] ? bm[2].trim().replace(/[.,!?]+$/, "") : undefined;
      calls.push({ name: "budget_set", args: { weeklyBudget: parseFloat(bm[1].replace(",", ".")), ...(store ? { store } : {}) } });
    }

    // 5. Allergies explicites (distinctes des simples goûts/refus) — support complet des listes multiples ("arachides et noix", "lait, œufs et soja")
    const allergyRx = /\b(?:(?:je\s+suis\s+)?allergique|j['’]?ai\s+une\s+allergie|allergie)\s+([\p{L}0-9'’,;\/ -]{2,140})/giu;
    const allergies = [];
    let am;
    while ((am = allergyRx.exec(txt))) {
      const before = normFr(txt.slice(Math.max(0, am.index - 20), am.index));
      if (/\b(?:pas|plus|non|jamais|aucune?)\s*$/.test(before)) continue;
      for (const item of parseFoodPreferenceList(am[1])) {
        if (!allergies.some(x => normFr(x) === normFr(item))) allergies.push(item);
      }
    }

    // 6. Préférences : aversions / goûts / temps max explicite — support listes multiples
    const dislikeRx = /\b(?:je\s+)?(?:d[ée]teste|n['’]?aime\s+pas|refuse|horreur\s+(?:de|du|des))\s+([\p{L}0-9'’,;\/ -]{2,140})/giu;
    const disliked = [];
    let dm;
    while ((dm = dislikeRx.exec(txt))) {
      for (const item of parseFoodPreferenceList(dm[1])) {
        if (!disliked.some(x => normFr(x) === normFr(item))) disliked.push(item);
      }
    }
    const likeRx = /\b(?:j['’]?adore|j['’]?aime\s+beaucoup)\s+([\p{L}0-9'’,;\/ -]{2,140})/giu;
    const liked = [];
    let lm;
    while ((lm = likeRx.exec(txt))) {
      for (const item of parseFoodPreferenceList(lm[1])) {
        if (!liked.some(x => normFr(x) === normFr(item))) liked.push(item);
      }
    }
    const explicitTimeMatch = /\b(?:fixe|passe|mets?|regle|je\s+veux\s+toujours\s+cuisiner|temps\s+max)\b/.test(n)
      ? n.match(/\b(?:a\s+|en\s+|max(?:imum)?\s+|moins\s+de\s+)?(\d{1,2})\s*(?:min|minutes?)\b/)
      : null;

    if (allergies.length || disliked.length || liked.length || explicitTimeMatch) {
      const args = {};
      if (allergies.length) args.addAllergies = allergies;
      if (disliked.length) args.addDisliked = disliked;
      if (liked.length) args.addLikes = liked;
      if (explicitTimeMatch) args.maxMinutes = [15, 30, 45, 60].find(v => v >= +explicitTimeMatch[1]) || 60;
      calls.push({ name: "prefs_update", args });
    }

    // 7. Déplacer un repas ("déplace le curry de ce soir à demain midi")
    const moveRx = /\b(?:deplace|decale|bouge|reporte)\s+(?:le\s+|la\s+|l['’]|mon\s+|ma\s+)?(.+?)\s+(?:a|vers|pour)\s+(.+)$/i;
    const mm = n.match(moveRx);
    if (mm) {
      const srcPart = mm[1], dstPart = mm[2];
      const fromDate = resolveDateToken(srcPart, core);
      const fromMeal = resolveMealToken(srcPart, "dinner");
      const toDate = resolveDateToken(dstPart, core);
      const toMeal = resolveMealToken(dstPart, fromMeal);
      const moveAll = /\b(?:entier|complet|tout)\b/.test(srcPart);
      const cleanName = moveAll ? "" : srcPart
        .replace(/\b(?:de|du|d)\s+(?:ce soir|ce midi|ce matin|demain|hier|aujourd hui|diner|dejeuner|petit dej|gouter)\b/g, "")
        .replace(/\b(?:ce soir|ce midi|ce matin|demain|hier|diner|dejeuner|petit dej|gouter)\b/g, "")
        .trim();
      calls.push({ name: "meal_move", args: { name: cleanName, moveAll, fromDate, fromMeal, toDate, toMeal } });
    }

    // 8. Supprimer un repas/goûter ("supprime mon goûter", "retire le pain du petit-déjeuner")
    const delRx = /^(?:supprime|retire|enleve|efface)\s+(?:juste\s+)?(?:mon\s+|ma\s+|mes\s+|le\s+|la\s+|l['’])?(.+)$/i;
    const delm = !mm && n.match(delRx);
    if (delm && /\b(?:gouter|collation|petit[- ]?dej|matin|dejeuner|midi|diner|soir)\b/.test(delm[1])) {
      const date = resolveDateToken(delm[1], core);
      const meal = resolveMealToken(delm[1], "snack");
      const itemName = delm[1].replace(/\b(?:du|de|d|au|ce|mon|ma)\b/g, " ")
        .replace(/\b(?:gouter|collation|petit[- ]?dej\w*|matin|dejeuner|midi|diner|soir|hier|aujourd hui|demain)\b/g, "").trim();
      calls.push({ name: "meal_delete", args: { date, meal, name: itemName } });
    }

    // 9. Annoncer au groupe / colocs (NIV. 2 confirmation 1-tap + pare-feu vie privée)
    const grpRx = /\b(?:dis|previen[st]|envoie|ecris|publie)\s+(?:aux?\s+|dans\s+)?(colocs?|groupe|proches?|famille)\s*(?:que\s+|qu['’]|:\s*)?(.+)$/i;
    const gm = txt.match(grpRx);
    if (gm && !/\bpas\s+dans\b/i.test(txt)) {
      const targetRaw = gm[1].trim();
      const msg = gm[2].trim();
      const isStore = /\b(?:je suis chez|je passe chez|au magasin)\s+([a-z0-9 '&-]+)/i.exec(msg);
      const groupName = /^(?:groupe|proches?)$/i.test(targetRaw) ? undefined : targetRaw;
      calls.push({
        name: "group_post_chat",
        args: {
          text: msg,
          cardType: isStore ? "shop_alert" : /\b(?:plus de|fini le|fini la)\b/i.test(msg) ? "pantry" : "text",
          ...(isStore ? { store: isStore[1].trim() } : {}),
          ...(groupName ? { groupName } : {}),
        },
      });
    }

    // 10. Stock : fini / entamé / congelé (affirmations strictes uniquement)
    if (!gm) {
      const finM = txt.match(/^(?:j['’]?ai\s+fini|on\s+a\s+fini|il\s+n['’]?y\s+a\s+plus|y\s+a\s+plus|plus\s+de)\s+(?:de\s+|du\s+|de\s+la\s+|des\s+|d['’]|le\s+|la\s+|l['’]|les\s+)?([\p{L}' -]{2,35})$/iu);
      if (finM) calls.push({ name: "pantry_set_state", args: { name: finM[1].trim().replace(/[.,!?]+$/, ""), state: "finished" } });
      const openM = txt.match(/\b(?:j['’]?ai\s+(?:entam[eé]|ouvert)|on\s+a\s+(?:entam[eé]|ouvert))\s+(?:le\s+|la\s+|l['’]|les\s+|du\s+|de\s+la\s+)?([\p{L}' -]{2,35})/iu)
        || txt.match(/^([\p{L}' -]{2,30})\s+entam[eé]e?s?$/iu);
      if (openM) calls.push({ name: "pantry_set_state", args: { name: openM[1].trim().replace(/[.,!?]+$/, ""), state: "opened" } });
      const frzM = txt.match(/\b(?:j['’]?ai\s+congel[eé]|mis\s+au\s+cong[eé]l(?:ateur)?)\s+(?:le\s+|la\s+|l['’]|les\s+|du\s+)?([\p{L}' -]{2,35})/iu);
      if (frzM) calls.push({ name: "pantry_set_state", args: { name: frzM[1].trim().replace(/[.,!?]+$/, ""), state: "frozen" } });
    }

    // 11. Mode Mains Sales ("Lance le mode Mains Sales pour le gratin")
    if (/\b(?:mode\s+mains\s+sales|lance\s+la\s+cuisine|cuisiner\s+mains\s+libres)\b/.test(n)) {
      const recM = txt.match(/\b(?:pour|sur|avec|de)\s+(?:le\s+|la\s+|l['’]|les\s+)?([\p{L}0-9' -]{2,40})$/iu);
      calls.push({ name: "cook_start_mode", args: recM ? { recipeName: recM[1].trim().replace(/[.,!?]+$/, "") } : {} });
    }

    // 12. Ajout rapide simple local (courses avec protection virgules décimales, ou journal simple)
    if (!calls.length) {
      const shopAddM = txt.match(/^(?:ajoute|mets?)\s+(.+?)\s+(?:aux|sur\s+(?:ma|la)|dans\s+(?:ma|mes|la))\s+(?:liste\s+de\s+)?courses?$/i);
      if (shopAddM) {
        const items = splitShopItems(shopAddM[1]);
        if (items.length) calls.push({ name: "shop_manage", args: { op: "add", items } });
      }
      const logM = txt.match(/^(?:ajoute|note|j['’]?ai\s+mang[eé])\s+(\d+(?:[.,]\d+)?\s*(?:g|ml|kg|l|cl|dl|pot|tranche|verre|bol|portion|part|pi[eè]ce)?s?\s*(?:de\s+|d['’])?[\p{L}' -]{2,35})(?:\s+(?:au|a|pour\s+le|ce)\s+(petit[- ]?d[eé]j\w*|matin|midi|d[eé]jeuner|soir|d[iî]ner|go[uû]ter|collation))?$/iu);
      if (logM && !shopAddM) {
        const parsed = parseNaturalIngredient(logM[1]);
        if (parsed && parsed.name.length >= 2) {
          const meal = resolveMealToken(logM[2] || "", core.mealByHour?.() || "lunch");
          const macros = findLocalFoodMacros(parsed.name, parsed.qty, parsed.unit, core);
          if (!macros.unknown) {
            calls.push({
              name: "meal_log",
              args: { name: parsed.name, qty: parsed.qty, unit: parsed.unit, meal, date: td, ...macros },
            });
          }
        }
      }
    }

    return { handled: calls.length > 0, calls, ms: +(performance.now() - t0).toFixed(2) };
  },
};

function applyInverseOp(op, core) {
  const S = core.getS();
  switch (op.op) {
    case "shop_del": {
      const rows = core.v62ShopRows(op.listId).filter(x => !op.ids.includes(x.id));
      core.v62SetShopRows(op.listId, rows);
      return true;
    }
    case "shop_restore_list": {
      core.v62SetShopRows(op.listId, op.rows);
      return true;
    }
    case "shop_aisle_restore": {
      S.shopByAisle = op.prev;
      return true;
    }
    case "meal_del": {
      const list = S.days[op.date]?.[op.meal];
      if (Array.isArray(list)) {
        S.days[op.date][op.meal] = list.filter(x => !op.ids.includes(x._v65Id));
        core.pruneDay(op.date);
      }
      return true;
    }
    case "meal_restore_items": {
      const list = core.dayData(op.date)[op.meal];
      for (const item of op.items) list.push(item);
      return true;
    }
    case "meal_move_back": {
      const dst = S.days[op.toDate]?.[op.toMeal];
      if (Array.isArray(dst)) {
        S.days[op.toDate][op.toMeal] = dst.filter(x => !op.ids.includes(x._v65Id));
        core.pruneDay(op.toDate);
      }
      const src = core.dayData(op.fromDate)[op.fromMeal];
      for (const item of op.origItems) src.push(item);
      return true;
    }
    case "meal_replace_back": {
      const list = S.days[op.date]?.[op.meal];
      if (Array.isArray(list)) {
        const idx = list.findIndex(x => x._v65Id === op.newId);
        if (idx >= 0) list.splice(idx, 1, op.prevItem);
      }
      return true;
    }
    case "meal_patch_back": {
      const list = S.days[op.date]?.[op.meal];
      const hit = Array.isArray(list) ? list.find(x => x._v65Id === op.id || (x.name === op.name && x.addedAt === op.addedAt)) : null;
      if (hit) Object.assign(hit, op.prev);
      return true;
    }
    case "pantry_del": {
      S.pantry = S.pantry.filter(x => !op.ids.includes(x.id));
      return true;
    }
    case "pantry_restore_item": {
      const idx = S.pantry.findIndex(x => x.id === op.item.id);
      if (idx >= 0) S.pantry[idx] = op.item;
      else S.pantry.push(op.item);
      return true;
    }
    case "receipt_del": {
      S.receiptImports = (S.receiptImports || []).filter(x => x.id !== op.id);
      S.prices = (S.prices || []).filter(x => x.id !== op.id);
      core.v55RenderWeeklySpend?.();
      return true;
    }
    case "receipt_restore": {
      const hit = (S.receiptImports || []).find(x => x.id === op.id);
      if (hit && op.prev) Object.assign(hit, op.prev);
      core.v55RenderWeeklySpend?.();
      return true;
    }
    case "water_restore": {
      if (op.prev == null) delete S.water[op.date];
      else S.water[op.date] = op.prev;
      return true;
    }
    case "weight_restore": {
      S.weights = op.prevWeights;
      if (S.profile) S.profile.weight = op.prevProfileWeight;
      core.renderWeight?.();
      return true;
    }
    case "dish_del": {
      S.dishes = (S.dishes || []).filter(x => x.id !== op.id);
      return true;
    }
    case "budget_restore": {
      S.prefs.weeklyBudget = op.prevBudget;
      if (op.addedStoreId) S.stores = (S.stores || []).filter(x => x.id !== op.addedStoreId);
      return true;
    }
    case "goals_restore": {
      S.goals = op.prevGoals;
      S.waterGoal = op.prevWaterGoal;
      S.goalsConfigured = op.prevConfigured;
      return true;
    }
    case "prefs_restore": {
      Object.assign(S.prefs, op.prevFields);
      return true;
    }
    case "memory_restore": {
      S.memory = op.prevMemory;
      S.memorySemantic = op.prevSemantic;
      if (op.prevLikes) S.prefs.likes = op.prevLikes;
      return true;
    }
    default:
      return false;
  }
}

function formatSlotFr(date, meal, core) {
  const td = core.todayStr();
  const tom = core.shift(td, 1);
  const yest = core.shift(td, -1);
  const mLabel = core.mealName(meal).toLowerCase();
  if (date === td) {
    if (meal === "bfast") return "ce matin";
    if (meal === "lunch") return "ce midi";
    if (meal === "dinner") return "ce soir";
    return "au goûter aujourd'hui";
  }
  if (date === tom) {
    if (meal === "bfast") return "demain matin";
    if (meal === "lunch") return "demain midi";
    if (meal === "dinner") return "demain soir";
    return "demain au goûter";
  }
  if (date === yest) return `hier (${mLabel})`;
  return `${mLabel} (${date})`;
}

/** Empreinte déterministe d'un créneau repas pour détecter toute modification entre l'aperçu et la confirmation (TOCTOU). */
export function mealSlotSignature(list) {
  const rows = Array.isArray(list) ? list : [];
  return JSON.stringify(rows.map(x => [
    x?._v65Id || "",
    normFr(x?.name || ""),
    Number.isFinite(Number(x?.qty)) ? Number(x.qty) : null,
    normFr(x?.unit || ""),
    !!x?.planned,
    Number.isFinite(Number(x?.kcal)) ? Number(x.kcal) : null,
    x?.addedAt ?? null,
  ]));
}

function localConfirmSlotKey(defName, args, core) {
  const td = core.todayStr();
  if (defName === "meal_move") {
    return {
      date: resolveDateToken(args.fromDate || td, core),
      meal: ["bfast", "lunch", "dinner", "snack"].includes(args.fromMeal) ? args.fromMeal : "dinner",
    };
  }
  if (defName === "meal_delete") {
    return {
      date: resolveDateToken(args.date || td, core),
      meal: ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : "snack",
    };
  }
  if (defName === "meal_swap") {
    return {
      date: resolveDateToken(args.date || td, core),
      meal: ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : "dinner",
    };
  }
  return null;
}

function prepareLocalMealConfirm(defName, args, core, blocked) {
  const S = core.getS();
  const td = core.todayStr();
  if (defName === "meal_move") {
    const fromDate = resolveDateToken(args.fromDate || td, core);
    const toDate = resolveDateToken(args.toDate || td, core);
    const fromMeal = ["bfast", "lunch", "dinner", "snack"].includes(args.fromMeal) ? args.fromMeal : "dinner";
    const toMeal = ["bfast", "lunch", "dinner", "snack"].includes(args.toMeal) ? args.toMeal : fromMeal;
    const fromList = S.days[fromDate]?.[fromMeal];
    if (!Array.isArray(fromList) || !fromList.length) {
      return { error: `Aucun plat trouvé sur ${core.mealName(fromMeal).toLowerCase()} (${fromDate}). Rien n'a été déplacé.` };
    }
    const needle = core.intentText(args.name || "");
    const moveAll = args.moveAll === true || !needle;
    let matched = [];
    if (moveAll) {
      matched = fromList;
    } else {
      const idx = fromList.findIndex(x => core.intentText(x.name).includes(needle));
      if (idx < 0) {
        return { error: `« ${args.name} » est introuvable dans ${core.mealName(fromMeal).toLowerCase()} (${fromDate}). Rien n'a été déplacé.` };
      }
      matched = [fromList[idx]];
    }
    const slotSignature = mealSlotSignature(fromList);
    const fromLabel = formatSlotFr(fromDate, fromMeal, core);
    const toLabel = formatSlotFr(toDate, toMeal, core);
    const title = moveAll
      ? `${core.mealName(fromMeal)} entier (${matched.map(x => x.name).join(", ")})`
      : matched[0].name;
    return {
      pending: {
        kind: "local",
        name: "meal_move",
        args: { ...args, name: moveAll ? "" : matched[0].name, moveAll, fromDate, fromMeal, toDate, toMeal, _previewSlotSig: slotSignature },
        slotSignature,
        previewItems: matched.map(x => x.name),
        previewText: `${title} : ${fromLabel} → ${toLabel}`,
      },
    };
  }

  if (defName === "meal_delete") {
    const date = resolveDateToken(args.date || td, core);
    const meal = ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : "snack";
    const list = S.days[date]?.[meal];
    if (!Array.isArray(list) || !list.length) {
      return { error: `Rien à supprimer dans ${core.mealName(meal).toLowerCase()} (${date}).` };
    }
    const slotSignature = mealSlotSignature(list);
    const needle = core.intentText(args.name || "");
    const slotLabel = formatSlotFr(date, meal, core);
    if (needle) {
      const hit = list.find(x => core.intentText(x.name).includes(needle));
      if (!hit) {
        return { error: `« ${args.name} » est introuvable dans ${core.mealName(meal).toLowerCase()} (${date}). Rien n'a été supprimé.` };
      }
      return {
        pending: {
          kind: "local",
          name: "meal_delete",
          args: { ...args, date, meal, name: hit.name, _previewSlotSig: slotSignature },
          slotSignature,
          previewItems: [hit.name],
          previewText: `Supprimer « ${hit.name} » (${slotLabel})`,
        },
      };
    }
    return {
      pending: {
        kind: "local",
        name: "meal_delete",
        args: { ...args, date, meal, name: "", _previewSlotSig: slotSignature },
        slotSignature,
        previewItems: list.map(x => x.name),
        previewText: `Supprimer tout le repas (${slotLabel}) : ${list.map(x => x.name).join(", ")}`,
      },
    };
  }

  if (defName === "meal_swap") {
    const newName = String(args.newName || "").trim();
    if (!newName || blocked(newName)) {
      return { error: newName ? `Remplacement bloqué (allergies/préférences) : ${newName}` : "Nouveau plat manquant." };
    }
    const date = resolveDateToken(args.date || td, core);
    const meal = ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : "dinner";
    const list = S.days[date]?.[meal];
    if (!Array.isArray(list) || !list.length) {
      return { error: `Aucun plat à remplacer dans ${core.mealName(meal).toLowerCase()} (${date}).` };
    }
    const oldNeedle = core.intentText(args.oldName || "");
    const idx = oldNeedle ? list.findIndex(x => core.intentText(x.name).includes(oldNeedle)) : 0;
    if (idx < 0) {
      return { error: `« ${args.oldName} » est introuvable dans ${core.mealName(meal).toLowerCase()} (${date}). Rien n'a été remplacé.` };
    }
    const slotSignature = mealSlotSignature(list);
    const slotLabel = formatSlotFr(date, meal, core);
    return {
      pending: {
        kind: "local",
        name: "meal_swap",
        args: { ...args, date, meal, oldName: list[idx].name, newName, _previewSlotSig: slotSignature },
        slotSignature,
        previewItems: [list[idx].name],
        previewText: `Remplacer « ${list[idx].name} » par « ${newName} » (${slotLabel})`,
      },
    };
  }
  return null;
}

/** Bus d'exécution transactionnel idempotent avec Undo chirurgical hors-ordre, confirmation 1-tap locale anti-TOCTOU & Pare-feu Privé. */
export const RaviaActionBus = {
  executeBatch(calls = [], core, { confirmedGroup = false, confirmedLocal = false, bypassIdempotency = false } = {}) {
    const S = core.getS();
    const receiptId = core.uid();
    const results = [];
    const pendingConfirm = [];
    const inverseOps = [];
    let mutated = false;
    let staleRefreshed = false;
    const td = core.todayStr();
    const blocked = name => typeof core.prefBlockedFood === "function" && core.prefBlockedFood(name, S.prefs);
    const now = Date.now();

    // Nettoyer le cache d'idempotence expiré
    for (const [k, ts] of _recentExecMap.entries()) {
      if (now - ts > IDEMPOTENCY_MS) _recentExecMap.delete(k);
    }

    const pushResult = msg => {
      const cleaned = safeReceiptLine(msg, S, core);
      if (cleaned) results.push(cleaned);
    };

    for (const rawCall of (Array.isArray(calls) ? calls : [])) {
      const def = TOOL_MAP.get(rawCall?.name);
      if (!def) continue;
      const args = rawCall.args && typeof rawCall.args === "object" ? rawCall.args : {};

      // Confirmation 1-tap locale pour les déplacements / suppressions / remplacements de repas (jamais d'écriture silencieuse)
      if (def.confirmLocal) {
        if (!confirmedLocal) {
          const prep = prepareLocalMealConfirm(def.name, args, core, blocked);
          if (prep?.error) {
            pushResult(prep.error);
          } else if (prep?.pending) {
            pendingConfirm.push(prep.pending);
          }
          continue;
        }
        // Vérification anti-TOCTOU : si le créneau repas a changé entre l'aperçu et la confirmation,
        // ne rien modifier et renvoyer un nouvel aperçu actualisé à confirmer.
        const expectedSig = typeof rawCall.slotSignature === "string"
          ? rawCall.slotSignature
          : (typeof args._previewSlotSig === "string" ? args._previewSlotSig : null);
        if (expectedSig !== null) {
          const slotRef = localConfirmSlotKey(def.name, args, core);
          const currentSig = slotRef ? mealSlotSignature(S.days[slotRef.date]?.[slotRef.meal]) : null;
          if (currentSig !== expectedSig) {
            staleRefreshed = true;
            const cleanArgs = { ...args };
            delete cleanArgs._previewSlotSig;
            const refreshed = prepareLocalMealConfirm(def.name, cleanArgs, core, blocked);
            if (refreshed?.pending) {
              pendingConfirm.push({ ...refreshed.pending, staleRefreshed: true });
              pushResult("Le repas a changé depuis l'aperçu : rien n'a été modifié. Vérifie et confirme le nouvel aperçu ci-dessous.");
            } else {
              pushResult(`Le repas a changé depuis l'aperçu : ${refreshed?.error || "rien n'a été modifié."}`);
            }
            continue;
          }
        }
      }

      // Idempotence sur les écritures (évite les doublons après timeout/répétition)
      if (!bypassIdempotency && def.level === 1 && !args.forceDuplicate) {
        const sig = `${def.name}:${JSON.stringify(args)}`;
        if (_recentExecMap.has(sig)) {
          pushResult(`Action déjà appliquée récemment (${def.name}) — aucun doublon créé.`);
          continue;
        }
        _recentExecMap.set(sig, now);
      }

      // Niveau 2 : actions Groupe → TOUJOURS filtrées sur TOUS les champs + confirmation 1-tap
      if (def.level === 2 && !confirmedGroup) {
        const { args: safeArgs, redacted } = sanitizeGroupPayload(args);
        const meGroups = Array.isArray(core.v61Me()?.groups) ? core.v61Me().groups : [];
        const activeGrp = core.v61Group();
        const availableGroups = activeGrp
          ? [activeGrp, ...meGroups.filter(g => g.gid !== activeGrp.gid)].map(g => ({ gid: g.gid, name: g.name || g.gid }))
          : meGroups.map(g => ({ gid: g.gid, name: g.name || g.gid }));

        // Résoudre le groupe cible si nommé explicitement
        let resolvedGroup = null;
        if (safeArgs.groupName) {
          const q = normFr(safeArgs.groupName);
          resolvedGroup = availableGroups.find(g => normFr(g.name).includes(q) || q.includes(normFr(g.name))) || null;
          if (resolvedGroup) safeArgs.gid = resolvedGroup.gid;
        } else if (activeGrp?.gid) {
          resolvedGroup = { gid: activeGrp.gid, name: activeGrp.name || activeGrp.gid };
          safeArgs.gid = resolvedGroup.gid;
        } else if (availableGroups.length === 1) {
          resolvedGroup = availableGroups[0];
          safeArgs.gid = resolvedGroup.gid;
        }

        const targetLabel = resolvedGroup ? ` [${resolvedGroup.name}]` : (availableGroups.length > 1 ? " [choisis le groupe]" : "");
        const optPreview = Array.isArray(safeArgs.options) && safeArgs.options.length ? ` · Options : ${safeArgs.options.join(" / ")}` : "";
        const partPreview = Array.isArray(safeArgs.participants) && safeArgs.participants.length
          ? ` (payeur : ${safeArgs.payer || "moi"} · entre ${safeArgs.participants.join(", ")})`
          : " (participants à préciser)";

        pendingConfirm.push({
          kind: "group",
          name: def.name,
          args: safeArgs,
          redacted,
          availableGroups,
          needsGroupChoice: !safeArgs.gid && availableGroups.length > 1,
          previewText: def.name === "group_post_chat"
            ? `Envoyer${targetLabel} : « ${safeArgs.text || ""} »${optPreview}${redacted ? " (données privées masquées)" : ""}`
            : def.name === "group_split_expense"
              ? `Partager dépense${targetLabel} « ${safeArgs.label || "Courses"} » (${Number(safeArgs.total || 0).toFixed(2)} €)${partPreview}${redacted ? " (données privées masquées)" : ""}`
              : def.name === "group_set_challenge"
                ? `Mettre à jour TON pacte personnel${targetLabel} : « ${safeArgs.title || ""} »${redacted ? " (données privées masquées)" : ""}`
                : `${safeArgs.op === "del" ? "Retirer" : "Ajouter"} « ${safeArgs.name || ""} » (${safeArgs.scope === "pantry" ? "frigo partagé" : "courses partagées"})${targetLabel}${redacted ? " (données privées masquées)" : ""}`,
        });
        continue;
      }

      switch (def.name) {
        case "prefs_update": {
          const prevFields = {
            disliked: [...(S.prefs.disliked || [])],
            dislikedChips: [...(S.prefs.dislikedChips || [])],
            avoidOther: S.prefs.avoidOther || "",
            likes: [...(S.prefs.likes || [])],
            allergies: [...(S.prefs.allergies || [])],
            allergyOther: S.prefs.allergyOther || "",
            maxMinutes: S.prefs.maxMinutes,
            noNumbers: S.prefs.noNumbers,
            householdSize: S.prefs.householdSize,
            diet: S.prefs.diet,
            saved: S.prefs.saved,
          };
          const expandList = arr => (Array.isArray(arr) ? arr : []).flatMap(x => parseFoodPreferenceList(String(x || "")));
          const addD = expandList(args.addDisliked);
          const remD = expandList(args.removeDisliked).map(normFr);
          const addL = expandList(args.addLikes);
          const remL = expandList(args.removeLikes).map(normFr);
          const addAll = expandList(args.addAllergies);
          const parts = [];

          if (addD.length) {
            S.prefs.disliked = [...new Set([...(S.prefs.disliked || []), ...addD])];
            S.prefs.avoidOther = [...new Set([...(S.prefs.avoidOther ? S.prefs.avoidOther.split(/,\s*/) : []), ...addD])].filter(Boolean).join(", ");
            S.prefs.likes = (S.prefs.likes || []).filter(x => !addD.some(d => normFr(d) === normFr(x)));
            parts.push(`refus ajouté : ${addD.join(", ")}`);
          }
          if (remD.length) {
            S.prefs.disliked = (S.prefs.disliked || []).filter(x => !remD.includes(normFr(x)));
            S.prefs.dislikedChips = (S.prefs.dislikedChips || []).filter(x => !remD.includes(normFr(x)));
            if (S.prefs.avoidOther) {
              S.prefs.avoidOther = S.prefs.avoidOther.split(/,\s*/).filter(x => x && !remD.includes(normFr(x))).join(", ");
            }
            parts.push(`retiré des aliments évités : ${args.removeDisliked.join(", ")}`);
          }
          if (addL.length) {
            S.prefs.likes = [...new Set([...(S.prefs.likes || []), ...addL])];
            parts.push(`aimé : ${addL.join(", ")}`);
          }
          if (remL.length) {
            S.prefs.likes = (S.prefs.likes || []).filter(x => !remL.includes(normFr(x)));
            parts.push(`retiré des goûts : ${args.removeLikes.join(", ")}`);
          }
          if (addAll.length) {
            const officialAdded = [];
            const otherAdded = [];
            for (const rawAl of addAll) {
              const key = mapAllergenKey(rawAl);
              if (key) {
                if (!(S.prefs.allergies || []).includes(key)) {
                  S.prefs.allergies = [...(S.prefs.allergies || []), key];
                }
                const label = core.PREF_ALLERGENS?.[key] || key;
                if (!officialAdded.includes(label)) officialAdded.push(label);
              } else if (!otherAdded.some(x => normFr(x) === normFr(rawAl))) {
                otherAdded.push(rawAl);
              }
            }
            if (otherAdded.length) {
              S.prefs.allergyOther = [...new Set([...(S.prefs.allergyOther ? S.prefs.allergyOther.split(/,\s*/) : []), ...otherAdded])].filter(Boolean).join(", ");
            }
            const allLabels = [...officialAdded, ...otherAdded];
            parts.push(`${allLabels.length > 1 ? "allergies enregistrées" : "allergie enregistrée"} : ${allLabels.join(", ")}`);
          }
          if (Number.isFinite(Number(args.maxMinutes)) && Number(args.maxMinutes) >= 0) {
            S.prefs.maxMinutes = [0, 15, 30, 45, 60].find(v => v >= Number(args.maxMinutes)) ?? 60;
            parts.push(`temps max : ${S.prefs.maxMinutes} min`);
          }
          if (typeof args.noNumbers === "boolean") {
            S.prefs.noNumbers = args.noNumbers;
            parts.push(args.noNumbers ? "mode sans chiffres activé" : "mode chiffré activé");
          }
          if (Number.isInteger(Number(args.householdSize)) && Number(args.householdSize) >= 1 && Number(args.householdSize) <= 6) {
            S.prefs.householdSize = Number(args.householdSize);
            parts.push(`foyer : ${S.prefs.householdSize} pers.`);
          }
          if (typeof args.diet === "string" && ["none", "vegetarian", "vegan", "pescatarian", "no-pork", "halal", "other"].includes(args.diet)) {
            S.prefs.diet = args.diet;
            parts.push(`régime : ${args.diet}`);
          }
          if (parts.length) {
            S.prefs.saved = true;
            inverseOps.push({ op: "prefs_restore", prevFields });
            mutated = true;
            pushResult(`Préférences mises à jour (${parts.join(" · ")})`);
          }
          break;
        }

        case "memory_save": {
          const fact = String(args.fact || "").trim().slice(0, 140);
          if (!fact) break;
          const cat = String(args.category || "habitude").slice(0, 24);
          inverseOps.push({
            op: "memory_restore",
            prevMemory: [...(S.memory || [])],
            prevSemantic: JSON.parse(JSON.stringify(S.memorySemantic || [])),
          });
          if (!Array.isArray(S.memorySemantic)) S.memorySemantic = [];
          S.memorySemantic.push({ id: core.uid(), category: cat, fact, date: td });
          if (S.memorySemantic.length > 60) S.memorySemantic = S.memorySemantic.slice(-60);
          if (!S.memory.some(x => normFr(x) === normFr(fact))) S.memory.push(fact);
          if (S.memory.length > 25) S.memory = S.memory.slice(-25);
          mutated = true;
          pushResult(`Retenu en mémoire (${cat}) : ${fact}`);
          break;
        }

        case "memory_delete": {
          const q = normFr(args.query || "");
          if (!q) break;
          const prevMemory = [...(S.memory || [])];
          const prevSemantic = JSON.parse(JSON.stringify(S.memorySemantic || []));
          const prevLikes = [...(S.prefs?.likes || [])];
          const nextMemory = prevMemory.filter(x => !normFr(x).includes(q));
          const nextSemantic = prevSemantic.filter(x => !normFr(x.fact || "").includes(q));
          let removedLikes = 0;
          if (args.includeLikes !== false && Array.isArray(S.prefs?.likes)) {
            const nextLikes = prevLikes.filter(x => !normFr(x).includes(q));
            removedLikes = prevLikes.length - nextLikes.length;
            S.prefs.likes = nextLikes;
          }
          const removedMem = (prevMemory.length - nextMemory.length) + (prevSemantic.length - nextSemantic.length);
          if (removedMem > 0 || removedLikes > 0) {
            S.memory = nextMemory;
            S.memorySemantic = nextSemantic;
            inverseOps.push({ op: "memory_restore", prevMemory, prevSemantic, prevLikes });
            mutated = true;
            pushResult(`Oublié définitivement : « ${args.query} » (${removedMem} note(s) mémoire${removedLikes ? `, ${removedLikes} goût(s)` : ""}).`);
          } else {
            pushResult(`Aucune mention de « ${args.query} » trouvée dans ta mémoire ou tes goûts.`);
          }
          break;
        }

        case "goals_update": {
          // Sécurité P0 : pas d'écriture automatique d'un objectif calorique restrictif (< 1200 kcal)
          if (args.kcal != null && Number.isFinite(+args.kcal) && +args.kcal < 1200) {
            pushResult("Par sécurité, je n'enregistre pas automatiquement un objectif calorique inférieur à 1 200 kcal/jour. Si tu as besoin d'un suivi particulier, parles-en avec un professionnel de santé.");
            break;
          }
          const prevGoals = { ...S.goals };
          const prevWaterGoal = S.waterGoal;
          const prevConfigured = S.goalsConfigured;
          const changedParts = [];
          let touchedNutrition = false;

          if (args.kcal != null && Number.isFinite(+args.kcal) && +args.kcal >= 1200) {
            S.goals.kcal = Math.round(core.clamp(+args.kcal, 1200, 8000));
            touchedNutrition = true;
            changedParts.push(`${S.goals.kcal} kcal`);
          }
          if (args.prot != null && Number.isFinite(+args.prot) && +args.prot >= 0) {
            S.goals.prot = Math.round(core.clamp(+args.prot, 0, 500));
            touchedNutrition = true;
            changedParts.push(`${S.goals.prot} g prot.`);
          }
          if (args.carb != null && Number.isFinite(+args.carb) && +args.carb >= 0) {
            S.goals.carb = Math.round(core.clamp(+args.carb, 0, 1000));
            touchedNutrition = true;
            changedParts.push(`${S.goals.carb} g gluc.`);
          }
          if (args.fat != null && Number.isFinite(+args.fat) && +args.fat >= 0) {
            S.goals.fat = Math.round(core.clamp(+args.fat, 0, 400));
            touchedNutrition = true;
            changedParts.push(`${S.goals.fat} g lip.`);
          }
          if (args.waterGoal != null && Number.isFinite(+args.waterGoal) && +args.waterGoal > 0) {
            // Normalisation auto : 1.5 -> 1500 ml ; 1500 -> 1500 ml
            const rawW = +args.waterGoal;
            const normalizedMl = rawW <= 10 ? Math.round(rawW * 1000) : Math.round(rawW);
            S.waterGoal = Math.round(core.clamp(normalizedMl, 500, 6000));
            changedParts.push(`objectif d'eau : ${(S.waterGoal / 1000).toFixed(2).replace(/\.?0+$/, "")} L (${S.waterGoal} ml)`);
          }
          if (changedParts.length) {
            if (touchedNutrition) S.goalsConfigured = true;
            inverseOps.push({ op: "goals_restore", prevGoals, prevWaterGoal, prevConfigured });
            mutated = true;
            pushResult(`Objectif mis à jour (${changedParts.join(" · ")})`);
          }
          break;
        }

        case "water_log": {
          const date = resolveDateToken(args.date || td, core);
          if (date > td) {
            pushResult("Tu pourras noter ton eau ce jour-là (pas d'enregistrement d'eau sur une date future).");
            break;
          }
          const prev = S.water[date];
          let deltaMl = 0;
          if (Number.isFinite(+args.ml) && +args.ml > 0) deltaMl = Math.round(core.clamp(+args.ml, 25, 6000));
          else if (Number.isFinite(+args.glasses) && +args.glasses > 0) deltaMl = Math.round(core.clamp(+args.glasses * 250, 50, 6000));
          if (deltaMl <= 0) break;
          const next = args.op === "set" ? deltaMl : core.clamp((S.water[date] || 0) + deltaMl, 0, 10000);
          S.water[date] = next;
          inverseOps.push({ op: "water_restore", date, prev });
          mutated = true;
          const gCount = Math.round(deltaMl / 250 * 10) / 10;
          pushResult(`Eau bue enregistrée (${date === td ? "aujourd'hui" : date}) : +${deltaMl} ml (~${gCount} verre${gCount > 1 ? "s" : ""}) · total bu : ${next} ml (objectif inchangé)`);
          break;
        }

        case "weight_log": {
          if (S.prefs?.noNumbers) {
            pushResult("Le mode sans chiffres est actif : je n'enregistre ni n'affiche de pesée chiffrée.");
            break;
          }
          const w = Number(args.weightKg);
          if (!Number.isFinite(w) || w < 20 || w > 400) {
            pushResult("Entre un poids valide (entre 20 et 400 kg).");
            break;
          }
          const date = resolveDateToken(args.date || td, core);
          const prevWeights = JSON.parse(JSON.stringify(S.weights || []));
          const prevProfileWeight = S.profile?.weight;
          S.weights = (S.weights || []).filter(x => x.date !== date);
          S.weights.push({ date, w: Math.round(w * 10) / 10 });
          S.weights.sort((a, b) => (a.date < b.date ? -1 : 1));
          if (S.profile) S.profile.weight = S.weights[S.weights.length - 1].w;
          inverseOps.push({ op: "weight_restore", prevWeights, prevProfileWeight });
          mutated = true;
          core.renderWeight?.();
          pushResult(`Pesée enregistrée (${date === td ? "aujourd'hui" : date}) : ${w.toFixed(1).replace(/\.0$/, "")} kg`);
          break;
        }

        case "budget_set": {
          const wb = core.clamp(core.num(args.weeklyBudget), 10, 1000);
          const prevBudget = S.prefs.weeklyBudget;
          let addedStoreId = null;
          S.prefs.weeklyBudget = Math.round(wb * 100) / 100;
          if (args.store && typeof args.store === "string") {
            const st = args.store.trim().slice(0, 40);
            if (st && !S.stores.some(x => normFr(x.brand || x.name) === normFr(st))) {
              addedStoreId = core.uid();
              S.stores.unshift({ id: addedStoreId, brand: st, name: st, town: S.storeTown || "", source: "coach" });
            }
          }
          inverseOps.push({ op: "budget_restore", prevBudget, addedStoreId });
          mutated = true;
          awardEthicalXp(S, core, "budget_ticket");
          pushResult(`Budget courses fixé à ${S.prefs.weeklyBudget} €/sem${args.store ? " (" + args.store + ")" : ""}`);
          break;
        }

        case "meal_log": {
          const name = String(args.name || "").trim().slice(0, 100);
          if (!name || blocked(name)) {
            if (name && blocked(name)) pushResult(`Refusé (préférences/allergies) : ${name}`);
            break;
          }
          const date = resolveDateToken(args.date || td, core);
          const meal = ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : (core.mealByHour?.() || "lunch");
          const hasExplicitQty = args.qty != null && Number.isFinite(Number(args.qty)) && Number(args.qty) > 0;
          const qty = hasExplicitQty ? Math.round(Number(args.qty) * 1000) / 1000 : null;
          const unit = String(args.unit || "portion").slice(0, 20);
          const fallback = hasExplicitQty ? findLocalFoodMacros(name, qty, unit, core) : { kcal: 0, prot: 0, carb: 0, fat: 0, unknown: true };
          const hasExplicitKcal = args.kcal != null && Number.isFinite(Number(args.kcal));
          const unknown = !hasExplicitKcal && fallback.unknown;
          const kcal = hasExplicitKcal ? Math.max(0, Number(args.kcal)) : (unknown ? 0 : fallback.kcal);
          const prot = args.prot != null && Number.isFinite(Number(args.prot)) ? Math.max(0, Number(args.prot)) : (unknown ? 0 : fallback.prot);
          const carb = args.carb != null && Number.isFinite(Number(args.carb)) ? Math.max(0, Number(args.carb)) : (unknown ? 0 : fallback.carb);
          const fat = args.fat != null && Number.isFinite(Number(args.fat)) ? Math.max(0, Number(args.fat)) : (unknown ? 0 : fallback.fat);
          const planned = args.planned === true || date > td;
          const _v65Id = core.uid();
          const entry = {
            _v65Id,
            name,
            qty: qty ?? 1,
            unit,
            brand: "coach",
            kcal, prot, carb, fat,
            ...(planned ? { planned: true, planId: "p_" + core.uid() } : {}),
            ...(unknown ? { unknown: true, hasNutrients: false } : {}),
            ...(!hasExplicitQty ? { qtyUnknown: true } : {}),
            addedAt: Date.now(),
          };
          core.dayData(date)[meal].push(entry);
          inverseOps.push({ op: "meal_del", date, meal, ids: [_v65Id] });
          mutated = true;
          if (!planned) awardEthicalXp(S, core, "serene_day");
          pushResult(`${name}${hasExplicitQty ? ` (${qty} ${unit})` : " (quantité non précisée)"} ${planned ? "prévu" : "ajouté"} (${core.mealName(meal).toLowerCase()}, ${date === td ? "aujourd'hui" : date})`);
          setTimeout(() => {
            const slot = document.querySelector(`[data-meal-open="${meal}"]`)?.closest(".meal");
            if (slot) animateMealDrop(slot, name, core, { S });
          }, 80);
          break;
        }

        case "meal_move": {
          const fromDate = resolveDateToken(args.fromDate || td, core);
          const toDate = resolveDateToken(args.toDate || td, core);
          const fromMeal = ["bfast", "lunch", "dinner", "snack"].includes(args.fromMeal) ? args.fromMeal : "dinner";
          const toMeal = ["bfast", "lunch", "dinner", "snack"].includes(args.toMeal) ? args.toMeal : fromMeal;
          const fromList = S.days[fromDate]?.[fromMeal];
          if (!Array.isArray(fromList) || !fromList.length) {
            pushResult(`Aucun plat trouvé sur ${core.mealName(fromMeal).toLowerCase()} (${fromDate}). Rien n'a été déplacé.`);
            break;
          }
          const needle = core.intentText(args.name || "");
          const moveAll = args.moveAll === true || !needle;
          let toMove = [];
          if (moveAll) {
            toMove = fromList.splice(0, fromList.length);
          } else {
            const idx = fromList.findIndex(x => core.intentText(x.name).includes(needle));
            if (idx < 0) {
              // P0 : Zéro mutation de substitution si le plat demandé n'existe pas !
              pushResult(`« ${args.name} » est introuvable dans ${core.mealName(fromMeal).toLowerCase()} (${fromDate}). Rien n'a été déplacé.`);
              break;
            }
            toMove = fromList.splice(idx, 1);
          }
          const destList = core.dayData(toDate)[toMeal];
          const movedIds = [];
          const origItems = toMove.map(x => JSON.parse(JSON.stringify(x)));
          for (const moved of toMove) {
            const exists = destList.some(x => normFr(x.name) === normFr(moved.name) && x.qty === moved.qty && normFr(x.unit) === normFr(moved.unit));
            if (!exists) {
              const id = moved._v65Id || core.uid();
              movedIds.push(id);
              destList.push({ ...moved, _v65Id: id, planned: toDate > td ? true : !!moved.planned });
            }
          }
          core.pruneDay(fromDate);
          inverseOps.push({ op: "meal_move_back", fromDate, fromMeal, toDate, toMeal, ids: movedIds, origItems });
          mutated = true;
          pushResult(`${toMove.map(x => x.name).join(", ")} déplacé → ${core.mealName(toMeal).toLowerCase()} (${toDate === td ? "aujourd'hui" : toDate})`);
          break;
        }

        case "meal_swap": {
          const newName = String(args.newName || "").trim();
          if (!newName || blocked(newName)) {
            pushResult(newName ? `Remplacement bloqué (allergies/préférences) : ${newName}` : "Nouveau plat manquant");
            break;
          }
          const date = resolveDateToken(args.date || td, core);
          const meal = ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : "dinner";
          const list = S.days[date]?.[meal];
          const oldNeedle = core.intentText(args.oldName || "");
          if (!Array.isArray(list) || !list.length) {
            pushResult(`Aucun plat à remplacer dans ${core.mealName(meal).toLowerCase()} (${date}).`);
            break;
          }
          const idx = oldNeedle ? list.findIndex(x => core.intentText(x.name).includes(oldNeedle)) : 0;
          if (idx < 0) {
            pushResult(`« ${args.oldName} » est introuvable dans ${core.mealName(meal).toLowerCase()} (${date}). Rien n'a été remplacé.`);
            break;
          }
          const prevItem = JSON.parse(JSON.stringify(list[idx]));
          const macros = findLocalFoodMacros(newName, 1, "portion", core);
          const newId = core.uid();
          const replacement = {
            _v65Id: newId,
            name: newName, qty: 1, unit: "portion", brand: "coach",
            kcal: args.kcal != null && Number.isFinite(+args.kcal) ? +args.kcal : macros.kcal,
            prot: args.prot != null && Number.isFinite(+args.prot) ? +args.prot : macros.prot,
            carb: args.carb != null && Number.isFinite(+args.carb) ? +args.carb : macros.carb,
            fat: args.fat != null && Number.isFinite(+args.fat) ? +args.fat : macros.fat,
            planned: prevItem.planned === true || date > td,
            ...(macros.unknown && args.kcal == null ? { unknown: true, hasNutrients: false } : {}),
          };
          list.splice(idx, 1, replacement);
          inverseOps.push({ op: "meal_replace_back", date, meal, newId, prevItem });
          mutated = true;
          pushResult(`${prevItem.name} remplacé par ${newName} (${core.mealName(meal).toLowerCase()}, ${date === td ? "aujourd'hui" : date}${replacement.planned ? ", prévu" : ""})`);
          break;
        }

        case "meal_update_qty": {
          const date = resolveDateToken(args.date || td, core);
          const meal = ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : null;
          const needle = core.intentText(args.name || "");
          const newQty = Number(args.qty);
          if (!needle || !(newQty > 0)) {
            pushResult("Précise l'aliment et la nouvelle quantité.");
            break;
          }
          let found = null, foundMeal = null;
          const searchMeals = meal ? [meal] : ["bfast", "lunch", "dinner", "snack"];
          for (const m of searchMeals) {
            const it = (S.days[date]?.[m] || []).find(x => core.intentText(x.name).includes(needle));
            if (it) { found = it; foundMeal = m; break; }
          }
          if (!found) {
            pushResult(`Aliment introuvable pour ajustement : ${args.name}. Rien n'a été modifié.`);
            break;
          }
          const targetUnit = args.unit ? String(args.unit).slice(0, 20) : found.unit;
          const ratio = convertUnitRatio(found.qty, found.unit, newQty, targetUnit);
          if (ratio === null) {
            pushResult(`Conversion impossible entre ${found.unit} et ${targetUnit} pour ${found.name}. Précise la quantité dans la même famille d'unité.`);
            break;
          }
          if (!found._v65Id) found._v65Id = core.uid();
          const prev = { qty: found.qty, unit: found.unit, kcal: found.kcal, prot: found.prot, carb: found.carb, fat: found.fat };
          found.qty = Math.round(newQty * 1000) / 1000;
          found.unit = targetUnit;
          if (!found.unknown) {
            ["kcal", "prot", "carb", "fat"].forEach(k => {
              if (Number.isFinite(found[k])) found[k] = +(found[k] * ratio).toFixed(1);
            });
          }
          inverseOps.push({ op: "meal_patch_back", date, meal: foundMeal, id: found._v65Id, name: found.name, addedAt: found.addedAt, prev });
          mutated = true;
          pushResult(`Quantité ajustée : ${found.name} → ${found.qty} ${found.unit}`);
          break;
        }

        case "meal_delete": {
          const date = resolveDateToken(args.date || td, core);
          const meal = ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : "snack";
          const list = S.days[date]?.[meal];
          if (!Array.isArray(list) || !list.length) {
            pushResult(`Rien à supprimer dans ${core.mealName(meal).toLowerCase()} (${date}).`);
            break;
          }
          const needle = core.intentText(args.name || "");
          if (needle) {
            const idx = list.findIndex(x => core.intentText(x.name).includes(needle));
            if (idx < 0) {
              pushResult(`« ${args.name} » est introuvable dans ${core.mealName(meal).toLowerCase()} (${date}). Rien n'a été supprimé.`);
              break;
            }
            const [rm] = list.splice(idx, 1);
            core.pruneDay(date);
            inverseOps.push({ op: "meal_restore_items", date, meal, items: [rm] });
            mutated = true;
            pushResult(`${rm.name} retiré de ${core.mealName(meal).toLowerCase()}`);
          } else {
            const removed = list.splice(0, list.length);
            core.pruneDay(date);
            inverseOps.push({ op: "meal_restore_items", date, meal, items: removed });
            mutated = true;
            pushResult(`${core.mealName(meal)} vidé (${removed.length} aliment${removed.length > 1 ? "s" : ""})`);
          }
          break;
        }

        case "meal_mark_eaten": {
          const date = resolveDateToken(args.date || td, core);
          const meal = ["bfast", "lunch", "dinner", "snack"].includes(args.meal) ? args.meal : "dinner";
          const list = S.days[date]?.[meal] || [];
          const needle = core.intentText(args.name || "");
          const targets = needle
            ? list.filter(x => x.planned && core.intentText(x.name).includes(needle))
            : list.filter(x => x.planned);
          if (!targets.length) {
            pushResult(`Aucun repas prévu correspondant à confirmer sur ${core.mealName(meal).toLowerCase()} (${date}).`);
            break;
          }
          // P1 : marquer uniquement le plat prévu comme mangé, SANS supprimer tout un lot du garde-manger
          for (const it of targets) {
            if (!it._v65Id) it._v65Id = core.uid();
            inverseOps.push({ op: "meal_patch_back", date, meal, id: it._v65Id, name: it.name, addedAt: it.addedAt, prev: { planned: true } });
            delete it.planned;
          }
          awardEthicalXp(S, core, "cook_home");
          mutated = true;
          pushResult(`${targets.map(x => x.name).join(", ")} marqué mangé ✓ (stock non effacé automatiquement)`);
          break;
        }

        case "meal_copy": {
          const fromMeal = ["bfast", "lunch", "dinner", "snack"].includes(args.fromMeal) ? args.fromMeal : "bfast";
          const toMeal = ["bfast", "lunch", "dinner", "snack"].includes(args.toMeal) ? args.toMeal : fromMeal;
          const toDate = resolveDateToken(args.toDate || td, core);
          let srcDate = args.fromDate ? resolveDateToken(args.fromDate, core) : null;
          let srcItems = srcDate ? (S.days[srcDate]?.[fromMeal] || []) : [];

          // Recherche du dernier repas similaire dans les 14 derniers jours si "habituel"
          if (!srcItems.length) {
            for (let i = 1; i <= 14; i++) {
              const candDate = core.shift(td, -i);
              const cand = (S.days[candDate]?.[fromMeal] || []).filter(x => x && !x.planned);
              if (cand.length) { srcDate = candDate; srcItems = cand; break; }
            }
          }
          if (!srcItems.length) {
            pushResult(`Aucun ${core.mealName(fromMeal).toLowerCase()} récent trouvé à copier dans ton journal.`);
            break;
          }
          const destList = core.dayData(toDate)[toMeal];
          const copiedIds = [];
          for (const it of srcItems) {
            if (blocked(it.name)) continue;
            const id = core.uid();
            copiedIds.push(id);
            destList.push({
              ...JSON.parse(JSON.stringify(it)),
              _v65Id: id,
              planned: toDate > td,
              addedAt: Date.now(),
            });
          }
          if (copiedIds.length) {
            inverseOps.push({ op: "meal_del", date: toDate, meal: toMeal, ids: copiedIds });
            mutated = true;
            pushResult(`${copiedIds.length} aliment(s) copié(s) depuis ${core.mealName(fromMeal).toLowerCase()} (${srcDate}) vers ${core.mealName(toMeal).toLowerCase()} (${toDate === td ? "aujourd'hui" : toDate})`);
          }
          break;
        }

        case "dish_save_leftover": {
          const name = String(args.name || "").trim().slice(0, 80);
          const portions = Math.max(0.5, Number(args.portionsRemaining) || 0);
          if (!name || !portions) break;
          const id = core.uid();
          const dish = {
            id,
            name,
            portions: Math.round(portions * 10) / 10,
            per: {
              kcal: Number.isFinite(+args.perPortionKcal) ? Math.max(0, +args.perPortionKcal) : 0,
              prot: Number.isFinite(+args.perPortionProt) ? Math.max(0, +args.perPortionProt) : 0,
              carb: Number.isFinite(+args.perPortionCarb) ? Math.max(0, +args.perPortionCarb) : 0,
              fat: Number.isFinite(+args.perPortionFat) ? Math.max(0, +args.perPortionFat) : 0,
            },
            added: td,
          };
          if (!Array.isArray(S.dishes)) S.dishes = [];
          S.dishes.push(dish);
          inverseOps.push({ op: "dish_del", id });
          mutated = true;
          pushResult(`Reste enregistré dans Mes plats : ${name} (${dish.portions} portion${dish.portions > 1 ? "s" : ""} restante${dish.portions > 1 ? "s" : ""})`);
          break;
        }

        case "pantry_upsert": {
          const name = String(args.name || "").trim().slice(0, 80);
          if (!name) break;
          if (isNonFoodItem(name) || core.v656IsNonFoodShop?.({ name })) {
            pushResult(`« ${name} » est un article ménager/hygiène : non ajouté au garde-manger alimentaire.`);
            break;
          }
          const existing = S.pantry.find(x => normFr(x.name) === normFr(name));
          const zone = ["frigo", "congel", "placard"].includes(args.zone) ? args.zone : (existing?.zone || detectPantryZone(name));
          if (existing) {
            inverseOps.push({ op: "pantry_restore_item", item: JSON.parse(JSON.stringify(existing)) });
            if (args.qty) { existing.qty = String(args.qty).slice(0, 32); existing.qtyEstimated = false; }
            existing.zone = zone;
            if (args.expiry) { existing.expiry = resolveDateToken(args.expiry, core); existing.expirySuggested = false; }
          } else {
            const it = core.newPantryItem(name, String(args.qty || "").slice(0, 32));
            it.zone = zone;
            if (args.expiry) { it.expiry = resolveDateToken(args.expiry, core); it.expirySuggested = false; }
            S.pantry.push(it);
            inverseOps.push({ op: "pantry_del", ids: [it.id] });
          }
          mutated = true;
          pushResult(`Stock mis à jour : ${name}${args.qty ? ` (${args.qty})` : ""} · ${zone}${args.expiry ? ` · date repère ${resolveDateToken(args.expiry, core)}` : ""}`);
          break;
        }

        case "pantry_set_state": {
          const needle = normFr(args.name || "");
          if (!needle) break;
          const idx = S.pantry.findIndex(x => normFr(x.name) === needle || normFr(x.name).includes(needle) || needle.includes(normFr(x.name)));
          const fam = core.priceCategory?.(args.name)?.family || needle;
          if (args.state === "finished") {
            if (idx < 0) {
              pushResult(`« ${args.name} » n'est pas trouvé dans ton garde-manger. Aucun article retiré.`);
              break;
            }
            const [rm] = S.pantry.splice(idx, 1);
            updateConsumptionEma(S, fam);
            awardEthicalXp(S, core, "save_dlc");
            inverseOps.push({ op: "pantry_restore_item", item: rm });
            mutated = true;
            pushResult(`${rm.name} retiré du stock (prévision achats mise à jour)`);
          } else if (idx >= 0) {
            inverseOps.push({ op: "pantry_restore_item", item: JSON.parse(JSON.stringify(S.pantry[idx])) });
            setPantryItemState(S, core, S.pantry[idx], args.state);
            mutated = true;
            const keptManual = S.pantry[idx].expiry && S.pantry[idx].expirySuggested === false;
            const lbl = args.state === "opened"
              ? (keptManual ? "entamé (date saisie conservée)" : "entamé (J+3)")
              : args.state === "frozen"
                ? (keptManual ? "congelé (date saisie conservée)" : "congelé (J+90)")
                : args.state === "low" ? "bientôt fini" : args.state;
            pushResult(`${S.pantry[idx].name} → ${lbl}`);
          } else {
            const it = core.newPantryItem(args.name, "");
            setPantryItemState(S, core, it, args.state);
            S.pantry.push(it);
            inverseOps.push({ op: "pantry_del", ids: [it.id] });
            mutated = true;
            pushResult(`${args.name} ajouté au stock (${args.state})`);
          }
          break;
        }

        case "pantry_predict_restock": {
          const list = predictRestock(S, core, Number(args.horizonDays) || 5);
          pushResult(list.length
            ? `Estimation de réassort (aucun ajout automatique aux courses) : ${list.slice(0, 6).map(x => `${x.item} (~${x.daysLeftEst} j)`).join(", ")}`
            : "Aucune rupture estimée sous 5 jours d'après le stock renseigné.");
          break;
        }

        case "shop_manage": {
          const target = resolveShopListTarget(args.listName, core);
          if (target.error) {
            pushResult(target.error);
            break;
          }
          const { listId, listName } = target;
          const prevRows = JSON.parse(JSON.stringify(core.v62ShopRows(listId)));
          const rows = [...core.v62ShopRows(listId)];
          const items = Array.isArray(args.items) ? args.items : [];

          if (args.op === "add") {
            const addedNames = [];
            const addedIds = [];
            for (const raw of items) {
              const rawLabel = String(raw || "").trim().slice(0, 80);
              if (!rawLabel || blocked(rawLabel)) continue;
              const parsed = typeof core.shopQtyParse === "function" ? core.shopQtyParse(rawLabel) : { name: rawLabel, explicit: null };
              const baseName = parsed?.name || rawLabel;
              if (!rows.some(x => !x.done && normFr(core.shopQtyParse ? core.shopQtyParse(x.name).name : x.name) === normFr(baseName))) {
                const id = core.uid();
                const entry = {
                  id,
                  name: rawLabel,
                  ...(parsed?.explicit ? { quantity: parsed.explicit } : {}),
                  done: false,
                  food: !isNonFoodItem(rawLabel),
                  aisle: shopAisleOf(rawLabel).id,
                };
                rows.push(entry);
                addedNames.push(rawLabel);
                addedIds.push(id);
              }
            }
            if (addedIds.length) {
              core.v62SetShopRows(listId, rows);
              inverseOps.push({ op: "shop_del", listId, ids: addedIds });
              mutated = true;
              pushResult(`Ajouté à « ${listName} » : ${addedNames.join(", ")}`);
            } else if (items.length) {
              pushResult(`Déjà présent sur « ${listName} » ou bloqué par tes préférences.`);
            }
          } else if (args.op === "remove") {
            const needles = items.map(normFr).filter(Boolean);
            const kept = rows.filter(x => !needles.some(k => normFr(x.name).includes(k)));
            if (kept.length !== rows.length) {
              core.v62SetShopRows(listId, kept);
              inverseOps.push({ op: "shop_restore_list", listId, rows: prevRows });
              mutated = true;
              pushResult(`Retiré de « ${listName} » : ${items.join(", ")}`);
            } else {
              pushResult(`Article introuvable sur « ${listName} ». Rien n'a été retiré.`);
            }
          } else if (args.op === "check") {
            const needles = items.map(normFr).filter(Boolean);
            let count = 0;
            rows.forEach(x => { if (!x.done && needles.some(k => normFr(x.name).includes(k))) { x.done = true; count++; } });
            if (count > 0) {
              core.v62SetShopRows(listId, rows);
              inverseOps.push({ op: "shop_restore_list", listId, rows: prevRows });
              mutated = true;
              pushResult(`Coché dans « ${listName} » (${count} article${count > 1 ? "s" : ""})`);
            } else {
              pushResult(`Aucun article correspondant à cocher dans « ${listName} ».`);
            }
          } else if (args.op === "sort_aisle") {
            inverseOps.push({ op: "shop_aisle_restore", prev: !!S.shopByAisle });
            S.shopByAisle = true;
            mutated = true;
            pushResult("Liste triée par rayons du magasin (aucun article supprimé)");
          }
          break;
        }

        case "receipt_log": {
          const total = Math.max(0, Number(args.total) || 0);
          const nonFood = Math.max(0, Math.min(total, Number(args.nonFoodTotal) || 0));
          const foodTotal = +(total - nonFood).toFixed(2);
          if (total <= 0) break;
          const store = String(args.store || "Magasin").trim().slice(0, 60);
          const date = resolveDateToken(args.date || td, core);
          const listId = core.v62ListKey();
          const candidate = { store, date, total: foodTotal, grandTotal: total, nonFoodTotal: nonFood };

          if (!Array.isArray(S.receiptImports)) S.receiptImports = [];
          const matched = S.receiptImports.find(r => typeof core.v55TicketMatches === "function"
            ? core.v55TicketMatches(candidate, r)
            : (r.date === date && normFr(r.store) === normFr(store) && (Number(r.grandTotal ?? r.total) === total || Number(r.total) === foodTotal)));

          if (matched && !args.forceDuplicate) {
            const prevFood = matched.total;
            const prevNonFood = Number(matched.nonFoodTotal) || 0;
            const sameSplit = prevFood !== null && Math.abs(prevFood - foodTotal) < 0.015 && Math.abs(prevNonFood - nonFood) < 0.015;
            if (sameSplit) {
              pushResult(`Doublon détecté : le ticket ${store} du ${date} (${foodTotal.toFixed(2)} € alimentaire / ${total.toFixed(2)} € TTC) est déjà enregistré. Aucun second débit ajouté.`);
              break;
            }
            const prevSnap = JSON.parse(JSON.stringify(matched));
            matched.total = foodTotal;
            matched.grandTotal = total;
            if (nonFood > 0) matched.nonFoodTotal = nonFood; else delete matched.nonFoodTotal;
            inverseOps.push({ op: "receipt_restore", id: matched.id, prev: prevSnap });
            mutated = true;
            core.v55RenderWeeklySpend?.();
            pushResult(`Ticket existant ${store} (${date}) mis à jour sans doublon : ${foodTotal.toFixed(2)} € alimentaire (total TTC ${total.toFixed(2)} €${nonFood > 0 ? ` dont ${nonFood.toFixed(2)} € hors alimentaire isolé` : ""})`);
            break;
          }
          const id = core.uid();
          const receiptRow = {
            id, store, date, total: foodTotal, grandTotal: total,
            ...(nonFood > 0 ? { nonFoodTotal: nonFood } : {}),
            importedOn: td, ...(listId === "me" ? {} : { listId }), source: "coach",
          };
          S.receiptImports.push(receiptRow);
          if (!Array.isArray(S.prices)) S.prices = [];
          S.prices.push({ id, store, date, total: foodTotal, grandTotal: total, nonFoodTotal: nonFood, food: true, source: "coach" });
          inverseOps.push({ op: "receipt_del", id });
          awardEthicalXp(S, core, "budget_ticket");
          mutated = true;
          core.v55RenderWeeklySpend?.();
          pushResult(`Ticket ${store} (${date}) enregistré : ${foodTotal.toFixed(2)} € alimentaire${nonFood > 0 ? ` (total TTC ${total.toFixed(2)} € dont ${nonFood.toFixed(2)} € hors alimentaire)` : ""}`);
          break;
        }

        case "recipe_suggest": {
          const maxM = Number(args.maxMinutes) || S.prefs.maxMinutes || 60;
          const onlyPantry = args.onlyPantry === true;
          const maxMissing = Number.isInteger(Number(args.maxMissing)) ? Number(args.maxMissing) : (onlyPantry ? 0 : 99);
          const pantryNorm = (S.pantry || []).map(p => normFr(p.name)).filter(Boolean);
          const openedNorm = (S.pantry || []).filter(p => p.state === "opened").map(p => normFr(p.name));
          const extraExcl = Array.isArray(args.excludeIngredients) ? args.excludeIngredients.map(normFr) : [];
          const reqIncl = Array.isArray(args.includeIngredients) ? args.includeIngredients.map(normFr) : [];
          const equip = args.equipment ? normFr(args.equipment) : "";
          const dietTemp = args.dietTemp ? normFr(args.dietTemp) : "";

          if (onlyPantry && !pantryNorm.length && !reqIncl.length) {
            pushResult("Ton garde-manger est vide : impossible de proposer une recette uniquement avec ton stock.");
            break;
          }
          const stockPool = reqIncl.length ? [...new Set([...pantryNorm, ...reqIncl])] : pantryNorm;
          const isAnimal = nm => /\b(?:poulet|dinde|boeuf|porc|jambon|lardon|thon|saumon|poisson|crevette|viande|oeuf|lait|yaourt|fromage|beurre|creme|miel)\b/.test(nm);
          const isMeatFish = nm => /\b(?:poulet|dinde|boeuf|porc|jambon|lardon|thon|saumon|poisson|crevette|viande)\b/.test(nm);

          const candidates = (core.RECIPES || []).filter(r => {
            if (!core.cookRecipeAllowed(r)) return false;
            if (r.time > maxM) return false;
            const ings = (r.ingredients || []).map(i => normFr(i.name));
            if (ings.some(nm => blocked(nm) || extraExcl.some(ex => nm.includes(ex)))) return false;
            if (equip && Array.isArray(r.tools) && r.tools.length) {
              const allowedTools = r.tools.map(normFr);
              if (!allowedTools.every(t => t === equip || (equip.includes("micro") && t === "microwave"))) return false;
            }
            if (dietTemp === "vegan" && ings.some(isAnimal)) return false;
            if (dietTemp === "vegetarian" && ings.some(isMeatFish)) return false;
            return true;
          });

          const scored = candidates.map(r => {
            const essentials = (r.ingredients || []).filter(i => i.essential !== false);
            const missing = essentials.filter(i => {
              const nm = normFr(i.name);
              return !stockPool.some(p => p.includes(nm) || nm.includes(p));
            });
            const openedHits = (r.ingredients || []).filter(i => openedNorm.some(o => normFr(i.name).includes(o) || o.includes(normFr(i.name)))).length;
            return { r, missing, openedHits };
          }).filter(x => x.missing.length <= maxMissing)
            .sort((a, b) => a.missing.length - b.missing.length || b.openedHits - a.openedHits || a.r.time - b.r.time)
            .slice(0, 3);

          if (!scored.length) {
            pushResult(onlyPantry
              ? "Aucune recette complète ne correspond uniquement avec les ingrédients de ton garde-manger et tes filtres."
              : "Aucune recette trouvée avec ces filtres stricts.");
          } else {
            const fmt = s => `${s.r.name} (${s.r.time} min${s.missing.length === 1 ? ` · manque : ${s.missing[0].name}` : ""})`;
            pushResult(`Idées compatibles (≤ ${maxM} min, vérifie toujours l'étiquette) : ${scored.map(fmt).join(" · ")}`);
          }
          break;
        }

        case "recipe_import": {
          if (typeof window.RaviaCookMode?.importUrl === "function" && args.url) {
            window.RaviaCookMode.importUrl(args.url, { openAfter: true });
            pushResult(`Prévisualisation et lecture de la recette lancées (${args.url}) — résultat réel affiché dès réception.`);
          } else {
            pushResult("L'import d'URL nécessite une adresse HTTPS publique valide.");
          }
          break;
        }

        case "cook_start_mode": {
          if (typeof window.RaviaCookMode?.openByName === "function") {
            const res = window.RaviaCookMode.openByName(args.recipeName || "");
            if (res?.ok) pushResult(`Mode Mains Sales ouvert pour « ${res.recipe.name} » (écran maintenu allumé)`);
            else if (res?.notFound) pushResult(`Recette « ${args.recipeName} » introuvable. Quelle recette veux-tu ouvrir en Mode Mains Sales ?`);
            else pushResult("Quelle recette veux-tu ouvrir en Mode Mains Sales ?");
          }
          break;
        }

        case "cook_timer": {
          const secs = Math.round((Number(args.minutes) || 0) * 60 + (Number(args.seconds) || 0));
          if (secs < 5) {
            pushResult("Précise une durée d'au moins 5 secondes pour lancer le minuteur.");
            break;
          }
          if (typeof window.RaviaCookMode?.startTimer === "function") {
            const t = window.RaviaCookMode.startTimer(secs, args.label || "");
            if (t) pushResult(`Minuteur lancé : ${t.label} (indépendant du Mode Mains Sales)`);
          } else {
            pushResult("Le module minuteur n'est pas disponible sur cet écran.");
          }
          break;
        }

        case "ui_open": {
          const target = args.target;
          if (target === "scanner") {
            core.openSeriesScanner?.();
            pushResult("Scanner de code-barres ouvert. Scanne le produit pour lire ses vraies informations produit.");
          } else if (target === "photo_meal") {
            core.openPhotoMeal?.();
            pushResult("Analyse photo de repas ouverte (le chat texte ne reçoit pas directement les photos).");
          } else if (target === "compare_stores") {
            core.showPage?.("pgShop");
            pushResult("Écran Courses ouvert pour comparer les enseignes avec tes vrais prix enregistrés.");
          } else if (target === "settings_allergies") {
            core.openPrefs?.("pgCoach", false, false);
            pushResult("Écran Préférences & allergies ouvert pour vérification manuelle (aucune suppression silencieuse d'allergie).");
          } else if (target === "settings_account") {
            core.showPage?.("pgSettings");
            pushResult("Écran Réglages ouvert : l'export et la suppression du compte se confirment uniquement depuis cet écran.");
          }
          break;
        }

        case "group_post_chat":
        case "group_sync_shared":
        case "group_set_challenge":
        case "group_split_expense": {
          if (typeof window.RaviaSocialV2?.runAgentAction === "function") {
            // Note : utilisé uniquement lors d'appels synchrones legacy ; le flux confirmation 1-tap passe par await runAgentAction
            window.RaviaSocialV2.runAgentAction(def.name, args);
            pushResult("Envoi au groupe lancé (vérification serveur en cours)…");
          } else {
            pushResult("Rejoins ou ouvre un groupe Entre proches pour publier.");
          }
          break;
        }
      }
    }

    if (mutated) {
      RaviaUndoStack.push({ id: receiptId, inverseOps, at: Date.now() });
      if (RaviaUndoStack.length > 30) RaviaUndoStack.shift();
      core.saveNow();
      core.renderAllActiveViews();
    }
    return { receiptId: mutated ? receiptId : null, results, pendingConfirm, mutated, staleRefreshed };
  },

  undo(receiptId, core) {
    const idx = RaviaUndoStack.findIndex(x => x.id === receiptId);
    if (idx < 0) return false;
    const [entry] = RaviaUndoStack.splice(idx, 1);
    try {
      const ops = Array.isArray(entry.inverseOps) ? [...entry.inverseOps].reverse() : [];
      for (const op of ops) applyInverseOp(op, core);
      core.saveNow();
      core.renderAllActiveViews();
      core.toast("Action annulée ↩");
      return true;
    } catch {
      return false;
    }
  },
};

export function toolSchemasForApi() {
  return RAVIA_TOOLS.map(({ name, description, parameters }) => ({ name, description, parameters }));
}

export function notifyCoachMood(mood, core) {
  setCoachBocoMood(mood, core);
}
