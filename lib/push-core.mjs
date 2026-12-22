// Server-side prayer-time push logic. Pure functions + injected dependencies so it can be tested
// without a platform. Used by api/subscribe.js (save/remove) and api/send-adhan.js (scheduled).
import { createHash } from "node:crypto";
import { Coordinates, CalculationMethod, PrayerTimes, Madhab } from "adhan";

export const PRAYERS = [
  { key: "fajr", ar: "الفجر" },
  { key: "dhuhr", ar: "الظهر" },
  { key: "asr", ar: "العصر" },
  { key: "maghrib", ar: "المغرب" },
  { key: "isha", ar: "العشاء" },
];
const METHODS = new Set([
  "Egyptian", "UmmAlQura", "MuslimWorldLeague", "Karachi", "NorthAmerica",
  "Kuwait", "Qatar", "Dubai", "Singapore",
]);
// The scheduler runs every minute. A prayer counts as "due" for two minutes after its time,
// so a slightly late run still sends it. lastSent prevents sending the same prayer twice.
export const WINDOW_MS = 2 * 60 * 1000;
// Drop the push if the phone cannot receive it within 5 minutes (a late adhan is useless).
export const TTL_SECONDS = 300;

// Calendar date (y, m, d and a "YYYY-MM-DD" key) of an instant in a given IANA time zone.
export function localYMD(now, tz) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const g = (t) => parts.find((p) => p.type === t).value;
  return { y: +g("year"), m: +g("month"), d: +g("day"), key: g("year") + "-" + g("month") + "-" + g("day") };
}

export function prayersFor(rec, now) {
  const { y, m, d } = localYMD(now, rec.tz);
  // noon UTC of the local calendar day: adhan works on the calendar date, and noon is safe in every zone
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const params = CalculationMethod[rec.method]();
  params.madhab = rec.madhab === "hanafi" ? Madhab.Hanafi : Madhab.Shafi;
  const pt = new PrayerTimes(new Coordinates(rec.lat, rec.lng), date, params);
  return PRAYERS.map((p) => ({ ...p, time: pt[p.key] }));
}

export function duePrayers(rec, now) {
  const dayKey = localYMD(now, rec.tz).key;
  const sent = rec.lastSent && rec.lastSent.day === dayKey ? rec.lastSent.keys : [];
  return prayersFor(rec, now).filter((p) => {
    const diff = now - p.time;
    return diff >= 0 && diff < WINDOW_MS && !sent.includes(p.key);
  });
}

// Validates the body sent by the browser. Throws with a readable message when something is wrong.
export function parseSubscribe(body) {
  const s = body && body.subscription;
  if (!s || typeof s.endpoint !== "string" || !s.endpoint.startsWith("https://")) throw new Error("invalid subscription");
  if (!s.keys || typeof s.keys.p256dh !== "string" || typeof s.keys.auth !== "string") throw new Error("invalid subscription keys");
  const lat = Number(body.location && body.location.lat);
  const lng = Number(body.location && body.location.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error("invalid location");
  const method = METHODS.has(body.method) ? body.method : "Egyptian";
  const madhab = body.madhab === "hanafi" ? "hanafi" : "standard";
  let tz = typeof body.tz === "string" && body.tz.length < 64 ? body.tz : "UTC";
  try { new Intl.DateTimeFormat("en-CA", { timeZone: tz }); } catch (e) { tz = "UTC"; }
  return {
    subscription: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } },
    lat, lng, method, madhab, tz,
  };
}

// Blob key for a subscription: hash of its endpoint, so the same phone always maps to the same record.
export function subscriptionKey(endpoint) {
  return createHash("sha256").update(endpoint).digest("hex");
}

// store: { list(): Promise<string[]>, get(key), set(key, value), del(key) }
// sender: async (subscription, payloadString, options) - throws with statusCode on push-service errors
export async function runDuePushes({ store, sender, now = new Date() }) {
  const stats = { checked: 0, sent: 0, removed: 0, failed: 0 };
  for (const key of await store.list()) {
    const rec = await store.get(key);
    if (!rec) continue;
    stats.checked++;
    let due;
    try { due = duePrayers(rec, now); } catch (e) { stats.failed++; continue; }
    if (!due.length) continue;

    const dayKey = localYMD(now, rec.tz).key;
    const sentKeys = rec.lastSent && rec.lastSent.day === dayKey ? [...rec.lastSent.keys] : [];
    let removed = false;
    for (const p of due) {
      const payload = JSON.stringify({
        title: "تلاوة",
        body: "حان الآن وقت صلاة " + p.ar,
        tag: "adhan-" + p.key,
        prayer: p.key,
      });
      try {
        await sender(rec.subscription, payload, { TTL: TTL_SECONDS, urgency: "high" });
        sentKeys.push(p.key);
        stats.sent++;
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          // the phone unsubscribed or reinstalled: forget this subscription
          await store.del(key);
          stats.removed++;
          removed = true;
          break;
        }
        stats.failed++; // transient error: not marked as sent, so the next run retries it inside the window
      }
    }
    if (!removed) await store.set(key, { ...rec, lastSent: { day: dayKey, keys: sentKeys } });
  }
  return stats;
}

export function makeSender(webpush, { publicKey, privateKey, subject }) {
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return (sub, payload, options) => webpush.sendNotification(sub, payload, options);
}
