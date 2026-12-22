// POST: save/update a phone's push subscription and prayer settings.
// DELETE: remove a subscription (the user turned adhan notifications off).
import { parseSubscribe, subscriptionKey } from "../lib/push-core.mjs";
import { getRedis, makeRedisAdapter } from "../lib/storage.mjs";

export default async function handler(req, res) {
  if (req.method !== "POST" && req.method !== "DELETE") {
    res.setHeader("Allow", "POST, DELETE");
    return res.status(405).json({ error: "method not allowed" });
  }
  const store = makeRedisAdapter(getRedis());
  const body = typeof req.body === "string" ? safeJson(req.body) : req.body || {};

  if (req.method === "POST") {
    let rec;
    try {
      rec = parseSubscribe(body);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    await store.set(subscriptionKey(rec.subscription.endpoint), { ...rec, lastSent: null, updated: Date.now() });
    return res.status(200).json({ ok: true });
  }

  if (typeof body.endpoint !== "string") return res.status(400).json({ error: "endpoint required" });
  await store.del(subscriptionKey(body.endpoint));
  return res.status(200).json({ ok: true });
}

function safeJson(s) {
  try { return JSON.parse(s); } catch (e) { return {}; }
}
