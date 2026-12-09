// Ravia Super-App v65.1 — Mode Mains Sales (Wake Lock + Minuteurs Cooklang cliquables + Voix),
// Minuteur global indépendant du mode cuisine, Import URL JSON-LD (/api/recipe-import à 0 € IA), Packs Zéro Reste & Mode Flemme.

import { awardEthicalXp } from "./motion-boco.js";
import { normFr } from "./pantry-predict.js";

let wakeLock = null;
let activeTimers = [];

async function acquireWakeLock() {
  try {
    if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
  } catch {}
}
function releaseWakeLock() {
  try { wakeLock?.release?.(); } catch {}
  wakeLock = null;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !document.getElementById("v65CookOverlay")?.hidden) {
    acquireWakeLock();
  }
});

function softBeep() {
  try {
    navigator.vibrate?.([120, 80, 120]);
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "sine"; osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.55);
  } catch {}
}

/** Balise automatiquement les durées Cooklang dans une étape (« 15 minutes », « 6 à 8 min », « 30 secondes »). */
export function cooklangStepHtml(step, esc) {
  const safe = esc(step);
  return safe.replace(/(\d+(?:\s*(?:à|-)\s*\d+)?)\s*(minutes?|min\b|secondes?|sec\b|heures?|h\b)/gi, (full, numPart, unitPart) => {
    const nums = numPart.match(/\d+/g) || ["1"];
    const val = Number(nums[nums.length - 1]);
    const u = unitPart.toLowerCase();
    const secs = u.startsWith("h") ? val * 3600 : u.startsWith("s") ? val : val * 60;
    return `<button type="button" class="v65-timer-chip" data-v65-timer="${secs}">⏱️ ${full}</button>`;
  });
}

function formatClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function mountCookMode(core) {
  // Overlay plein écran Mode Mains Sales
  if (!document.getElementById("v65CookOverlay")) {
    const ov = document.createElement("div");
    ov.id = "v65CookOverlay";
    ov.className = "v65-cook-overlay";
    ov.hidden = true;
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    ov.innerHTML = `
      <header class="v65-cook-top">
        <strong id="v65CookTitle">Mode Mains Sales</strong>
        <div class="v65-cook-top-btns">
          <button type="button" id="v65CookSpeak" aria-label="Lire l'étape à voix haute">🔊</button>
          <button type="button" id="v65CookClose" aria-label="Quitter la cuisine">✕</button>
        </div>
      </header>
      <div class="v65-cook-stage">
        <span class="v65-cook-step-num" id="v65CookStepNum"></span>
        <div class="v65-cook-step-txt" id="v65CookStepTxt"></div>
        <div class="v65-cook-timers" id="v65CookTimers"></div>
      </div>
      <footer class="v65-cook-nav">
        <button type="button" class="btn sec" id="v65CookPrev">‹ Précédent</button>
        <button type="button" class="btn" id="v65CookNext">Suivant ›</button>
      </footer>
    `;
    document.body.append(ov);
  }

  // Bandeau flottant global pour les minuteurs lancés depuis le Coach (hors Mode Mains Sales)
  if (!document.getElementById("v65GlobalTimers")) {
    const dock = document.createElement("div");
    dock.id = "v65GlobalTimers";
    dock.className = "v65-global-timers";
    dock.setAttribute("aria-live", "polite");
    dock.hidden = true;
    document.body.append(dock);
  }

  let curRecipe = null, stepIdx = 0, tickInterval = 0;

  const ensureTicking = () => {
    if (activeTimers.length && !tickInterval) {
      tickInterval = setInterval(renderTimers, 1000);
    } else if (!activeTimers.length && tickInterval && document.getElementById("v65CookOverlay")?.hidden) {
      clearInterval(tickInterval);
      tickInterval = 0;
    }
  };

  const renderTimers = () => {
    const now = Date.now();
    activeTimers.forEach(t => {
      if (!t.done && t.endAt <= now) {
        t.done = true;
        softBeep();
        core.toast?.(`⏱️ Minuteur terminé : ${t.label}`);
      }
    });
    const markup = activeTimers.map(t => {
      const rem = Math.max(0, (t.endAt - now) / 1000);
      return `<div class="v65-active-timer${t.done ? " is-done" : ""}"><span>⏱️ ${core.esc(t.label)}</span><strong class="tnum">${t.done ? "Terminé !" : formatClock(rem)}</strong><button type="button" data-v65-rm-timer="${t.id}" aria-label="Fermer le minuteur">✕</button></div>`;
    }).join("");

    const box = document.getElementById("v65CookTimers");
    if (box) {
      box.innerHTML = markup;
      box.querySelectorAll("[data-v65-rm-timer]").forEach(b => b.onclick = () => {
        activeTimers = activeTimers.filter(t => t.id !== b.dataset.v65RmTimer);
        renderTimers();
      });
    }
    const dock = document.getElementById("v65GlobalTimers");
    const overlayOpen = !document.getElementById("v65CookOverlay")?.hidden;
    if (dock) {
      dock.hidden = !activeTimers.length || overlayOpen;
      dock.innerHTML = markup;
      dock.querySelectorAll("[data-v65-rm-timer]").forEach(b => b.onclick = () => {
        activeTimers = activeTimers.filter(t => t.id !== b.dataset.v65RmTimer);
        renderTimers();
      });
    }
    ensureTicking();
  };

  const startTimer = (seconds, label = "") => {
    const secs = Math.max(5, Math.min(86400, Math.round(Number(seconds) || 0)));
    if (!secs) return null;
    const cleanLabel = String(label || "").trim().slice(0, 40) || `Minuteur ${formatClock(secs)}`;
    const timer = { id: core.uid(), label: cleanLabel, seconds: secs, endAt: Date.now() + secs * 1000, done: false };
    activeTimers.push(timer);
    renderTimers();
    core.toast?.(`⏱️ Minuteur lancé (${formatClock(secs)})`);
    return timer;
  };

  const renderStep = () => {
    if (!curRecipe) return;
    const steps = curRecipe.steps || ["Prépare les ingrédients et déguste !"];
    stepIdx = Math.max(0, Math.min(steps.length - 1, stepIdx));
    document.getElementById("v65CookTitle").textContent = curRecipe.name;
    document.getElementById("v65CookStepNum").textContent = `Étape ${stepIdx + 1} sur ${steps.length}`;
    const txtEl = document.getElementById("v65CookStepTxt");
    txtEl.innerHTML = cooklangStepHtml(steps[stepIdx], core.esc);
    txtEl.querySelectorAll("[data-v65-timer]").forEach(b => b.onclick = () => {
      const secs = Number(b.dataset.v65Timer) || 60;
      startTimer(secs, b.textContent.replace("⏱️ ", ""));
    });
    document.getElementById("v65CookPrev").disabled = stepIdx === 0;
    document.getElementById("v65CookNext").textContent = stepIdx === steps.length - 1 ? "✓ J'ai fini !" : "Suivant ›";
  };

  const closeOverlay = () => {
    document.getElementById("v65CookOverlay").hidden = true;
    releaseWakeLock();
    renderTimers();
    try { window.speechSynthesis?.cancel?.(); } catch {}
  };

  const openHandsFree = recipe => {
    if (!recipe) return false;
    curRecipe = recipe;
    stepIdx = 0;
    document.getElementById("v65CookOverlay").hidden = false;
    acquireWakeLock();
    renderStep();
    renderTimers();
    if (!tickInterval) tickInterval = setInterval(renderTimers, 1000);
    return true;
  };

  document.getElementById("v65CookClose").onclick = closeOverlay;
  document.getElementById("v65CookPrev").onclick = () => { stepIdx--; renderStep(); };
  document.getElementById("v65CookNext").onclick = () => {
    const steps = curRecipe?.steps || [];
    if (stepIdx >= steps.length - 1) {
      awardEthicalXp(core.getS(), core, "cook_home");
      core.toast?.("Bravo ! Repas cuisiné maison 👨‍🍳");
      closeOverlay();
    } else {
      stepIdx++;
      renderStep();
    }
  };
  document.getElementById("v65CookSpeak").onclick = () => {
    const steps = curRecipe?.steps || [];
    if (!steps[stepIdx] || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(steps[stepIdx]);
      u.lang = "fr-FR";
      window.speechSynthesis.speak(u);
    } catch {}
  };

  // Bouton Mode Mains Sales dans pgCookRecipe
  const recipePage = document.getElementById("pgCookRecipe");
  if (recipePage && !document.getElementById("v65HandsFreeBtn")) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "v65HandsFreeBtn";
    btn.className = "btn sec";
    btn.style.marginBottom = "8px";
    btn.textContent = "🖐️ Mode Mains Sales (écran allumé & minuteurs)";
    btn.onclick = () => openHandsFree(core.cookRecipeById?.());
    recipePage.insertBefore(btn, document.getElementById("cookShopping"));
  }

  // Import Recette URL (0 € IA) + Packs Zéro Reste / Mode Flemme dans pgCook
  const cookPage = document.getElementById("pgCook");
  if (cookPage && !document.getElementById("v65CookToolsBar")) {
    const bar = document.createElement("div");
    bar.id = "v65CookToolsBar";
    bar.className = "v65-cook-bar";
    bar.innerHTML = `
      <button type="button" class="btn sec" id="v65FlemmeBtn">⚡ Mode Flemme (≤ 15 min)</button>
      <button type="button" class="btn sec" id="v65PackBtn">♻️ Pack 3 repas zéro reste</button>
      <button type="button" class="btn sec" id="v65ImportUrlBtn">🔗 Importer un lien recette</button>
      <div id="v65PackOutput" class="v65-pack-box" hidden></div>
    `;
    const filters = cookPage.querySelector(".cook-filters");
    if (filters) filters.after(bar);
    else cookPage.prepend(bar);

    document.getElementById("v65FlemmeBtn").onclick = () => {
      const sel = document.getElementById("cookTime");
      if (sel) { sel.value = sel.value === "15" ? "" : "15"; sel.dispatchEvent(new Event("change", { bubbles: true })); }
      core.toast?.(sel?.value === "15" ? "Mode Flemme activé (≤ 15 min)" : "Tous les temps affichés");
    };

    document.getElementById("v65PackBtn").onclick = () => {
      const box = document.getElementById("v65PackOutput");
      const allowed = (core.RECIPES || []).filter(r => core.cookRecipeAllowed(r) && (r.moments || []).includes("dinner"));
      let best = [];
      let bestOverlap = -1;
      const freshOf = r => new Set((r.ingredients || []).filter(i => i.essential).map(i => normFr(i.name).split(" ")[0]));
      for (let i = 0; i < Math.min(allowed.length, 25); i++) {
        const baseSet = freshOf(allowed[i]);
        const partners = allowed.filter((_, j) => j !== i).map(r => {
          const s = freshOf(r);
          let overlap = 0;
          s.forEach(k => { if (baseSet.has(k)) overlap++; });
          return { r, overlap };
        }).sort((a, b) => b.overlap - a.overlap).slice(0, 2);
        const total = partners.reduce((a, b) => a + b.overlap, 0);
        if (total > bestOverlap && partners.length === 2) {
          bestOverlap = total;
          best = [allowed[i], partners[0].r, partners[1].r];
        }
      }
      box.hidden = false;
      box.innerHTML = best.length
        ? `<strong>♻️ Pack 3 repas zéro reste (${bestOverlap} ingrédients communs)</strong><ul>${best.map(r => `<li><button type="button" class="v65-link-btn" data-v65-open-rec="${core.esc(r.id)}">${core.esc(r.name)} (${r.time} min)</button></li>`).join("")}</ul>`
        : `<p>Pas assez de recettes compatibles avec tes filtres actuels.</p>`;
      box.querySelectorAll("[data-v65-open-rec]").forEach(b => b.onclick = () => {
        const r = allowed.find(x => x.id === b.dataset.v65OpenRec);
        if (r) openHandsFree(r);
      });
    };

    document.getElementById("v65ImportUrlBtn").onclick = () => {
      const url = prompt("Colle l'adresse HTTPS d'une recette publique (Marmiton, blog cuisine…) :");
      if (url && url.trim()) importRecipeUrl(url.trim());
    };
  }

  async function importRecipeUrl(url, { openAfter = true } = {}) {
    if (!navigator.onLine) {
      const err = "Connexion requise pour importer un lien.";
      core.toast?.(err);
      return { ok: false, error: err };
    }
    let parsedUrl;
    try { parsedUrl = new URL(String(url || "").trim()); } catch {
      return { ok: false, error: "Adresse de recette invalide." };
    }
    if (parsedUrl.protocol !== "https:") {
      return { ok: false, error: "Seules les adresses HTTPS publiques sont acceptées." };
    }
    core.toast?.("Lecture de la recette…");
    try {
      const res = await fetch("/api/recipe-import", {
        method: "POST",
        headers: { "content-type": "application/json", "x-ravia-id": core.raviaId() },
        body: JSON.stringify({ url: parsedUrl.toString() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.recipe) {
        const msg = data?.error?.message || (res.status === 401 || res.status === 402 || res.status === 403
          ? "Cette page nécessite un abonnement ou bloque l'accès. Ravia ne contourne aucun accès payant."
          : "Aucune recette structurée publique trouvée sur cette page.");
        core.toast?.(msg);
        return { ok: false, error: msg, status: res.status };
      }
      const r = data.recipe;
      const S = core.getS();
      const blockedList = (r.ingredients || []).filter(i => core.prefBlockedFood(i, S.prefs));
      const newRec = {
        id: "imp_" + core.uid(),
        imported: true,
        name: r.name,
        time: r.time || 25,
        servings: r.servings || S.prefs.householdSize || 2,
        tools: [],
        moments: ["lunch", "dinner"],
        ingredients: (r.ingredients || []).map(line => ({ name: line, qty: 1, unit: "", essential: true })),
        steps: r.steps?.length ? r.steps : ["Suis les étapes de la recette importée."],
        per: { kcal: 0, prot: 0, carb: 0, fat: 0 },
        importedFrom: data.source || "",
      };
      S.myRecipes = [newRec, ...(S.myRecipes || [])].slice(0, 30);
      core.saveNow();
      if (blockedList.length) {
        core.toast?.(`Importée (⚠️ vérifie tes allergies : ${blockedList[0]})`);
      } else {
        core.toast?.(`Recette « ${newRec.name} » importée ✓`);
      }
      if (openAfter) openHandsFree(newRec);
      return { ok: true, recipe: newRec, blockedList };
    } catch {
      const err = "Import impossible pour le moment.";
      core.toast?.(err);
      return { ok: false, error: err };
    }
  }

  window.RaviaCookMode = {
    open: openHandsFree,
    importUrl: importRecipeUrl,
    startTimer,
    getActiveTimers: () => activeTimers.map(t => ({ ...t })),
    openByName(query) {
      const q = normFr(query);
      const S = core.getS();
      const all = [...(S.myRecipes || []), ...(core.RECIPES || [])];
      if (!q) {
        const cur = core.cookRecipeById?.();
        return cur ? { ok: openHandsFree(cur), recipe: cur } : { ok: false, needChoice: true };
      }
      const hit = all.find(r => normFr(r.name).includes(q));
      return hit ? { ok: openHandsFree(hit), recipe: hit } : { ok: false, notFound: true };
    },
  };
}
