# Ravia Super-App v66.5 — Choix décochés préservés au recalcul & gestion explicite des contenants sans contenance (« 1 boîte »)

## Correctifs v66.5 (suite aux 10 simulations 6 mois sur v66.4)
1. **Préservation des ingrédients décochés & signalement ciblé des changements (`openConfirmDinnerBox` dans `social-chat.js`)** :
   - Les choix de l'utilisateur (`userChoices`) et les contenances saisies (`capacityOverrides`) sont mémorisés pendant toute l'ouverture de l'aperçu (y compris lors des recalculs déclenchés par polling, `shared_get` ou `staleShared`) : un ingrédient décoché (ex. le riz) **ne se recoche plus** si un proche modifie un autre article (ex. les tomates).
   - Seuls les ingrédients réellement modifiés depuis le rendu précédent reçoivent un badge **`Modifié`** (`.v665-changed`) et sont listés nominativement dans le bandeau (`Mis à jour depuis la liste du foyer : Tomates concassées (tes autres choix sont conservés).`).
2. **Contenants sans contenance connue (« 1 boîte », « 2 pots »…) jamais ignorés silencieusement (`social.mjs`, `social-chat.js`)** :
   - Dans l'aperçu de confirmation, toute ligne des courses à contenance inconnue ou unité différente propose un champ facultatif **`Contenance connue`** (`Ex. 400 g`) qui recalcule en direct et met à jour la ligne à la confirmation.
   - Si aucune contenance n'est saisie, le serveur (`applyPollConfirmToShared`) n'ignore plus la demande : il marque explicitement la ligne existante **`⚠️ à vérifier · 400 g requis`** (`needsCheck: true`, `checkNote`, `pollChecks[mid]` idempotent), affiche un bouton **`Préciser`** directement sur la ligne dans l'onglet Foyer, et rapporte distinctement les lignes à vérifier dans le récapitulatif du chat, la carte du sondage et le toast.

---

# Ravia Super-App v66.4 — Recalcul à jour & garde-fou anti-TOCTOU sur la confirmation dîner

## Correctifs v66.4 (suite au retest v66.3)
- **Correction de la référence périmée dans le chat (`renderChatTab`, `openConfirmDinnerBox`)** : les boutons du fil de chat ne capturent plus l'ancien objet `group` en closure ; à chaque ouverture de l'aperçu de confirmation, Ravia lit l'état courant (`core.v61Group()`) **et** rafraîchit systématiquement la dernière liste/frigo du foyer via `shared_get`. Avec `10 g` de tomates ajoutés après l'affichage du sondage, rouvrir l'aperçu propose immédiatement **`390 g`** (et non plus `400 g` qui produisait `410 g`).
- **Mise à jour en direct si la liste change pendant que l'aperçu est ouvert (`activeDinnerConfirm` / `sharedListSig`)** : dès qu'une mise à jour arrive (localement ou par polling), l'aperçu recalcule et réaffiche automatiquement les nouvelles quantités avec un bandeau d'avertissement ambre avant toute confirmation.
- **Garde-fou serveur anti-TOCTOU (`expectedSharedRev` sur `chat_confirm_poll` dans `netlify/functions/social.mjs`)** : si la révision des courses/frigo partagés a changé entre l'ouverture de l'aperçu et le clic sur **Confirmer**, le serveur refuse toute écriture silencieuse et renvoie `{ ok: true, staleShared: true, confirmed: false, shared }` afin que l'écran affiche immédiatement le nouveau calcul à re-confirmer.

---

# Ravia Super-App v66.3 — Reprise automatique des confirmations interrompues & quantités déjà aux courses

## Correctifs v66.3 (suite au retest v66.2 à deux profils)
1. **Reprise automatique d'une confirmation interrompue (`reconcilePendingPollConfirms` dans `netlify/functions/social.mjs` + état `Confirmation en attente` dans `social-chat.js`)** :
   - Protocole en 3 phases avec journal d'intention (**Write-Ahead Intent** `m.meta.confirming` écrit dans `grp/${gid}/chat` **avant** toute écriture dans `grp/${gid}/shared`, puis application idempotente dans `shared`, puis finalisation `m.meta.confirmed` + récapitulatif dans `chat`).
   - En cas de panne serveur entre les deux écritures, le second profil ne voit plus jamais un sondage ouvert contredisant les courses : dès la lecture suivante (`state`, `chat_list` ou `shared_get`, y compris via le polling automatique 4,5 s), `reconcilePendingPollConfirms()` **achève automatiquement** la confirmation interrompue pour tous les membres sans qu'aucun utilisateur n'ait à cliquer « Réessayer ».
   - Si le stockage reste momentanément indisponible, le sondage affiche explicitement **« ⏳ Confirmation en attente »** (votes verrouillés + bouton `↻ Finaliser`) jusqu'à réconciliation.
2. **Même calcul de quantité pour les courses déjà sur la liste que pour le frigo (`computeDinnerPollMissing`, `applyPollConfirmToShared`)** :
   - Les quantités déjà présentes dans les courses du foyer (ex. `10 g de tomates`) sont désormais mesurées et cumulées avec le frigo selon les mêmes règles.
   - Avec `10 g` de tomates aux courses pour `400 g` requis, Ravia ne les écarte plus des manquants : elles passent dans **« ⚠️ À vérifier (frigo / courses) »** (`10 g aux courses · 400 g requis (manque 390 g)`), cochées par défaut.
   - À la confirmation, le serveur **complète la ligne existante** (`10 g + 390 g → 400 g`) avec le marqueur idempotent `pollAugments[mid]` (zéro doublon et compte exact en cas de reprise). Une quantité inconnue aux courses ou au frigo reste également dans « À vérifier ».

