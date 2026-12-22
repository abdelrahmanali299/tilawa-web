/* Web Push: subscribes this phone so the server can send a notification at each prayer time,
 * even when the app or the browser is closed. Requires config.js (VAPID public key) and the
 * Netlify functions to be deployed; without them every call simply returns false.
 */
(function () {
  "use strict";
  const cfg = window.TILAWA_CONFIG || {};
  const ENDPOINT = "/api/subscribe";

  function b64ToU8(b64) {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const base = (b64 + pad).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base);
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }

  function supported() {
    return (
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window &&
      typeof cfg.vapidPublicKey === "string" &&
      cfg.vapidPublicKey.indexOf("PASTE") === -1
    );
  }

  // Subscribe (or reuse the existing subscription) and send the phone's prayer settings to the server.
  async function enablePush(rec) {
    if (!supported()) return false;
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: b64ToU8(cfg.vapidPublicKey),
        });
      }
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subscription: sub.toJSON(),
          location: { lat: rec.lat, lng: rec.lng },
          method: rec.method,
          madhab: rec.madhab,
          tz: rec.tz,
        }),
      });
      return res.ok;
    } catch (e) {
      return false;
    }
  }

  async function disablePush() {
    if (!supported()) return true;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return true;
      await fetch(ENDPOINT, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      await sub.unsubscribe();
      return true;
    } catch (e) {
      return false;
    }
  }

  window.TilawaPush = { supported, enablePush, disablePush };
})();
