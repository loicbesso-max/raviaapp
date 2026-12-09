// Ravia Super-App — Motion Design 60 fps (Ressort, Assiette Vivante + Vapeur, Vol Bézier flyTo,
// Tiroirs swipe-down Vaul-style, GPU budget adaptatif) & Cozy Kitchen RPG Boc'o (XP éthique, 0 restriction).

const ETHICAL_XP = {
  save_dlc:      { xp: 20, label: "Produit sauvé avant date", euroSaved: 2.5 },
  cook_home:     { xp: 15, label: "Fait maison / cuisine", euroSaved: 3.0 },
  budget_ticket: { xp: 15, label: "Budget ou ticket suivi", euroSaved: 1.5 },
  serene_day:    { xp: 10, label: "Journée sereine notée", euroSaved: 0 },
  help_close:    { xp: 10, label: "Coup de pouce entre proches", euroSaved: 0 },
};

const BOCO_ACCESSORIES = [
  { id: "base",    minXp: 0,   label: "Boc'o nature",        icon: "🫙" },
  { id: "herbs",   minXp: 50,  label: "Brin de basilic",     icon: "🌿" },
  { id: "toque",   minXp: 120, label: "Toque de chef",       icon: "👨‍🍳" },
  { id: "loupe",   minXp: 220, label: "Loupe anti-gaspi",    icon: "🔍" },
  { id: "scarf",   minXp: 350, label: "Foulard de banquet",  icon: "🧣" },
];

const DAILY_QUESTS = [
  { id: "save_dlc",      title: "Sauver ou vérifier un produit du frigo", xp: 20 },
  { id: "cook_home",     title: "Préparer un repas ou un reste maison",   xp: 15 },
  { id: "serene_day",    title: "Noter un repas sans te mettre la pression", xp: 10 },
];

const MAX_DAILY_XP = 70;
let gpuSlowDetected = false;

/** Surveille le budget GPU (coupe vapeur/particules si rAF > 28 ms ou < 4 cœurs ou Mode Calme). */
export function initAdaptiveGpuBudget() {
  if (typeof requestAnimationFrame !== "function") return;
  let last = performance.now(), slowStreak = 0, checks = 0;
  const probe = now => {
    const dt = now - last;
    last = now;
    if (dt > 28 && dt < 200) slowStreak++;
    else slowStreak = Math.max(0, slowStreak - 1);
    if (slowStreak >= 5) {
      gpuSlowDetected = true;
      document.documentElement.dataset.raviaParticles = "off";
      return;
    }
    if (++checks < 40) requestAnimationFrame(probe);
  };
  requestAnimationFrame(probe);
}