---

# Ravia Super-App v66.2 — Confirmation dîner atomique & vérification des quantités au frigo

## Correctifs v66.2 (suite au retest v66.1)
1. **« Confirmer le dîner » en une seule opération serveur idempotente (`chat_confirm_poll` dans `netlify/functions/social.mjs` + `social-chat.js`)** :
   - Le client n'enchaîne plus `shared_ops` puis `chat_confirm_poll` : il envoie une **seule requête** `chat_confirm_poll` contenant `{ mid, optionIndex, items }`.
   - Le serveur ajoute les ingrédients manquants aux courses du foyer avec des identifiants déterministes (`poll_<mid>_<idx>`) et le marqueur `fromPoll: mid`, puis verrouille le sondage et publie le récapitulatif exact dans le chat.
   - **Réessayable sans doublon ni compteur à 0** : si une coupure survient pendant ou entre les écritures, réessayer `chat_confirm_poll` ne duplique aucun article, retrouve le compte exact des articles ajoutés via `fromPoll: mid` (jamais « 0 ajout » à tort) et renvoie `alreadyConfirmed: true` si le sondage était déjà validé.
2. **Contrôle des quantités au frigo : « Déjà au frigo » vs « ⚠️ À vérifier » (`computeDinnerPollMissing`, `openConfirmDinnerBox`, `renderFoyerTab`)** :
   - L'ajout au frigo partagé sépare désormais proprement le nom et la quantité (`20 g de poulet` → `poulet` + `20 g`), et la comparaison lit aussi bien `row.qty` que les quantités inline dans `row.name`.
   - Un ingrédient n'est classé **« ✅ Déjà au frigo »** que si la quantité mesurée couvre réellement le besoin de la recette (ex. `>= 420 g` pour le curry).
   - Si la quantité au frigo est **insuffisante** (ex. `20 g de poulet` pour `420 g` requis → indique `manque 400 g`), **inconnue** ou dans une **unité différente**, l'ingrédient apparaît dans un bloc ambre **« ⚠️ À vérifier au frigo »**, **coché par défaut** pour ne pas être écarté silencieusement des manquants.
   - Sélecteur de portions intégré (`1..12`, par défaut le nombre de portions de la recette) pour ajuster les quantités requises au foyer.

---

# Ravia Super-App v66.1 — Entre proches prêt pour la bêta (Temps réel, Signature IA serveur, Sondage Dîner → Courses du foyer) & Correctifs Allergènes / Répéter

