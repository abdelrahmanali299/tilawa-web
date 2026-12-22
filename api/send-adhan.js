// Called once a minute by a cron service (see DEPLOY_VERCEL_AR.md). Sends each phone its prayer notification
// when its prayer time has just started, in that phone's own time zone.
// Protected by CRON_SECRET: the caller must send "Authorization: Bearer <CRON_SECRET>".
import webpush from "web-push";
import { runDuePushes, makeSender } from "../lib/push-core.mjs";
import { getRedis, makeRedisAdapter } from "../lib/storage.mjs";

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== "Bearer " + secret) {
    return res.status(401).json({ error: "unauthorized" });
  }
  try {
    const sender = makeSender(webpush, {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
      subject: process.env.VAPID_SUBJECT || "mailto:admin@example.com",
    });
    const stats = await runDuePushes({ store: makeRedisAdapter(getRedis()), sender, now: new Date() });
    console.log("adhan push run", JSON.stringify(stats));
    return res.status(200).json(stats);
  } catch (e) {
    // usually a missing or wrong VAPID key or Redis variable: say so in the Vercel logs
    console.error("adhan push failed:", e.message);
    return res.status(500).json({ error: "push run failed: " + e.message });
  }
}