export function particlesAllowed(S) {
  if (S?.bocoRpg?.calmMode) return false;
  if (gpuSlowDetected) return false;
  if (window.RaviaMotion && !window.RaviaMotion.enabled()) return false;
  if (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency < 4) return false;
  if (matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  return true;
}

/** Solveur physique ressort amorti 60 fps (0 dépendance externe). */
export function springCurveSteps(stiffness = 260, damping = 20, steps = 14) {
  const out = [];
  let x = 1, v = 0;
  const dt = 0.032;
  for (let i = 0; i < steps; i++) {
    const f = -stiffness * x - damping * v;
    v += f * dt;
    x += v * dt;
    out.push(+(1 - x).toFixed(3));
  }
  out[0] = 0;
  out[out.length - 1] = 1;
  return out;
}

/** Vol courbe Bézier vers une cible (ex : Courses → Garde-manger / Boc'o) + micro-haptique. */
export function flyToTarget(sourceEl, targetEl, emoji = "🥗", S = null) {
  if (!particlesAllowed(S) || !sourceEl || !targetEl) return;
  const a = sourceEl.getBoundingClientRect();
  const b = targetEl.getBoundingClientRect();
  if (!a.width || !b.width) return;
  const tok = document.createElement("span");
  tok.textContent = emoji;
  tok.setAttribute("aria-hidden", "true");
  tok.style.cssText = `position:fixed;left:${a.left}px;top:${a.top}px;font-size:22px;z-index:99;pointer-events:none;will-change:transform,opacity;`;
  document.body.append(tok);
  const dx = b.left + b.width / 2 - a.left;
  const dy = b.top + b.height / 2 - a.top;
  const anim = window.RaviaMotion?.play(tok, [
    { transform: "translate(0,0) scale(.85)", opacity: 0.95 },
    { transform: `translate(${(dx * 0.45).toFixed(1)}px,${Math.min(dy * 0.4, -46).toFixed(1)}px) scale(1.25)`, offset: 0.48 },
    { transform: `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) scale(.35)`, opacity: 0 },
  ], { duration: 480, easing: "cubic-bezier(.22,.8,.32,1)" });
  (anim ? anim.finished : Promise.resolve()).finally(() => tok.remove());
  try { navigator.vibrate?.(8); } catch {}
}

/** Animation Assiette Vivante : rebond ressort + vapeur SVG montante lors d'un ajout repas. */
export function animateMealDrop(mealSlotEl, foodName, core, { isHot = true, S = null } = {}) {
  const plate = mealSlotEl?.querySelector(".v47-plate");
  if (!plate || !window.RaviaMotion?.enabled() || S?.bocoRpg?.calmMode) return;
  const piece = document.createElement("span");
  piece.className = "v47-plate-slot";
  piece.style.cssText = "--v47-x:52%;--v47-y:48%;--v47-piece:40%;--v47-tilt:-8deg;";
  piece.innerHTML = `<span class="v47-plate-piece">${core.ingredientArt(foodName)}</span>`;
  plate.append(piece);
  const frames = springCurveSteps(280, 19, 10).map((p, i, arr) => ({
    opacity: Math.min(1, p * 1.4),
    transform: `translate(-50%,-50%) translateY(${(-34 * (1 - p)).toFixed(1)}px) scale(${(0.72 + 0.28 * p).toFixed(3)})`,
    offset: i / (arr.length - 1),
  }));
  window.RaviaMotion.play(piece, frames, { duration: 420 });
  if (isHot && particlesAllowed(S)) {
    const steam = document.createElement("div");
    steam.className = "rm-steam";
    steam.setAttribute("aria-hidden", "true");
    steam.innerHTML = `<svg viewBox="0 0 40 24" width="38" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 20q-3-5 0-10t0-8"/><path d="M20 21q-3-6 0-11t0-8"/><path d="M30 20q-3-5 0-10t0-8"/></svg>`;
    plate.append(steam);
    const a = window.RaviaMotion.play(steam, [
      { opacity: 0, transform: "translateY(4px) scale(.85)" },
      { opacity: 0.65, transform: "translateY(-8px) scale(1.05)", offset: 0.45 },
      { opacity: 0, transform: "translateY(-20px) scale(1.15)" },
    ], { duration: 950 });
    (a ? a.finished : Promise.resolve()).finally(() => steam.remove());
  }
}

/** Confettis culinaires légers Canvas 60 fps (Banquet d'équipe ou palier Boc'o). */
export function launchBanquetConfetti(S = null) {
  if (!particlesAllowed(S)) return;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:120;";
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) { canvas.remove(); return; }
  const colors = ["#16b364", "#f5a623", "#f25c54", "#6c8ef5", "#7c5cff", "#ffd166"];
  const parts = Array.from({ length: 48 }, () => ({
    x: canvas.width * (0.2 + Math.random() * 0.6),
    y: canvas.height * 0.32,
    vx: (Math.random() - 0.5) * 9,
    vy: -4 - Math.random() * 8,
    size: 5 + Math.random() * 5,
    rot: Math.random() * Math.PI * 2,
    vr: (Math.random() - 0.5) * 0.25,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  const draw = now => {
    const elapsed = now - start;
    if (elapsed > 1500) { canvas.remove(); return; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const alpha = Math.max(0, 1 - elapsed / 1500);
    ctx.globalAlpha = alpha;
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.34; p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
      ctx.restore();
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

/** Tiroirs fluides Vaul-style : swipe-down au pouce + léger recul du fond scale(0.975). */
export function initDrawerSwipePhysics(core) {
  const appEl = document.getElementById("app");
  if (!appEl) return;
  // Recul discret du fond quand une feuille est ouverte
  const syncBackdrop = () => {
    const open = document.querySelector(".sheet.show");
    appEl.classList.toggle("v65-sheet-recede", !!open);
  };
  const mo = new MutationObserver(syncBackdrop);
  document.querySelectorAll(".sheet").forEach(sheet => {
    mo.observe(sheet, { attributes: true, attributeFilter: ["class"] });
    let startY = 0, dy = 0, tracking = false;
    const grip = sheet.querySelector(".sheet-grip, .sheet-head");
    if (!grip) return;
    grip.addEventListener("touchstart", e => {
      if (!sheet.classList.contains("show") || e.touches.length !== 1) return;
      startY = e.touches[0].clientY; dy = 0; tracking = true;
      sheet.style.transition = "none";
    }, { passive: true });
    grip.addEventListener("touchmove", e => {
      if (!tracking) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      if (dy > 4) sheet.style.transform = `translateY(${dy}px)`;
    }, { passive: true });
    const end = () => {
      if (!tracking) return;
      tracking = false;
      sheet.style.transition = "";
      sheet.style.transform = "";
      if (dy > 90) core.closeSheets?.();
    };
    grip.addEventListener("touchend", end, { passive: true });
    grip.addEventListener("touchcancel", end, { passive: true });
  });
}

/* ---------- Cozy Kitchen RPG Boc'o (Gamification Éthique) ---------- */

export function ensureBocoRpg(S, todayStr) {
  if (!S.bocoRpg || typeof S.bocoRpg !== "object") {
    S.bocoRpg = {
      xp: 0,
      level: 1,
      calmMode: false,
      daily: { date: todayStr, xp: 0, done: [] },
      euroSavedMonth: 0,
      monthKey: todayStr.slice(0, 7),
      accessory: "base",
      freezeAvailable: 1,
    };
  }
  const r = S.bocoRpg;
  if (r.daily?.date !== todayStr) r.daily = { date: todayStr, xp: 0, done: [] };
  if (r.monthKey !== todayStr.slice(0, 7)) { r.monthKey = todayStr.slice(0, 7); r.euroSavedMonth = 0; r.freezeAvailable = 1; }
  return r;
}

/** Ajoute de l'XP uniquement pour l'une des 5 actions éthiques plafonnées (JAMAIS restriction/saut de repas). */
export function awardEthicalXp(S, core, kind) {
  const def = ETHICAL_XP[kind];
  if (!def) return null;
  const td = core.todayStr();
  const r = ensureBocoRpg(S, td);
  if (r.daily.done.includes(kind)) return null; // 1 fois par action et par jour (plafonné doux)
  const room = Math.max(0, MAX_DAILY_XP - r.daily.xp);
  const gained = Math.min(def.xp, room);
  r.daily.done.push(kind);
  r.daily.xp += gained;
  r.xp += gained;
  r.euroSavedMonth = +(r.euroSavedMonth + def.euroSaved).toFixed(2);
  const newLevel = 1 + Math.floor(r.xp / 60);
  const leveledUp = newLevel > r.level;
  r.level = newLevel;
  // Débloquer automatiquement le plus bel accessoire atteint
  const unlocked = BOCO_ACCESSORIES.filter(a => r.xp >= a.minXp);
  if (unlocked.length) r.accessory = unlocked[unlocked.length - 1].id;
  core.save?.();
  if (!r.calmMode && gained > 0) {
    if (leveledUp) {
      launchBanquetConfetti(S);
      core.toast?.(`🎉 Boc'o passe niveau ${r.level} ! (+${gained} XP ${def.label})`);
    }
  }
  return { gained, leveledUp, level: r.level, totalXp: r.xp, euroSavedMonth: r.euroSavedMonth };
}

export function bocoRpgSummaryHtml(S, core) {
  const r = ensureBocoRpg(S, core.todayStr());
  if (r.calmMode) {
    return `<div class="v65-rpg-calm"><span>Mode sobre activé</span><button type="button" class="v65-link-btn" data-v65-calm-toggle>Réactiver Boc'o</button></div>`;
  }
  const acc = BOCO_ACCESSORIES.find(a => a.id === r.accessory) || BOCO_ACCESSORIES[0];
  const nextXp = r.level * 60;
  const pct = Math.min(100, Math.round(((r.xp % 60) / 60) * 100));
  const questsHtml = DAILY_QUESTS.map(q => {
    const done = r.daily.done.includes(q.id);
    return `<li class="${done ? "is-done" : ""}"><span>${done ? "✓" : "○"}</span> ${core.esc(q.title)} <small>+${q.xp} XP</small></li>`;
  }).join("");
  return `<section class="v65-rpg-card" aria-label="Cuisine Cozy Boc'o">
    <div class="v65-rpg-head">
      <div class="v65-rpg-avatar" aria-hidden="true">${core.pantryMascotSvg("happy", r.level)}</div>
      <div class="v65-rpg-info">
        <div class="v65-rpg-title"><strong>Boc'o · Niv. ${r.level}</strong> <span class="v65-badge">${acc.icon} ${core.esc(acc.label)}</span></div>
        <div class="v65-rpg-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        <small>${r.xp} / ${nextXp} XP · ${r.euroSavedMonth.toFixed(0)} € de gaspillage évités ce mois · ❄️ Gel série prêt</small>
      </div>
      <button type="button" class="v65-link-btn" data-v65-calm-toggle title="Passer en mode sobre">Sobre</button>
    </div>
    <details class="v65-rpg-quests">
      <summary>3 quêtes douces du jour (${r.daily.done.filter(k => DAILY_QUESTS.some(q => q.id === k)).length}/3)</summary>
      <ul>${questsHtml}</ul>
    </details>
  </section>`;
}

/** Exprime l'humeur de Boc'o dans la barre du Coach central. */
export function setCoachBocoMood(mood = "happy", core) {
  const el = document.getElementById("v65CoachBoco");
  if (!el || !core?.pantryMascotSvg) return;
  const level = core.getS?.()?.bocoRpg?.level || 1;
  el.innerHTML = core.pantryMascotSvg(mood === "thinking" ? "sleep" : "happy", level);
  el.dataset.mood = mood;
}


// ---------- v66.0 — Direction Artistique : Flamme-Feuille Ravia, Avatars illustrés, Anneaux & Micro-animations ----------

const AVATAR_PALETTES = [
  ["#16b364", "#0f7a43"],
  ["#0ea5e9", "#0369a1"],
  ["#f59e0b", "#b45309"],
  ["#ec4899", "#be185d"],
  ["#8b5cf6", "#6d28d9"],
  ["#14b8a6", "#0f766e"],
  ["#f97316", "#c2410c"],
  ["#6366f1", "#4338ca"],
];

export function flameTierInfo(days = 0) {
  const n = Math.max(0, Math.floor(Number(days) || 0));
  if (n >= 30) return { tier: "legend", label: "Flamme Légendaire", next: null, color: "#f59e0b", accent: "#16b364", desc: "Un mois d’habitude ancrée !" };
  if (n >= 7)  return { tier: "solar",  label: "Flamme Solaire",    next: 30,   color: "#f97316", accent: "#16b364", desc: "Belle régularité sur la durée !" };
  if (n >= 3)  return { tier: "ember",  label: "Flamme Vivante",    next: 7,    color: "#f59e0b", accent: "#16b364", desc: "Ta série prend de l’élan !" };
  if (n >= 1)  return { tier: "spark",  label: "Étincelle Verte",   next: 3,    color: "#16b364", accent: "#34d399", desc: "Journée lancée — continue à ton rythme." };
  return { tier: "seed", label: "Graine en attente", next: 1, color: "#94a3b8", accent: "#cbd5e1", desc: "Note un premier repas pour allumer ta flamme." };
}

/** Icône SVG sur-mesure « Flamme-Feuille Ravia » (DA organique vert-émeraude & or, animée hors Mode sobre). */
export function raviaFlameSvg(days = 0, { size = 24, calm = false } = {}) {
  const info = flameTierInfo(days);
  const uid = `rf_${info.tier}_${size}`;
  const animCls = calm || info.tier === "seed" ? "" : " v66-flame-alive";
  if (info.tier === "seed") {
    return `<svg class="v66-flame-svg is-seed" width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path d="M18 6c-5.5 5.4-9.5 10.6-9.5 16a9.5 9.5 0 0 0 19 0c0-5.4-4-10.6-9.5-16Z" fill="#cbd5e1" fill-opacity=".35" stroke="#94a3b8" stroke-width="2" stroke-linejoin="round"/>
      <path d="M18 14v12m0-6c2.2-1.8 4-2.3 5-2.3" stroke="#94a3b8" stroke-width="1.8" stroke-linecap="round"/>
    </svg>`;
  }
  const outer = info.tier === "spark"
    ? `<stop offset="0%" stop-color="#34d399"/><stop offset="100%" stop-color="#0f8a4c"/>`
    : info.tier === "ember"
      ? `<stop offset="0%" stop-color="#fbbf24"/><stop offset="55%" stop-color="#16b364"/><stop offset="100%" stop-color="#0f7a43"/>`
      : info.tier === "solar"
        ? `<stop offset="0%" stop-color="#fde047"/><stop offset="48%" stop-color="#f97316"/><stop offset="100%" stop-color="#16b364"/>`
        : `<stop offset="0%" stop-color="#fde047"/><stop offset="40%" stop-color="#ec4899"/><stop offset="75%" stop-color="#f59e0b"/><stop offset="100%" stop-color="#16b364"/>`;
  const stars = info.tier === "legend" || info.tier === "solar"
    ? `<circle cx="7" cy="9" r="1.6" fill="#fbbf24" class="v66-flame-spark"/><circle cx="30" cy="11" r="1.3" fill="#34d399" class="v66-flame-spark"/>`
    : "";
  return `<svg class="v66-flame-svg is-${info.tier}${animCls}" width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <defs><linearGradient id="${uid}" x1="18" y1="3" x2="18" y2="33" gradientUnits="userSpaceOnUse">${outer}</linearGradient></defs>
    ${stars}
    <path class="v66-flame-outer" d="M18 3.5c-2.6 4.8-9.8 10-9.8 18A9.8 9.8 0 0 0 27.8 21.5c0-5.4-3.3-9.5-5.6-12.5-.5 2.4-1.8 3.9-3.1 4.4.4-3.7-.3-7.1-1.1-9.9Z" fill="url(#${uid})"/>
    <path class="v66-flame-inner" d="M18 14.2c-2.8 2.8-4.8 5.5-4.8 8.4a4.8 4.8 0 0 0 9.6 0c0-2.9-2-5.6-4.8-8.4Z" fill="#fffbeb" fill-opacity=".86"/>
    <path d="M18 17.5v8.2m0-4.2c1.8-1.4 3.2-1.8 4-1.8" stroke="#16b364" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`;
}

/** Avatar vectoriel coloré (initiales ou emoji) + couronne Chef + avatar spécial Ravia IA. */
export function raviaAvatarSvg(pseudo = "?", { isAi = false, isLeader = false, size = 38 } = {}) {
  if (isAi) {
    return `<span class="v66-avatar is-ai" style="width:${size}px;height:${size}px" aria-hidden="true">
      <svg viewBox="0 0 40 40" width="${size}" height="${size}" fill="none">
        <defs><linearGradient id="raviaAiAv" x1="0" y1="0" x2="40" y2="40"><stop offset="0%" stop-color="#16b364"/><stop offset="100%" stop-color="#6366f1"/></linearGradient></defs>
        <circle cx="20" cy="20" r="20" fill="url(#raviaAiAv)"/>
        <path d="M20 9c1.9 6.2 4.8 9.1 11 11-6.2 1.9-9.1 4.8-11 11-1.9-6.2-4.8-9.1-11-11 6.2-1.9 9.1-4.8 11-11Z" fill="#fff"/>
        <circle cx="30" cy="11" r="2.2" fill="#fde047"/>
      </svg>
    </span>`;
  }
  const clean = String(pseudo || "?").trim();
  let hash = 0;
  for (let i = 0; i < clean.length; i++) hash = ((hash << 5) - hash + clean.charCodeAt(i)) | 0;
  const [c1, c2] = AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length];
  const emojiM = clean.match(/\p{Extended_Pictographic}/u);
  const chars = emojiM ? emojiM[0] : (clean.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "?");
  const crown = isLeader ? `<span class="v66-avatar-crown" title="Chef du groupe">👑</span>` : "";
  return `<span class="v66-avatar" style="width:${size}px;height:${size}px;background:linear-gradient(135deg,${c1},${c2})" aria-hidden="true"><span>${chars}</span>${crown}</span>`;
}

/** Anneau de progression SVG fluide pour l'onglet Avancement Entre proches. */
export function progressRingSvg(pct = 0, { color = "var(--green)", size = 54, valueText = "" } = {}) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const r = 21, circ = +(2 * Math.PI * r).toFixed(2);
  const offset = +(circ * (1 - clamped / 100)).toFixed(2);
  return `<svg class="v66-ring" width="${size}" height="${size}" viewBox="0 0 54 54" aria-hidden="true">
    <circle cx="27" cy="27" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="5.5"/>
    <circle class="v66-ring-arc" cx="27" cy="27" r="${r}" fill="none" stroke="${color}" stroke-width="5.5" stroke-linecap="round"
      stroke-dasharray="${circ}" stroke-dashoffset="${offset}" transform="rotate(-90 27 27)"/>
    <text x="27" y="30.5" text-anchor="middle" fill="var(--fg)" font-size="11.5" font-weight="800">${valueText || clamped + "%"}</text>
  </svg>`;
}

/** Micro-particules emoji en jaillissement lors d'un encouragement Entre proches. */
export function burstEmoji(anchorEl, emoji = "🔥", S = null) {
  if (!particlesAllowed(S) || !anchorEl) return;
  const r = anchorEl.getBoundingClientRect();
  if (!r.width) return;
  for (let i = 0; i < 6; i++) {
    const p = document.createElement("span");
    p.textContent = emoji;
    p.setAttribute("aria-hidden", "true");
    p.style.cssText = `position:fixed;left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;font-size:${14 + Math.random() * 8}px;pointer-events:none;z-index:130;`;
    document.body.append(p);
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
    const dist = 34 + Math.random() * 34;
    const dx = Math.cos(angle) * dist, dy = Math.sin(angle) * dist;
    const a = window.RaviaMotion?.play(p, [
      { transform: "translate(-50%,-50%) scale(.5)", opacity: 1 },
      { transform: `translate(calc(-50% + ${dx.toFixed(1)}px),calc(-50% + ${dy.toFixed(1)}px)) scale(1.15)`, opacity: 0 },
    ], { duration: 620 + Math.random() * 180, easing: "cubic-bezier(.22,.8,.32,1)" });
    (a ? a.finished : Promise.resolve()).finally(() => p.remove());
  }
  try { navigator.vibrate?.(10); } catch {}
}

/** Célébration quotidienne non intrusive quand la Flamme-Feuille Ravia s'allume. */
export function celebrateDailyFlame(days, S = null) {
  if (!days || days < 1 || S?.bocoRpg?.calmMode) return;
  if (matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const old = document.getElementById("v66FlameBanner");
  if (old) old.remove();
  const info = flameTierInfo(days);
  const el = document.createElement("div");
  el.id = "v66FlameBanner";
  el.className = "v66-flame-banner";
  el.setAttribute("role", "status");
  el.innerHTML = `${raviaFlameSvg(days, { size: 36 })}<div><strong>Série : ${days} jour${days > 1 ? "s" : ""} d’affilée !</strong><small>${info.label} · ${info.desc}</small></div>`;
  document.body.append(el);
  if (days === 3 || days === 7 || days === 14 || days === 30) launchBanquetConfetti(S);
  setTimeout(() => { el.classList.add("is-out"); setTimeout(() => el.remove(), 360); }, 3200);
}