## Correctifs v66.1 (suite à l'audit complet v66.0)
1. **Chat temps réel sans saut de lecture + Brouillon & « Réessayer » (`social-chat.js`)** :
   - Rafraîchissement automatique toutes les 4,5 s tant que le groupe est affiché (`syncPolling`), avec comparaison de signature DOM (`lastChatSig`) et conservation de la position de lecture (+ pilule `↓ Nouveaux messages` si l'utilisateur lit plus haut).
   - En cas d'échec d'envoi, le champ `#v65ChatInput` et la réponse citée ne sont plus vidés : une bannière affiche le motif et propose **`↻ Réessayer`**.
2. **Signature « Ravia IA » garantie côté serveur + Signalement par bulle (`social.mjs`, `ai.mjs`, `social-chat.js`)** :
   - Suppression de l'acceptation de texte client sur `chat_ai_reply` (renvoie `403 ravia_ai_server_only`).
   - Nouvelle action serveur **`chat_ask_ai`** : le serveur lit lui-même le contexte du groupe (10 derniers messages, pseudos, courses/frigo partagés — jamais le journal privé), appelle directement le fournisseur IA via `askUpstream()`, applique `cleanChatText()` et signe le message `pid: "ravia_ai", serverSigned: true`.
   - Bouton **`🚩`** sur chaque bulle reçue (membres et Ravia IA) branché sur le formulaire natif `/api/report`.
3. **Confidentialité du chat, consentement `@Ravia` & effacement au départ / exclusion (`social.mjs`, `index.html`, `suppression.html`)** :
   - Accord explicite (`#v661SocialAiDialog`, `S.socialAiConsent`) avant le premier `@Ravia` dans un groupe, détaillant les données transmises (messages récents, pseudos, foyer partagé) et celles qui restent privées.
   - Dans `removeMemberFromGroup()` (`leave`, `kick_member`, `deleteMe`) : suppression immédiate des messages, votes et réactions du membre concerné dans `grp/${gid}/chat`, documentée dans l'accueil Entre proches, **Confidentialité** et `suppression.html`.
4. **Parcours produit phare : « Voter pour le dîner → Confirmer le plat → Seuls les manquants passent dans les courses du foyer » (`social-chat.js`, `social.mjs`)** :
   - Créateur de sondage dîner inline permettant de piocher dans les recettes Ravia ou saisir des plats libres.
   - Bouton **`✓ Confirmer le plat → courses du foyer`** sur chaque sondage : compare les ingrédients essentiels avec le frigo partagé et les courses partagées du foyer, n'ajoute que les manquants cochés via `shared_ops` (`scope: "shop"`), et verrouille le sondage via `chat_confirm_poll`.
5. **Correctifs globaux** :
   - **Bilan IA & allergies (`v64BilanOverview`, `bilanAsk`)** : dès qu'une allergie est déclarée (`prefsHaveAllergies()`), le bilan local reste complet mais l'avis IA libre est désactivé (bouton masqué + blocage de défense en profondeur).
   - **Journal « Répéter ce repas » idempotent (`v655RepeatMeal`, `renderMeals`)** : détecte les plats déjà présents pour demain (`v661MealAlreadyInTarget`), affiche **`✓ Déjà prévu`** et empêche toute double copie.
   - **Mode sobre (`superapp-init.js`, `social-chat.js`)** : la pilule Flamme-Feuille (`#v66StreakPill`) et les mini-flammes des stories sont également masquées lorsque le Mode sobre est actif.

---

# Ravia Super-App v66.0 — Entre proches Messenger + @Ravia IA, Onglet Avancement animé, Chef de groupe & Flamme-Feuille DA

## Nouveautés majeures v66.0
- **Entre proches refondu façon messagerie moderne (WhatsApp / Instagram / Snapchat)** :
  - **Liste de conversations** (`#pgSocial`) avec avatars colorés, nombre de participants et aperçu du dernier message.
  - **Onglet 1 = Chat direct** (`#pgSocialGroup`) avec rangée horizontale des participants (style Stories, couronne 👑 sur le chef, pastille journée validée, flamme série + pastille ✨ Ravia IA), vraies bulles alignées gauche/droite, séparateurs de jours, réponses citées (`↩`), réactions rapides avec jaillissement d'emojis et sondages animés.
  - **Ravia IA intégrée au chat de groupe (`@Ravia` ou « Ravia, ... »)** : interpellez Ravia directement dans la conversation pour demander un avis sur un plat, une idée repas pour le groupe ou une question sur Ravia. Indicateur animé « Ravia IA réfléchit… », réponse publiée dans le fil (`action: "chat_ai_reply"`), **100 % Cloison de Verre** (zéro calorie, zéro poids, zéro journal privé transmis).
- **Nouvel onglet « 🌱 Avancement » illustré & animé** :
  - Vue d'équipe avec **Banquet Coopératif**, défi hebdomadaire et cartes individuelles animées pour chaque participant : **Flamme-Feuille Ravia**, **4 anneaux de progression SVG** (Repas, **Anti-gaspillage** produits sauvés avant date, Eau, Végétaux), barre de pacte personnel animée et encouragements 1-tap avec particules emoji.
- **Rôles & modération de groupe (Chef du groupe & Exclusion)** :
  - Panneau **👥 Membres & gestion** avec couronne 👑 **Chef du groupe** (créateur ou membre le plus ancien). Le chef peut **nommer un autre chef** (`transfer_leader`) ou **exclure un membre** (`kick_member`) avec confirmation ; succession automatique si le chef quitte le groupe.
- **DA globale, Flamme-Feuille Ravia & Motion Design** :
  - Nouvelle **Flamme-Feuille Ravia** animée (5 paliers : Graine → Étincelle Verte → Flamme Vivante → Flamme Solaire → Flamme Légendaire) visible dans la barre supérieure du Journal, avec feuille dédiée des **7 derniers jours** (`#sheetV66Streak`) et célébration quotidienne non intrusive (intégralement apaisée en Mode sobre ou `prefers-reduced-motion`).
- **Correctifs d'audit intégrés** :
  - Persistance réelle des recettes importées par URL au rechargement (`v66SanitizeImportedRecipe`).
  - Durcissement SSRF sur redirections manuelles dans `netlify/functions/recipe-import.mjs`.
  - Ré-acquisition automatique du Wake Lock sur `visibilitychange` en Mode Mains Sales (`cook-mode.js`).
  - Plafonnement préventif `S.prices` (800) et `S.receiptImports` (500) contre la saturation `localStorage`.
  - Garde-fou anti-ménager sur `pantry_upsert` et libellé fidèle sur `pantry_set_state` dans `ai-agent.js`.

---

# Ravia Super-App v65.12 — Finitions Retour navigateur & Confidentialité à jour

## Correctifs v65.12 (suite au retest 8 parcours de l'onglet Plus v65.11)
- **Retour navigateur sur les confirmations (`#v6511ResetDialog` & `#v6511SocialImportDialog`)** : `targetDepth()`, `syncHistory()` et le gestionnaire `popstate` prennent désormais en compte ces deux fenêtres modales. Un appui sur Retour navigateur ferme uniquement la fenêtre de confirmation sans quitter la page courante (et un second Retour remonte normalement vers Plus).
- **Confidentialité & page de suppression alignées (`#pgPrivacy`, `public/suppression.html`)** : textes mis à jour pour refléter exactement le parcours actuel (**Plus → Sauvegarde et données → Exporter mon suivi**, profil Entre proches décoché par défaut avec accord séparé après réussite de l'import, et confirmation dédiée **Annuler / Tout effacer** au lieu du double appui en trois secondes).

---

# Ravia Super-App v65.11 — Sauvegarde atomique & Onglet Plus clarifié

## Correctifs v65.11 (suite à l'audit 8 profils de l'onglet Plus v65.10)
- **Import atomique & accord séparé Entre proches (bug critique corrigé)** : `migrate(o)` ne touche plus jamais à `ravia_social_token`. En cas d'échec d'écriture (stockage plein) ou d'annulation, ni le suivi ni le profil Entre proches ne sont modifiés. Après réussite confirmée de l'import du suivi, si le fichier contient un profil Entre proches différent, une boîte de dialogue dédiée (`#v6511SocialImportDialog`) demande un accord séparé (**Ne pas activer** / **Activer le profil**) — même s'il n'y avait aucun profil sur l'appareil.
- **Export explicite et prudent (`#sheetV6511Export`)** : propose par défaut **« Exporter mon suivi »** (sans profil Entre proches ni clé API) et une option décochée par défaut **« Inclure mon profil Entre proches »** accompagnée du rappel **« Garde ce fichier privé »**.
- **Onglet Plus réorganisé sans doublon « Réglages » (`#pgMore`)** :
  1. **Mes réglages** en tête : **Mes préférences** · **Affichage** (accès direct à Thème, Mode sans chiffres, Mode sobre) · **Rappels**.
  2. **Sauvegarde et données** en accès direct (Exporter, Importer, Restaurer, Tout effacer) avec Plats cuisinés, Suivi du poids (masqué en mode sans chiffres), Mon objectif, Entre proches et IA.
  3. **Aide et confidentialité** regroupés : Visite guidée, Signaler un problème, Confidentialité.
  4. **Boc'o** (`#v65RpgSlot`) placé tout en bas, **après** Aide et confidentialité.
- **Garde mode sans chiffres dans « Objectifs et nutrition » (`#v58NutritionSettings`)** : les calories, macros et le poids restent masqués sous un écran de protection tant que l'utilisateur ne clique pas explicitement sur « Afficher les champs chiffrés pour cette visite » (réinitialisé automatiquement à la fermeture ou au départ de la page).
- **Vraie confirmation « Tout effacer » (`#v6511ResetDialog`)** : remplace le double appui 3 secondes par une boîte de dialogue claire **Annuler** (focus par défaut) / **Tout effacer**.

---

# Ravia Super-App v65.10 — Fiabilisation complète du Bouton + (Validation IA, Allergènes unifiés, Mode sans chiffres & Menu allégé)

## Correctifs v65.10 (suite à l'audit 8 parcours du Bouton + v65.9)
- **Validation stricte des quantités et valeurs IA (`showAIResult`, texte & photo)** : effacer le poids n'invente plus `100 g` en silence (l'entrée reste `qtyUnspecified: true`, unité `portion`, sans créer de fiche fictive à 100 g). Toute valeur négative (ex. `-25 kcal`, macro ou poids `<= 0`) est explicitement refusée avec message d'erreur et focus sur le champ en cause ; laisser un champ nutritionnel vide le marque inconnu (`unknown: true` si énergie vide) au lieu d'enregistrer `0 kcal`.
- **Règle allergènes unifiée sur tous les chemins (`v6510NameAllergens`, `v6510ConfirmAllergens`, `productAllergyMatches`)** : la même modale de confirmation (`v53OpenProductCheck`, avec mention explicite « L’absence d’alerte ne garantit rien : vérifie toujours l’étiquette ») protège désormais **tous** les ajouts : Scanner, Recherche/Fiche produit, Ajout rapide (y compris les aliments non trouvés en base locale), **Récents d'ajout rapide** (« yaourt nature »), **Habituels**, **IA texte & photo** (« Sauce cacahuète »), Saisie manuelle et Plats cuisinés.
- **Mode sans chiffres respecté dans la vérification IA (`numbersQuiet()`)** : l'écran de vérification IA (texte et photo) masque tous les champs et totaux calories/macros, en ne gardant que le nom, la quantité facultative et la destination repas.
- **Menu `+` hiérarchisé & destination 1 ligne (`#sheetActions`, `mealPickHTML`)** :
  - Destination compacte sur une seule ligne (**`Aujourd’hui · Déjeuner ▾`**) dépliable au toucher pour changer de repas.
  - Hiérarchie claire : **Ajout rapide** et **Chercher un aliment** en tête, **Scanner un produit** juste dessous, puis **IA texte · Photo IA · Plat cuisiné** en accès secondaire 3 colonnes.
- **Reconnaissance « 2 œufs » & persistance du brouillon** : `v62QuickParse` et `V62_QUICK_ALIASES` reconnaissent désormais « 2 œufs » (`Œuf entier`, 2 pièces = 110 g, 154 kcal), « 150 g de riz cuit, 2 œufs, une pomme » passe intégralement avec ses valeurs locales. Le brouillon saisi dans l'ajout rapide survit à Retour/fermeture (`sessionStorage`) et ne s'efface qu'à la validation ou via le bouton `✕`.

---

# Ravia Super-App v65.9 — Cohérence d'affichage « Avec ce que j’ai » sur date passée

## Correctif v65.9 (suite au retest 6 profils Garde-manger v65.8)
- **Plus de contradiction « Tout est là » + « Date à vérifier »** : dans `pantryRecipeCard()`, lorsqu'une recette a tous ses ingrédients présents mais qu'au moins un produit a une date passée (`v.review?.length > 0`), Ravia remplace les deux mentions par un seul bandeau ambre clair : **`Ingrédients présents · vérifie la date du brocoli`** (avec accord grammatical français `du / de la / de l’ / des` via `v659ReviewDatePhrase()` et liste concise si plusieurs dates sont à vérifier).
- **Tri raffiné** : dans « Avec ce que j’ai », les recettes prêtes avec dates valides passent avant celles qui demandent une vérification de date, qui restent elles-mêmes avant les recettes à ingrédients manquants.

---

# Ravia Super-App v65.8 — Fiabilisation du Garde-manger (Dates, Zones, Lots, Destination courses & Recettes prêtes)

## Correctifs v65.8 (suite à l'audit 6 profils Garde-manger v65.7)
- **Protection stricte des dates saisies & restauration sur « Entamé » (Leïla)** : `setPantryItemState()` n'écrase plus jamais une date saisie manuellement (`expirySuggested === false`) par un repère automatique J+3 ou J+90. Avant passage en « Entamé » ou « Congelé », la date, le statut et la zone d'origine (`baseExpiry`, `baseExpirySuggested`, `baseZone`) sont sauvegardés (et persistés au rechargement dans `o.pantry`) puis restaurés à l'identique lors de l'annulation. Une note discrète signale « Entamé · à consommer rapidement (date étiquette conservée) » lorsque la date saisie est préservée.
- **Zones fiables & surgelés bien classés (Jo)** : correction du bug de closure sur le bouton de zone dans `renderStockEnhancements()` (`Frigo → Congél. → Placard → Frigo` se met désormais à jour à chaque appui avec le bon libellé). `detectPantryZone()` et `shopAisleOf()` reconnaissent désormais les pluriels et féminins (`épinards surgelés`, `surgelées`, `congelés` → **Congél.** ; légumes frais au pluriel → **Frigo**).
- **Parseur de lots en stock (Nora)** : `parseStockItem()` reconnaît désormais les lots avec `x`, `×`, `*` ou contenants (`2 × 400 g de tomates en conserve`, `2 x 400 g ...`, `3 boîtes de 400 g ...`) en extrayant proprement le nom (`tomates en conserve`) et la quantité (`2 × 400 g`), tout en préservant `1,5 kg de riz` et `0,5 L de lait`.
- **Liste de destination affichée & respectée (Éric)** : « Il en reste peu → Ajouter aux courses » (`renderStockCourseOffer`) cible désormais la liste active (`Mon foyer` si sélectionné, et non plus `Moi` en dur), affiche clairement la destination (« Ajouter « Riz » dans « Mon foyer » ? » + sélecteur de liste si plusieurs listes existent) et le bouton « Ajouter à Mon foyer ». Les puces de réassort conseillé indiquent également la liste cible.
- **Idées directement faisables dans « Avec ce que j'ai » (Mina)** : ajout de 8 recettes simples à 3 ingrédients courants (dont **Riz sauté aux œufs et au brocoli**, plus variantes vegan/poulet/pâtes/épinards/carottes avec allergènes et macros vérifiés dans `COOK_RECIPE_PREFS`) et tri strict plaçant toujours les recettes prêtes (`Tout est là`, 0 ingrédient manquant) avant les recettes à 1 ou 2 ingrédients manquants, tout en conservant le signalement de date passée.

---

# Ravia Super-App v65.7 — Quantités restantes, tickets sans quantité & annulation stock par delta

## Correctifs v65.7 (suite aux tests navigateur Courses v65.6)
- **Annulation du rangement stock par delta hors-ordre (`v656UndoPantryStore`)** : l'annulation soustrait désormais la quantité ajoutée (`addedAmount`) au stock actuel au lieu de restaurer `prevQty`. Sur **200 g + 500 g + 300 g** (= 1 kg), annuler l'ajout de 500 g ramène exactement le stock à **500 g** (conservant les 300 g plus récents), puis annuler 300 g ramène à **200 g**. Même logique sur un lot créé à partir de 0 g puis cumulé (0 + 500 g + 300 g → annuler 500 g garde le lot à 300 g).
- **Quantité restante utilisée par la liste et le comparateur (`v657ShopRemainingQuantity`)** : après un achat partiel (ex. 500 g achetés sur 1 kg prévu), la puce de quantité, `shopPriceLine()` (comparateur & budget panier), les macros courses (`shop48`), le contexte Coach et le rangement ultérieur (`v52StoreChecked`) utilisent la quantité restante (**500 g**) au lieu du total initial (1 kg). La progression partielle (`boughtProgress`) et les reçus de rangement (`pantryStored`) sont préservés au rechargement (`v657CleanShopItem`).
- **Quantité non lue sur un ticket (`checkTicketShopping` / `renderTicketReview`)** : un ticket mentionnant « Riz » sans quantité mesurable ne coche plus la ligne « Riz 1 kg » ; elle reste ouverte par défaut sauf si l'utilisateur saisit une contenance ou sélectionne explicitement « Cocher entièrement ».

---

# Ravia Super-App v65.6 — Fiabilisation complète de Courses (Quantités, Tickets, Stock, Budget & Comparateur)

## Correctifs v65.6 (suite à l'audit approfondi 8 profils de Courses v65.5)
- **Rapprochement tickets sans doublon (Farid)** : conservation systématique du TTC (`grandTotal`), de l'alimentaire (`total`) et du hors-alimentaire (`nonFoodTotal`) dans tous les parcours (photo IA, saisie manuelle avec champ hors-alimentaire, Coach `receipt_log`). Détection des doublons par enseigne + date + TTC/alimentaire/signature d'articles, y compris pour deux tickets partiels sans total ou la complétion d'un ticket en attente. Choix explicite « Compléter / remplacer l'existant » vs « Ajouter un autre achat » ; rapprochement sans doublon d'un ticket 32 € TTC manuel complété ensuite via le Coach avec 8 € hors-alimentaire (un seul ticket conservé à 24 € alim. / 32 € TTC).
- **Rapprochement quantitatif ticket ↔ liste (Bastien)** : 500 g achetés sur 1 kg prévu ne cochent plus la ligne entièrement ; la ligne affiche **`500 g achetés / 1 kg prévu · 500 g à acheter`** et le garde-manger augmente une seule fois de 500 g. Les correspondances proches ou unités incompatibles proposent un choix explicite avant validation.
- **Rangement garde-manger fiable & réversible (Jo)** : cumul automatique des unités compatibles (`200 g + 500 g = 700 g`), demande explicite (« Créer un 2e lot » / « Garder ») si le format d'achat est incertain, blocage strict des articles ménagers (la lessive reste cochée dans Courses sans jamais entrer au garde-manger alimentaire), badge **`✓ Rangé`** + bouton **`Annuler`** (et retrait automatique du stock au décochage).
- **Équivalents à l'ajout en liste (Nora)** : ajouter `pommes de terre 1500 g` quand `1,5 kg` est déjà présent affiche un bandeau de choix : **Garder (1,5 kg)** / **Ajouter +1,5 kg (→ 3 kg)** / **Nouvelle ligne**.
- **Périmètre budget clair & réaffectation (Éric)** : enveloppe commune par défaut **`Budget commun (Moi + Mon foyer)`** (ex. 85 € − 39,20 € − 20 € = **25,80 €**), basculable par liste en 1 tap ; les listes externes (`Mamie`) sont strictement exclues du budget foyer. Sélecteur de liste sur chaque ticket pour corriger son affectation après coup.
- **Alertes allergènes sur ticket (Salomé)** : sur la vérification de ticket, les produits contenant un allergène renseigné sont signalés (`⚠️ Allergène détecté — vérifie l'étiquette`) et décochés par prudence pour le rangement personnel sans bloquer le total du ticket.
- **Comparateur honnête (Lucie)** : distinction explicite entre `Montant estimé du panier` et `Articles avec prix relevés` (`PRICE_OBSERVED = ticket / brand / national`). Aucun trophée 🏆 ni gagnant sans couverture suffisante par prix relevés, même si les repères bleus ou estimations IA divergent.
- **Priorité à la liste à 360 px, point Ticket unique & récapitulatif Planning (Mina)** : champ d'ajout + barre compacte **`🧾 Ticket · ⚖️ Comparer · 📅 Planifier`** + articles non cochés immédiatement visibles en haut d'écran, articles cochés repliables (`Cochés (N)`), budget placé sous la liste, point d'entrée Ticket unique annonçant la liste cible (`Ce ticket ira dans « Mon foyer »`), et bandeau de destination dans le Planning (`Pour 3 · Mon foyer · X ingrédients à ajouter · Y repas à prévoir`) avec deux confirmations distinctes.

---

# Ravia Super-App v65.5 — Refonte UX du Journal & alignement Journal/Bilan

## Correctifs v65.5 (suite aux tests 6 profils mobile 360×740 & 412×915)
- **Alignement Journal ↔ Bilan sur les totaux partiels (Inès)** : `bilanRow()` conserve désormais les kcal connues même si un aliment est sans valeurs (`values.kcal = totals.known ? totals.kcal : null`, `missing.kcal = totals.unknown`). Le Journal et le Bilan affichent tous les deux **`Au moins X kcal · total partiel`** (et `Non renseigné` uniquement si aucun aliment du jour n'a de valeur), sans fausser la comparaison multi-jours (`completeEnergy` continue d'exiger `!r.missing.kcal`).
- **Priorité visuelle dès le haut de l'écran à 360 px (Emma)** : barre compacte 2 boutons juste sous le résumé (**`✏️ Noter vite`** ouvrant directement la saisie rapide avec focus + **`+ Prochain repas`** dynamique). La carte **`Ce soir`** (`#tonightCard`) est déplacée **après les repas et l'eau** et **repliée par défaut** (`<details id="v655TonightFold">`), libérant > 200 px au-dessus du Petit-déjeuner sans ajouter de carte supplémentaire.
- **« Répéter ce repas » par créneau (Yanis)** : bouton compact `↻ Répéter ce repas` intégré dans le pied de chaque carte repas (`v655RepeatMeal`). Répète le dernier repas similaire si le créneau est vide, ou répète le repas actuel pour le lendemain (marqué prévu) sans copier toute la journée, avec annulation 1-tap dans le toast.
- **Journée future cohérente (Marc)** : `v57SuggestedMeal()` propose désormais le premier repas chronologique vide (`Petit-déjeuner` → `Déjeuner` → `Dîner` → `Collations`) sur une journée future (plus de `Collations` par défaut sur demain vide). Le bouton eau (`#waterPlus`, `#v51QuietWater` et l'outil `water_log`) est désactivé sur les dates futures avec la mention « Disponible le jour même ».
- **Écran sobre & quêtes/XP hors du parcours principal (Hugo)** : la carte Boc'o RPG (quêtes & XP) est retirée du Journal principal et déplacée dans l'onglet **Plus**. Un interrupteur natif **« Mode sobre (sans Boc’o ni quêtes) »** est disponible directement dans **Réglages → Affichage**.

---

# Ravia Super-App v65.4 — Protection anti-TOCTOU des aperçus repas

## Correctif v65.4 (suite au retest local v65.3)
- **Détection de changement entre aperçu et confirmation (`mealSlotSignature` / `staleRefreshed`)** : chaque aperçu 1-tap local (`meal_delete`, `meal_move`, `meal_swap`) capture désormais une empreinte déterministe (`slotSignature` et `args._previewSlotSig`) du créneau repas au moment où l'aperçu est généré.
- Si le repas a changé avant le clic sur **Confirmer** (ex. ajout d'une soupe au dîner après un aperçu « Curry »), `RaviaActionBus.executeBatch(..., { confirmedLocal: true })` **n'effectue aucune suppression ni déplacement** (`mutated: false`, `staleRefreshed: true`) et renvoie un **nouvel aperçu actualisé** (`Supprimer tout le repas (ce soir) : Curry, Soupe`) à re-confirmer explicitement (ou annule proprement si le repas est devenu vide).

---

# Ravia Super-App v65.3 — Confirmation 1-tap avant déplacement/suppression/remplacement de repas

## Correctifs v65.3 (suite aux retests locaux v65.2)
- **Confirmation 1-tap locale obligatoire (`confirmLocal: true`)** : `meal_move`, `meal_delete` et `meal_swap` ne modifient plus jamais le journal immédiatement (que l'appel vienne du routeur local ou d'un `tool_call` IA). Le bus pré-valide l'existence réelle du plat (zéro substitution), puis génère un aperçu clair dans `pendingConfirm` (ex. `Curry : ce soir → demain midi`, `Supprimer « Pain » (ce matin)`, `Remplacer « Poulet » par « Lentilles » (demain midi)`) avec boutons **Annuler** et **Confirmer**. Au clic sur **Confirmer**, l'action re-vérifie l'état/préférences avant écriture et conserve le bouton `↩ Annuler` (`RaviaUndoStack`).
- **Détection élargie des déclencheurs conditionnels (`isConditionalOrHypothetical`)** : couvre désormais aussi `quand`, `lorsque`, `dès que`, `aussitôt que`, `une fois que`, `à chaque fois que` au présent comme au futur (ex. « Quand je rentre tard, décale le curry de ce soir à demain midi »).

---

# Ravia Super-App v65.2 — Allergies multiples & Garde-fou conditionnel

## Correctifs v65.2 (suite aux retests locaux v65.1)
- **Allergies multiples & listes de goûts (`parseFoodPreferenceList`)** : « Je suis allergique aux arachides et aux noix » (ainsi que les listes à virgules/« et »/« ainsi que ») enregistre désormais **tous** les allergènes cités (`peanuts` + `tree-nuts`, ou `allergyOther` pour les allergènes hors annexe II UE), avec séparation défensive également côté `prefs_update` si le modèle renvoie plusieurs allergènes dans une même chaîne. Les faux positifs « noix de coco / noix de muscade » ne déclenchent plus `tree-nuts`. Les phrases mixtes négation+affirmation ne sont plus tronquées silencieusement.
- **Garde-fou conditionnel / hypothétique (`isConditionalOrHypothetical`)** : « Si je rentre tard, décale le curry à demain midi » (ainsi que « au cas où », « sauf si », « peut-être », « dès que… ») ne déclenche **plus aucune écriture immédiate** ni dans `RaviaLocalRouter`, ni dans `coachLocalIntent`, ni même en exécution `sendChat()` si le modèle IA tentait d'appeler un outil d'écriture niveau 1/2 (règle P0 #11 ajoutée au prompt + verrou runtime).

---

# Ravia Super-App v65.1 — Correctifs P0/P1 & Coach 29 outils

## Nouveautés v65.1 (par rapport à v65.0)
- **Routeur local durci (`RaviaLocalRouter`)** : aucune écriture sur question (`?`, « Peux-tu afficher… », « Qu'est-ce que je peux cuisiner en 15 min ? », « Est-ce que je peux avoir plus de lait ? »), gestion des négations (« Ne supprime pas mon goûter », « Je ne suis pas allergique aux pommes »), protection des virgules décimales (`1,5 kg de pommes de terre` = 1 ligne), séparation allergies officielles `PREF_ALLERGENS` vs goûts, renvoi vers l'IA des commandes multi-intentions ou multi-listes.
- **Exécution sécurisée (`RaviaActionBus`)** : zéro mutation de substitution (`meal_move`, `meal_swap`, `meal_delete`), support `moveAll`, vrai recalcul avec conversion d'unités (`100 g` → `0,15 kg`), vrai `onlyPantry` et `maxMissing=1` dans `recipe_suggest`, tickets branchés sur `S.receiptImports` + anti-doublon `v55TicketMatches`, `meal_mark_eaten` sans effacement de lot en stock, garde-fou calorique `< 1200 kcal`, normalisation `waterGoal` sans effet de bord sur `goalsConfigured` ni `S.water`.
- **Undo chirurgical hors-ordre & Idempotence** : `RaviaUndoStack` stocke des opérations inverses ciblées (`inverseOps`) au lieu d'un snapshot global ; annuler un ancien reçu ne détruit plus les ajouts suivants. Cache d'idempotence 15 s contre les doublons après timeout.
- **7 nouveaux outils typés (29 outils, `MAX_TOOLS = 40` dans `ai.mjs`)** : `water_log`, `weight_log`, `meal_copy`, `dish_save_leftover`, `cook_timer` (bandeau minuteurs global indépendant), `memory_delete`, `ui_open`.
- **Entre proches sécurisé** : pare-feu vie privée sur tous les champs (`text`, `title`, `name`, `label`, `store`, `options`), sélection explicite du groupe, verrou anti-double-clic, attente réelle de la réponse serveur avant confirmation, suppression réelle par `id` dans la liste partagée, validation stricte des participants dans `group_split_expense`.
- **Contexte Coach & déduplication** : `coachContext()` lit la liste active `v62ShopRows()`, le budget/dépensé/reste réels, l'eau bue, la mémoire sémantique et les groupes ; `sendChat()` déduplique `[[ACTIONS]]` et `tool_calls` natifs et applique `coachSafeLanguage` en mode sans chiffres.

---

# Ravia v50.1 — à lire avant de modifier ou de mettre en ligne

## Ce qu'il y a dans le dossier

| Dossier ou fichier | Rôle | Qui le modifie |
|---|---|---|
| `public/` | L'appli : `index.html`, `sw.js`, `manifest.json`, icônes, `html5-qrcode.min.js` | ChatGPT, Gemini ou Claude |
| `netlify/functions/ai.mjs` | `/api/ai` : l'IA sans clé pour les utilisateurs, avec une limite par jour | Claude seulement |
| `netlify/functions/report.mjs` | `/api/report` : « Signaler » et avis (archive dans Blobs) | Claude seulement |
| `netlify/functions/stores.mjs` | `/api/stores` : magasins autour de toi (OpenStreetMap), avec cache | Claude seulement |
| `netlify/functions/ai-cleanup.mjs` | Efface chaque nuit les compteurs de plus de 2 jours | Claude seulement |
| `netlify/lib/ravia.mjs` | Code partagé par les fonctions | Claude seulement |
| `netlify.toml`, `package.json`, `package-lock.json` | Configuration Netlify | Ne pas supprimer |

Pour ChatGPT et Gemini : joins toujours `public/index.html` et `public/sw.js`, comme avant.
Quand ils te rendent les fichiers, remets-les dans `public/` à la place des anciens.

## Réglage à faire une seule fois sur Netlify

Netlify → ton projet → **Project configuration → Environment variables → Add a variable** :

- **Key** : `GEMINI_API_KEY` (fournisseur principal : API Gemini payante, payée par tes crédits Google)
- **Value** : ta clé créée dans AI Studio, sur un projet en « Payant »
- Facultatif, en secours : `OPENROUTER_API_KEY` (clé OpenRouter) et `GEMINI_MODEL` (par défaut : le Flash-Lite le plus récent, choisi automatiquement)
- Coche **Contains secret values**, et choisis la portée **Functions** (ou « All scopes »).

Ne colle jamais cette clé dans le code ni dans une conversation.

Réglages facultatifs (mêmes écrans), si tu veux changer les limites :

| Variable | Par défaut | Sens |
|---|---|---|
| `RAVIA_DAILY_LIMIT` | 40 | réponses de l'IA par téléphone et par jour (coach, photos, estimations) |
| `RAVIA_PRICE_LIMIT` | 40 | estimations de prix par l'IA, par téléphone et par jour (compteur à part) |
| `RAVIA_IP_LIMIT` | 400 | appels par connexion internet et par jour (contre les abus) |
| `RAVIA_REPORT_LIMIT` | 15 | signalements par téléphone et par jour |
| `RAVIA_STORES_LIMIT` | 20 | recherches de magasins par téléphone et par jour |

Attention : sans achat de crédit, OpenRouter limite les modèles gratuits à 50 demandes par jour
pour toute l'appli (essais ratés compris), et à 1000 par jour après un achat unique d'au moins 10 $.

Secours facultatifs si OpenRouter est saturé : `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `NVIDIA_API_KEY`
(et `GROQ_MODEL`, `CEREBRAS_MODEL`, `NVIDIA_MODEL` pour choisir le modèle). Si tu en actives un,
il faut l'ajouter dans la page Confidentialité de l'appli.

Après chaque changement de variable, il faut redéployer.

## Mettre en ligne

Glisse le dossier **ravia-v50.1 entier** (pas seulement `public/`) dans Netlify → **Deploys**.
Ensuite, vérifie dans **Logs & metrics → Functions** que `ai`, `report`, `stores` et `ai-cleanup` apparaissent.
S'ils n'y sont pas, le glisser-déposer n'a pas installé les fonctions : demande à Claude de déployer.

## Recevoir les signalements et avis par e-mail (une seule fois)

1. Netlify → ton projet → **Forms** → **Enable form detection**.
2. Redéploie le dossier (Netlify repère alors le formulaire « signalement »).
3. Forms → **Form notifications** → **Add notification** → **Email notification** :
   événement « New form submission », formulaire `signalement`, ton adresse e-mail.

Chaque signalement arrive aussi dans Forms → signalement, et une copie est gardée dans
**Data & Storage → Blobs** → `ravia-reports`.

## Règles pour toute IA qui modifie l'appli

- L'IA de l'appli passe par `callOR` → `/api/ai`. L'utilisateur n'a pas besoin de clé.
  Ne remets pas d'appel obligatoire à OpenRouter avec la clé de l'utilisateur.
- Ne touche pas à `raviaId()`, à `openReport()` / `sendReport()`, au bouton « Signaler » du coach,
  au formulaire caché `<form name="signalement" data-netlify="true">` ni à `requestNearbyRadius()`.
- Les prix des courses : `PRICE_REFS` (prix repères) et `STORE_PRICE_LEVELS` (niveau de prix des enseignes)
  se modifient seulement avec une source.
- Dans `sw.js`, garde la ligne qui laisse passer `/api/` sans cache.
- Ne mets jamais de clé API dans le code.

## Rappels hors de l'appli (v50.1)

- Fonctions ajoutées : `netlify/functions/push.mjs` (/api/push) et `netlify/functions/push-send.mjs` (planifiée toutes les 10 minutes).
- Aucune variable à créer : les clés de notification (VAPID) sont générées au premier usage et rangées dans le stockage Blobs « ravia-push ».
  Option : fournir sa propre clé privée au format JWK dans `RAVIA_VAPID_PRIVATE`.
- Le serveur ne reçoit que l'adresse d'abonnement du téléphone et les heures des prochains rappels. Les textes sont préparés sur le téléphone.
- Les rappels ne fonctionnent qu'en HTTPS (site en ligne ou app Play Store), pas en local.
