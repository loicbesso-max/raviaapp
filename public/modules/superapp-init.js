// Ravia Super-App v65 — Orchestrateur léger branchant les 5 modules ES natifs sur RaviaCore.
import {
  ZONES, detectPantryZone, fuzzyMatchFr, isNonFoodItem, normFr,
  predictRestock, setPantryItemState, shopAisleOf, updateConsumptionEma,
} from "./pantry-predict.js";
import {
  animateMealDrop, awardEthicalXp, bocoRpgSummaryHtml, celebrateDailyFlame,
  ensureBocoRpg, flameTierInfo, flyToTarget, initAdaptiveGpuBudget,
  initDrawerSwipePhysics, raviaFlameSvg, setCoachBocoMood,
} from "./motion-boco.js";
import {
  RaviaActionBus, RaviaLocalRouter, RaviaUndoStack, TOOL_MAP, isConditionalOrHypothetical, mealSlotSignature, parseFoodPreferenceList, toolSchemasForApi,
} from "./ai-agent.js";
import { isMentioningRavia, mountSocialV2, renderSocialHome } from "./social-chat.js";
import { mountCookMode } from "./cook-mode.js";

function bootSuperApp() {
  const core = window.RaviaCore;
  if (!core) return;
  const S = () => core.getS();

  initAdaptiveGpuBudget();
  initDrawerSwipePhysics(core);
  mountSocialV2(core);
  mountCookMode(core);

  // Exposer les APIs globales pour les tests & l'interopérabilité
  window.RaviaSuperApp = {
    version: "v66.5",
    isMentioningRavia,
    flameTierInfo,
    TOOL_MAP,
    mealSlotSignature,
    isConditionalOrHypothetical,
    parseFoodPreferenceList,
    RaviaActionBus,
    RaviaLocalRouter,
    RaviaUndoStack,
    toolSchemasForApi,
    predictRestock: (h = 5) => predictRestock(S(), core, h),
    updateConsumptionEma: (fam, ts) => updateConsumptionEma(S(), fam, ts),
    fuzzyMatchFr,
    shopAisleOf,
    isNonFoodItem,
  };

  // ---------- 1. Boc'o miniature expressive dans la barre du Coach ----------
  const topbar = document.querySelector(".topbar");
  if (topbar && !document.getElementById("v65CoachBoco")) {
    const bocoWrap = document.createElement("span");
    bocoWrap.id = "v65CoachBoco";
    bocoWrap.className = "v65-coach-boco";
    bocoWrap.hidden = true;
    bocoWrap.setAttribute("aria-hidden", "true");
    topbar.insertBefore(bocoWrap, document.getElementById("chatClear"));
    setCoachBocoMood("happy", core);
  }

  // ---------- 1b. Flamme-Feuille Ravia (DA Duolingo-style) dans la topbar du Journal ----------
  let flamePill = document.getElementById("v66StreakPill");
  if (topbar && !flamePill) {
    flamePill = document.createElement("button");
    flamePill.type = "button";
    flamePill.id = "v66StreakPill";
    flamePill.className = "v66-streak-pill";
    flamePill.setAttribute("aria-label", "Ma série quotidienne Ravia");
    flamePill.hidden = true;
    const socialBtn = document.getElementById("v62JournalSocial");
    if (socialBtn) topbar.insertBefore(flamePill, socialBtn);
    else topbar.append(flamePill);
    flamePill.onclick = () => openStreakSheet();
  }

  function renderFlamePill() {
    if (!flamePill) return;
    const onJournal = core.curPage?.() === "pgJournal";
    const state = S();
    const calm = !!state.bocoRpg?.calmMode;
    const days = typeof core.streakLength === "function" ? core.streakLength(true) : 0;
    const todayDone = typeof core.dayItems === "function" ? core.dayItems(core.todayStr()).length > 0 : false;
    flamePill.hidden = !onJournal || calm;
    flamePill.classList.toggle("is-lit", days > 0 && todayDone);
    flamePill.classList.toggle("is-warm", days > 0 && !todayDone);
    flamePill.innerHTML = `${raviaFlameSvg(days, { size: 22, calm })}<span class="tnum">${days}</span>`;
    flamePill.setAttribute("aria-label", days
      ? `Flamme Ravia : ${days} jour${days > 1 ? "s" : ""} d’affilée. Appuyer pour voir le détail`
      : "Flamme Ravia : 0 jour. Note un repas pour l’allumer");
  }

  function openStreakSheet() {
    const body = document.getElementById("v66StreakBody");
    if (!body) return;
    const state = S();
    const calm = !!state.bocoRpg?.calmMode;
    const td = core.todayStr();
    const days = typeof core.streakLength === "function" ? core.streakLength(true) : 0;
    const info = flameTierInfo(days);
    const savedTotal = Object.values(state.pantrySavedByDay || {}).reduce((a, b) => a + (Number(b) || 0), 0);
    const weekDots = Array.from({ length: 7 }, (_, i) => {
      const d = core.shift(td, i - 6);
      const active = typeof core.dayItems === "function" && core.dayItems(d).length > 0;
      const lbl = new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "short" }).slice(0, 2);
      return `<div class="v66-week-dot${active ? " is-on" : ""}${d === td ? " is-today" : ""}">
        <span>${active ? raviaFlameSvg(Math.max(1, days), { size: 22, calm }) : "<i></i>"}</span>
        <small>${core.esc(lbl)}</small>
      </div>`;
    }).join("");
    const nextGoalHtml = info.next
      ? `<p class="v66-streak-next">Prochain palier : <b>${info.next} jour${info.next > 1 ? "s" : ""}</b></p>`
      : `<p class="v66-streak-next">🏆 Palier maximal atteint !</p>`;
    body.innerHTML = `
      <div class="v66-streak-hero">
        <div class="v66-streak-orb">${raviaFlameSvg(days, { size: 72, calm })}</div>
        <strong class="v66-streak-big tnum">${days} jour${days > 1 ? "s" : ""}</strong>
        <span class="v66-streak-tier">${core.esc(info.label)}</span>
        <p>${core.esc(info.desc)}</p>
        ${nextGoalHtml}
      </div>
      <div class="v66-week-dots" aria-label="7 derniers jours">${weekDots}</div>
      <div class="v66-streak-stats">
        <div><small>Anti-gaspi</small><strong>♻️ ${savedTotal} produit${savedTotal > 1 ? "s" : ""}</strong></div>
        <div><small>Objectif bienveillant</small><strong>À ton rythme</strong></div>
      </div>
      <p class="hint" style="margin:8px 0 0;text-align:center">Un seul repas noté dans la journée suffit à garder ta flamme vivante. Aucune pression sur les chiffres.</p>`;
    core.openSheet("sheetV66Streak");
  }

  window.RaviaFlame = {
    refresh: renderFlamePill,
    celebrate: (days) => celebrateDailyFlame(days, S()),
    open: openStreakSheet,
  };

  // ---------- 2. Journal épuré (quêtes/XP Boc'o déplacés hors parcours principal dans Plus) + Mode Sobre ----------
  function syncCalmModeUi() {
    const calm = !!S().bocoRpg?.calmMode;
    document.documentElement.dataset.raviaCalm = calm ? "on" : "off";
    const sw = document.getElementById("settingsCalmMode");
    if (sw) sw.checked = calm;
    renderFlamePill();
  }

  function renderMoreRpgEnhancements() {
    const pgMore = document.getElementById("pgMore");
    if (!pgMore) return;
    let slot = document.getElementById("v65RpgSlot");
    if (!slot) {
      slot = document.createElement("div");
      slot.id = "v65RpgSlot";
      const footer = pgMore.querySelector(".more-footer");
      if (footer) footer.before(slot);
      else pgMore.append(slot);
    }
    slot.innerHTML = bocoRpgSummaryHtml(S(), core);
    slot.querySelectorAll("[data-v65-calm-toggle]").forEach(btn => btn.onclick = () => {
      const r = ensureBocoRpg(S(), core.todayStr());
      r.calmMode = !r.calmMode;
      core.saveNow();
      syncCalmModeUi();
    renderFlamePill();
      renderMoreRpgEnhancements();
      core.toast(r.calmMode ? "Mode sobre activé" : "Mode Boc'o activé");
    });
  }

  const calmSwitch = document.getElementById("settingsCalmMode");
  if (calmSwitch) {
    calmSwitch.onchange = () => {
      const r = ensureBocoRpg(S(), core.todayStr());
      r.calmMode = !!calmSwitch.checked;
      core.saveNow();
      syncCalmModeUi();
      renderMoreRpgEnhancements();
      core.toast(r.calmMode ? "Mode sobre activé" : "Mode Boc'o activé");
    };
  }

  function renderJournalEnhancements() {
    // Retirer tout ancien slot RPG du Journal pour garder le parcours principal épuré
    const oldInJournal = document.querySelector("#pgJournal #v65RpgSlot");
    if (oldInJournal) oldInJournal.remove();
    syncCalmModeUi();

    // Injecter une mini Assiette Vivante plateArt() sur chaque carte repas ayant des aliments (sauf en mode sobre)
    if (S().bocoRpg?.calmMode) return;
    const d = core.dayRead?.() || {};
    document.querySelectorAll("#mealsWrap .meal").forEach(card => {
      const head = card.querySelector("[data-meal-open]");
      const mid = head?.dataset?.mealOpen;
      const items = mid ? (d[mid] || []) : [];
      if (!items.length || head.querySelector(".v65-meal-miniplate")) return;
      const ic = head.querySelector(".meal-ic");
      if (!ic) return;
      const mini = document.createElement("span");
      mini.className = "v65-meal-miniplate";
      mini.setAttribute("aria-hidden", "true");
      mini.innerHTML = core.plateArt(items.map(x => x.name), items[0]?.name || "");
      ic.replaceWith(mini);
    });
  }

  // ---------- 3. Garde-manger : Zones Frigo/Congél/Placard + Entamé J+3 + Prévision Réassort ----------
  let activeZoneFilter = "all";
  function renderStockEnhancements() {
    const pg = document.getElementById("pgStock");
    if (!pg) return;
    const state = S();

    // Barre de filtres par zone + carte Réassort prédictif
    let bar = document.getElementById("v65StockTop");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "v65StockTop";
      const list = document.getElementById("stockList");
      if (list) list.before(bar);
    }
    const activeListLabel = core.v62ListName?.(core.v62ListRecord?.()) || "Moi";
    const restock = predictRestock(state, core, 5);
    const restockHtml = restock.length
      ? `<div class="v65-restock-card"><strong>🔮 Réassort conseillé → Liste « ${core.esc(activeListLabel)} »</strong><div class="v65-restock-chips">${restock.slice(0, 6).map(r => `<button type="button" class="v65-restock-chip" data-v65-restock="${core.esc(r.item)}">+ ${core.esc(r.item)} <small>~${r.daysLeftEst} j</small></button>`).join("")}</div></div>`
      : "";
    bar.innerHTML = `
      ${restockHtml}
      <div class="v65-zone-tabs" role="group" aria-label="Filtrer par zone">
        <button type="button" data-v65-zone="all" aria-pressed="${activeZoneFilter === "all"}">Tout (${state.pantry.length})</button>
        ${Object.values(ZONES).map(z => {
          const n = state.pantry.filter(p => (p.zone || detectPantryZone(p.name)) === z.id).length;
          return `<button type="button" data-v65-zone="${z.id}" aria-pressed="${activeZoneFilter === z.id}">${z.icon} ${z.label} (${n})</button>`;
        }).join("")}
      </div>`;

    bar.querySelectorAll("[data-v65-zone]").forEach(b => b.onclick = () => {
      activeZoneFilter = b.dataset.v65Zone;
      renderStockEnhancements();
    });
    bar.querySelectorAll("[data-v65-restock]").forEach(b => b.onclick = () => {
      const name = b.dataset.v65Restock;
      const rows = core.v62ShopRows();
      const targetLabel = core.v62ListName?.(core.v62ListRecord?.()) || "Moi";
      if (!rows.some(x => !x.done && normFr(x.name) === normFr(name))) {
        rows.push({ id: core.uid(), name, done: false, food: !isNonFoodItem(name) });
        core.saveNow();
        flyToTarget(b, document.getElementById("groceryShop"), "🛒", state);
        core.toast(`${name} ajouté à « ${targetLabel} » ✓`);
      } else {
        core.toast(`${name} est déjà sur « ${targetLabel} »`);
      }
    });

    // Enrichir chaque ligne du garde-manger (Zone badge cyclable sans closure figée, bouton Entamé respectueux des dates saisies, EMA sur Fini)
    document.querySelectorAll("#stockList .pantry-row").forEach(row => {
      const pid = row.querySelector("[data-ps]")?.dataset?.ps;
      const item = state.pantry.find(x => x.id === pid);
      if (!item) return;
      const zone = item.zone || detectPantryZone(item.name);
      row.hidden = activeZoneFilter !== "all" && zone !== activeZoneFilter;

      const quick = row.querySelector(".pantry-quick");
      if (quick) {
        const zInfo = ZONES[zone] || ZONES.placard;
        let zBtn = quick.querySelector("[data-v65-zone-cycle]");
        if (!zBtn) {
          zBtn = document.createElement("button");
          zBtn.type = "button";
          zBtn.dataset.v65ZoneCycle = item.id;
          quick.append(zBtn);
        }
        zBtn.textContent = `${zInfo.icon} ${zInfo.label}`;
        zBtn.setAttribute("aria-label", `Zone de ${item.name} : ${zInfo.label}. Appuyer pour changer`);
        zBtn.onclick = () => {
          const order = ["frigo", "congel", "placard"];
          const curZone = item.zone || detectPantryZone(item.name);
          const idx = order.indexOf(curZone);
          item.zone = order[((idx < 0 ? 0 : idx) + 1) % order.length];
          core.saveNow();
          renderStockEnhancements();
        };

        let openBtn = quick.querySelector("[data-v65-open]");
        if (!openBtn) {
          openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.dataset.v65Open = item.id;
          quick.append(openBtn);
        }
        const isOpened = item.state === "opened";
        const manualDateKept = isOpened && item.expiry && item.expirySuggested === false;
        openBtn.setAttribute("aria-pressed", String(isOpened));
        openBtn.textContent = isOpened ? (manualDateKept ? "Entamé ✓" : "Entamé (J+3)") : "Entamé";
        openBtn.onclick = () => {
          setPantryItemState(state, core, item, item.state === "opened" ? "normal" : "opened");
          core.saveNow();
          core.renderStock();
        };
      }

      // Alimenter l'EMA + XP anti-gaspi au clic sur "Fini"
      const emptyBtn = row.querySelector("[data-stock-empty]");
      if (emptyBtn && !emptyBtn.dataset.v65EmaBound) {
        emptyBtn.dataset.v65EmaBound = "1";
        emptyBtn.addEventListener("click", () => {
          updateConsumptionEma(state, core.priceCategory?.(item.name)?.family || item.name);
          awardEthicalXp(state, core, "save_dlc");
        }, true);
      }
    });
  }

  // ---------- 4. Courses : Tri par rayons (uniquement non cochés, sans encombrer le haut à 360px) + Vol Bézier ----------
  function renderShopEnhancements() {
    const listWrap = document.getElementById("shopList");
    if (!listWrap) return;
    const state = S();
    const oldToggle = document.getElementById("v65AisleToggle");
    if (oldToggle) oldToggle.remove();
    const optBtn = document.getElementById("v656AisleOption");
    if (optBtn) optBtn.textContent = state.shopByAisle ? "✓ Trié par rayons (ordre simple)" : "🏪 Trier par rayons";

    if (state.shopByAisle) {
      const uncheckedWrap = document.getElementById("v656UncheckedWrap") || listWrap;
      const rows = [...uncheckedWrap.querySelectorAll(".shop-item:not(.done)")];
      if (rows.length > 1) {
        const byAisle = new Map();
        for (const el of rows) {
          const nm = el.querySelector(".nm")?.textContent || "";
          const aisle = shopAisleOf(nm);
          if (!byAisle.has(aisle.id)) byAisle.set(aisle.id, { aisle, els: [] });
          byAisle.get(aisle.id).els.push(el);
        }
        const groups = [...byAisle.values()].sort((a, b) => a.aisle.order - b.aisle.order);
        uncheckedWrap.innerHTML = "";
        for (const g of groups) {
          const h = document.createElement("div");
          h.className = "v65-aisle-head";
          h.textContent = `${g.aisle.icon} ${g.aisle.label}`;
          uncheckedWrap.append(h, ...g.els);
        }
      }
    }

    // Vol courbe Bézier vers l'onglet Garde-manger quand un article est coché
    listWrap.querySelectorAll("[data-sh-toggle]").forEach(btn => {
      if (btn.dataset.v65FlyBound) return;
      btn.dataset.v65FlyBound = "1";
      btn.addEventListener("click", () => {
        if (btn.getAttribute("aria-checked") === "false") {
          flyToTarget(btn, document.getElementById("groceryStock"), "🧺", state);
        }
      }, true);
    });
  }

  // ---------- 5. Coach Central : Routeur Local (<6ms) + Tool-Calling Natif + Bouton Annuler 1-tap ----------
  function renderChatEnhancements() {
    const scroll = document.getElementById("chatScroll");
    if (!scroll) return;
    const state = S();
    // Attacher les boutons Annuler (RaviaUndoStack) et Confirmer 1-tap (NIV. 2 Groupe)
    scroll.querySelectorAll(".bubble.a").forEach((bubble, idx) => {
      const assistantMsgs = state.chat.filter(m => m.role === "assistant");
      const msg = assistantMsgs[idx];
      if (!msg) return;
      if (msg.v65ReceiptId && !bubble.querySelector("[data-v65-undo]")) {
        const bar = document.createElement("div");
        bar.className = "v65-act-bar";
        bar.innerHTML = `<span class="v65-act-tag">${msg.v65LocalMs ? `⚡ Local ${msg.v65LocalMs} ms` : "✨ Action appliquée"}</span><button type="button" class="v65-undo-btn" data-v65-undo="${core.esc(msg.v65ReceiptId)}">↩ Annuler</button>`;
        bar.querySelector("[data-v65-undo]").onclick = () => {
          if (RaviaActionBus.undo(msg.v65ReceiptId, core)) {
            delete msg.v65ReceiptId;
            msg.content += "\n_(Action annulée)_";
            core.saveNow();
            core.renderChat();
          }
        };
        bubble.append(bar);
      }
      const pendingList = Array.isArray(msg.v65PendingGroup) ? msg.v65PendingGroup : [];
      if (pendingList.length && !bubble.querySelector("[data-v65-confirm-grp]")) {
        const box = document.createElement("div");
        box.className = "v65-confirm-box";
        box.innerHTML = pendingList.map((p, j) => {
          const isLocal = p.kind === "local";
          const icon = isLocal ? (p.staleRefreshed ? "🔄 Nouvel aperçu · " : "🗓️") : "🔒";
          const grpSelect = !isLocal && Array.isArray(p.availableGroups) && p.availableGroups.length > 1
            ? `<select class="v65-grp-select" data-v65-grp-sel="${j}" aria-label="Choisir le groupe">
                 <option value="">Choisir le groupe…</option>
                 ${p.availableGroups.map(g => `<option value="${core.esc(g.gid)}"${p.args?.gid === g.gid ? " selected" : ""}>${core.esc(g.name)}</option>`).join("")}
               </select>`
            : "";
          return `
          <div class="v65-confirm-row">
            <div class="v65-confirm-copy">
              <span>${icon} ${core.esc(p.previewText)}</span>
              ${grpSelect}
            </div>
            <div class="v65-confirm-btns">
              <button type="button" class="btn sec v65-btn-sm" data-v65-dismiss-grp="${j}">${isLocal ? "Annuler" : "Fermer"}</button>
              <button type="button" class="btn v65-btn-sm" data-v65-confirm-grp="${j}">Confirmer</button>
            </div>
          </div>`;
        }).join("");

        box.querySelectorAll("[data-v65-dismiss-grp]").forEach(b => b.onclick = () => {
          const j = +b.dataset.v65DismissGrp;
          const item = pendingList[j];
          pendingList.splice(j, 1);
          msg.content += item?.kind === "local"
            ? "\n_(Action annulée — rien n'a été modifié)_"
            : "\n_(Envoi annulé — rien n'a été publié)_";
          core.saveNow();
          core.renderChat();
        });

        box.querySelectorAll("[data-v65-confirm-grp]").forEach(b => b.onclick = async () => {
          if (b.disabled || b.dataset.sending === "1") return;
          const j = +b.dataset.v65ConfirmGrp;
          const item = pendingList[j];
          if (!item) return;

          // Confirmation 1-tap locale (meal_move / meal_delete / meal_swap) avec contrôle anti-TOCTOU
          if (item.kind === "local") {
            b.disabled = true;
            b.dataset.sending = "1";
            const out = RaviaActionBus.executeBatch([item], core, { confirmedLocal: true, bypassIdempotency: true });
            if (out.staleRefreshed && out.pendingConfirm?.length) {
              pendingList.splice(j, 1, ...out.pendingConfirm);
              if (out.results?.length) {
                msg.content += "\n" + out.results.map(x => `• ${x}`).join("\n");
              }
              core.toast("Le repas a changé : vérifie le nouvel aperçu.");
              core.saveNow();
              core.renderChat();
              return;
            }
            pendingList.splice(j, 1);
            if (out.receiptId) msg.v65ReceiptId = out.receiptId;
            if (out.results?.length) {
              msg.content += "\n" + out.results.map(x => `• ${x}`).join("\n");
            } else {
              msg.content += "\n_(Aucune modification effectuée)_";
            }
            core.saveNow();
            core.renderChat();
            return;
          }

          // Confirmation 1-tap Groupe (Entre proches)
          const sel = box.querySelector(`[data-v65-grp-sel="${j}"]`);
          if (sel) {
            if (!sel.value) { core.toast("Choisis d'abord le groupe cible."); sel.focus(); return; }
            item.args = { ...(item.args || {}), gid: sel.value };
          }
          b.disabled = true;
          b.dataset.sending = "1";
          b.textContent = "Envoi…";
          let out = { ok: false, message: "Module Entre proches indisponible." };
          try {
            if (typeof window.RaviaSocialV2?.runAgentAction === "function") {
              out = await window.RaviaSocialV2.runAgentAction(item.name, item.args || {});
            }
          } catch (err) {
            out = { ok: false, message: err?.message || "Erreur réseau : rien n'a été publié." };
          }
          if (out?.ok) {
            pendingList.splice(j, 1);
            msg.content += `\n• ${out.message || "Envoyé au groupe ✓"}`;
            core.saveNow();
            core.renderChat();
          } else {
            b.disabled = false;
            delete b.dataset.sending;
            b.textContent = "Réessayer";
            const errNote = out?.message || "Échec de l'envoi : non publié.";
            core.toast(errNote);
          }
        });
        bubble.append(box);
      }
    });
  }

  // Intercepter les commandes locales rapides AVANT d'appeler /api/ai (< 6 ms, 0 € API)
  core.setLocalCoachHandler(async txt => {
    const routed = RaviaLocalRouter.route(txt, core);
    if (!routed.handled) return false;
    setCoachBocoMood("happy", core);
    const state = S();
    if (routed.localReply && !routed.calls.length) {
      state.chat.push(
        { role: "user", content: txt },
        { role: "assistant", content: routed.localReply, v65LocalMs: routed.ms }
      );
      core.saveNow();
      core.renderChat();
      return true;
    }
    const res = RaviaActionBus.executeBatch(routed.calls, core);
    const lines = [];
    if (res.results.length) lines.push(res.results.map(x => `• ${x}`).join("\n"));
    if (res.pendingConfirm.length) {
      const hasLocal = res.pendingConfirm.some(p => p.kind === "local");
      const hasGroup = res.pendingConfirm.some(p => p.kind !== "local");
      lines.push(hasLocal && hasGroup
        ? "Vérifie et confirme chaque action ci-dessous avant application :"
        : hasLocal
          ? "Vérifie et confirme en un geste ci-dessous (rien n'a encore été modifié) :"
          : "Confirme en un geste ci-dessous avant l'envoi au groupe :");
    }
    state.chat.push(
      { role: "user", content: txt },
      {
        role: "assistant",
        content: lines.join("\n\n") || "Aucune modification effectuée.",
        v65ReceiptId: res.receiptId || undefined,
        v65LocalMs: routed.ms,
        v65PendingGroup: res.pendingConfirm.length ? res.pendingConfirm : undefined,
      }
    );
    core.saveNow();
    core.renderChat();
    return true;
  });

  // Exécuter les tool_calls natifs renvoyés par Gemini / OpenRouter
  core.setNativeToolsHandler((toolCalls, replyObj) => {
    if (!Array.isArray(toolCalls) || !toolCalls.length) return null;
    const res = RaviaActionBus.executeBatch(toolCalls, core);
    if (res.receiptId) replyObj.v65ReceiptId = res.receiptId;
    if (res.pendingConfirm.length) replyObj.v65PendingGroup = res.pendingConfirm;
    return res;
  });

  // Brancher les hooks de rendu après les rendus natifs de index.html
  core.onAfterRender((hook, arg) => {
    if (hook === "meals" || hook === "page:pgJournal") renderJournalEnhancements();
    if (hook === "stock" || hook === "page:pgStock") renderStockEnhancements();
    if (hook === "shop" || hook === "page:pgShop") renderShopEnhancements();
    if (hook === "chat" || hook === "page:pgCoach") {
      renderChatEnhancements();
      const boco = document.getElementById("v65CoachBoco");
      if (boco) boco.hidden = core.curPage() !== "pgCoach";
    }
    if (hook === "page") {
      const boco = document.getElementById("v65CoachBoco");
      if (boco) boco.hidden = arg !== "pgCoach";
      renderFlamePill();
      if (arg === "pgMore") renderMoreRpgEnhancements();
      if (arg === "pgSettings") syncCalmModeUi();
      if (arg === "pgSocial") renderSocialHome(core);
      window.RaviaSocialV2?.syncPolling?.();
      if (arg === "pgSocialGroup") window.RaviaSocialV2?.refresh();
    }
    if (hook === "socialGroup") window.RaviaSocialV2?.refresh();
  });

  // Rendu initial
  syncCalmModeUi();
  renderJournalEnhancements();
  renderMoreRpgEnhancements();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootSuperApp);
} else {
  bootSuperApp();
}
