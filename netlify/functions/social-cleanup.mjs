// Nettoyage quotidien du mode en ligne : 40 jours d'habitudes/réactions, 30 jours & 150 messages max par chat.
import {
  CHAT_KEEP_DAYS, CHAT_MAX_MESSAGES, KEEP_DAYS, addDays, listKeys,
  parseDayKey, parseReactKey, socialStore, today, updateJSON,
} from "../lib/social.mjs";

export default async () => {
  const store = socialStore(), nowDay = today();
  const limit = addDays(nowDay, -KEEP_DAYS);
  const chatLimit = addDays(nowDay, -CHAT_KEEP_DAYS);
  const keys = await listKeys(store, "grp/");
  const old = keys.filter(k => { const r = parseDayKey(k) || parseReactKey(k); return r && r.day < limit; });
  const made = (await listKeys(store, "made/")).filter(k => (k.split("/")[2] || "") < limit);
  await Promise.all([...old, ...made].map(k => store.delete(k)));

  // Purge des chats de groupe (> 30 jours ou > 150 messages)
  const chatKeys = keys.filter(k => /^grp\/[0-9a-f]+\/chat$/.test(k));
  let trimmed = 0;
  for (const ck of chatKeys) {
    try {
      await updateJSON(store, ck, doc => {
        if (!Array.isArray(doc?.messages)) return undefined;
        const kept = doc.messages.filter(m => m && (m.day || "") >= chatLimit).slice(-CHAT_MAX_MESSAGES);
        if (kept.length === doc.messages.length) return undefined;
        trimmed += doc.messages.length - kept.length;
        return { messages: kept };
      });
    } catch { /* retry demain */ }
  }
  console.log(`ravia social: ${old.length + made.length} entrées anciennes + ${trimmed} messages chat purgés`);
};

export const config = { schedule: "@daily" };
