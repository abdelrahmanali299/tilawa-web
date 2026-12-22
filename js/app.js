/* Tilawa web app - plain JavaScript, no build step.
 * Data: data/quran.json (Hafs text), data/azkar.json, js/adhan.min.js (prayer times),
 * audio streamed from mp3quran.net. Everything else is stored in localStorage.
 */
(function () {
  "use strict";

  // ---------- helpers ----------
  const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
  const toAr = (n) => String(n).replace(/\d/g, (d) => AR_DIGITS[d]);
  const pad3 = (n) => String(n).padStart(3, "0");
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const store = {
    get(key, def) {
      try {
        const v = localStorage.getItem("tilawa." + key);
        return v === null ? def : JSON.parse(v);
      } catch (e) {
        return def;
      }
    },
    set(key, val) {
      try {
        localStorage.setItem("tilawa." + key, JSON.stringify(val));
      } catch (e) {
        /* storage full or blocked (private mode) - the app keeps working in memory */
      }
    },
    remove(key) {
      try { localStorage.removeItem("tilawa." + key); } catch (e) { /* ignore */ }
    },
  };

  const $ = (sel) => document.querySelector(sel);
  const app = $("#app");
  const titleEl = $("#page-title");
  const backBtn = $("#btn-back");

  let toastTimer = null;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2200);
  }

  // ---------- data loading ----------
  const cache = {};
  async function loadJSON(path) {
    if (cache[path]) return cache[path];
    const res = await fetch(path);
    if (!res.ok) throw new Error("load failed: " + path);
    cache[path] = await res.json();
    return cache[path];
  }
  const quranP = () => loadJSON("data/quran.json");
  const azkarP = () => loadJSON("data/azkar.json");

  // ---------- theme ----------
  const mqDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function applyTheme() {
    const pref = store.get("theme", "system");
    const dark = pref === "dark" || (pref === "system" && mqDark && mqDark.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.getElementById("theme-color-meta").content = dark ? "#16130e" : "#0B3D33";
  }
  if (mqDark && mqDark.addEventListener) mqDark.addEventListener("change", applyTheme);
  function applyFontSize() {
    document.documentElement.style.setProperty("--quran-size", store.get("quranSize", 30) + "px");
  }

  // ---------- audio (single global player so playback survives navigation) ----------
  const audio = new Audio();
  audio.preload = "none";
  let nowPlaying = null; // {reciter, surah, list, index}
  const playerBox = document.createElement("div");
  playerBox.className = "player";
  playerBox.hidden = true;
  playerBox.innerHTML = '<div class="now"></div><audio controls preload="none"></audio>';
  document.body.insertBefore(playerBox, $("#toast"));
  const playerAudio = playerBox.querySelector("audio");
  playerAudio.src = "";
  // keep the element and the Audio object in sync
  playerAudio.addEventListener("ended", () => {
    if (store.get("autoNext", true)) playNext();
  });

  function surahUrl(reciter, n) {
    return reciter.server + pad3(n) + ".mp3";
  }

  function playSurah(reciter, n) {
    const list = reciter.surahs;
    const index = list.indexOf(n);
    nowPlaying = { reciter, surah: n, list, index };
    const surahName = quranCache ? quranCache[n - 1].name : "سورة " + toAr(n);
    playerBox.querySelector(".now").textContent = surahName + " - " + reciter.name;
    playerBox.hidden = false;
    playerAudio.src = surahUrl(reciter, n);
    playerAudio.play().catch(() => toast("تعذّر تشغيل التلاوة. تأكد من الاتصال بالإنترنت"));
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: surahName,
        artist: reciter.name,
        album: "تلاوة",
      });
      navigator.mediaSession.setActionHandler("nexttrack", playNext);
      navigator.mediaSession.setActionHandler("previoustrack", playPrev);
    }
  }
  function playNext() {
    if (!nowPlaying) return;
    const i = nowPlaying.list.indexOf(nowPlaying.surah);
    if (i >= 0 && i < nowPlaying.list.length - 1) playSurah(nowPlaying.reciter, nowPlaying.list[i + 1]);
  }
  function playPrev() {
    if (!nowPlaying) return;
    const i = nowPlaying.list.indexOf(nowPlaying.surah);
    if (i > 0) playSurah(nowPlaying.reciter, nowPlaying.list[i - 1]);
  }


  // ---------- English translation (quran-json, data/quran_en.json) ----------
  let quranEn = null;
  const showEnOn = () => store.get("showEn", false);
  const loadEn = () => loadJSON("data/quran_en.json").then((d) => (quranEn = d));

  // ---------- Tafsir (quran.com public API, fetched from the phone when online) ----------
  const TAFSIR_API = "https://api.quran.com/api/v4";
  let tafsirRes = null;
  const tafsirCache = new Map();

  async function pickTafsir() {
    if (tafsirRes) return tafsirRes;
    const saved = store.get("tafsirRes", null);
    if (saved) return (tafsirRes = saved);
    const res = await fetch(TAFSIR_API + "/resources/tafsirs");
    if (!res.ok) throw new Error("tafsir list");
    const list = (await res.json()).tafsirs || [];
    const ar = list.filter((t) => /arabic/i.test(t.language_name || ""));
    const pick = ar.find((t) => /muyassar|ميسر/i.test(t.name)) || ar.find((t) => /saadi|سعدي/i.test(t.name)) || ar[0];
    if (!pick) throw new Error("no arabic tafsir");
    tafsirRes = { id: pick.id, name: pick.name, author: pick.author_name || "" };
    store.set("tafsirRes", tafsirRes);
    return tafsirRes;
  }

  async function fetchTafsir(s, a) {
    const key = s + ":" + a;
    if (tafsirCache.has(key)) return tafsirCache.get(key);
    const t = await pickTafsir();
    const res = await fetch(TAFSIR_API + "/tafsirs/" + t.id + "/by_ayah/" + s + ":" + a);
    if (!res.ok) throw new Error("tafsir fetch");
    const json = await res.json();
    const html = (json.tafsir && json.tafsir.text) || "";
    const text = new DOMParser().parseFromString(html, "text/html").body.textContent.trim();
    const out = { name: t.name, author: t.author, text };
    tafsirCache.set(key, out);
    return out;
  }

  function openTafsir(s, a) {
    let sheet = document.getElementById("tafsir-sheet");
    if (!sheet) {
      sheet = document.createElement("div");
      sheet.id = "tafsir-sheet";
      sheet.className = "sheet";
      document.body.appendChild(sheet);
    }
    sheet.hidden = false;
    sheet.innerHTML =
      '<div class="sheet-head"><strong>تفسير الآية ' + toAr(a) + '</strong><button class="icon-btn" id="sheet-close">إغلاق</button></div>' +
      '<div class="sheet-body muted">جارٍ التحميل…</div>';
    sheet.querySelector("#sheet-close").onclick = () => (sheet.hidden = true);
    fetchTafsir(s, a)
      .then((t) => {
        sheet.querySelector(".sheet-body").innerHTML =
          '<p class="tafsir-text"></p><div class="muted">المصدر: ' + esc(t.name) + (t.author ? " - " + esc(t.author) : "") + " (quran.com)</div>";
        sheet.querySelector(".tafsir-text").textContent = t.text || "لا يوجد تفسير لهذه الآية.";
      })
      .catch(() => {
        sheet.querySelector(".sheet-body").textContent = "تعذّر تحميل التفسير. تأكد من الاتصال بالإنترنت ثم حاول مرة أخرى.";
      });
  }

  // ---------- Adhan (plays while the site/app is open; notification if allowed) ----------
  const ADHAN_SRC = "adhan/adhan.mp3";
  const adhanAudio = new Audio();
  adhanAudio.preload = "auto";
  const PRAYER_KEYS = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
  const adhanOn = () => store.get("adhanOn", false);
  const notifPerm = () => ("Notification" in window ? Notification.permission : "unsupported");

  function announce(k) {
    const name = PRAYER_AR[k];
    toast("حان وقت صلاة " + name);
    if (notifPerm() === "granted") {
      const opts = { body: "حان الآن وقت صلاة " + name, icon: "icons/icon-192.png", tag: "adhan-" + k };
      if (navigator.serviceWorker && navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready
          .then((r) => r.showNotification("تلاوة", opts))
          .catch(() => new Notification("تلاوة", opts));
      } else {
        new Notification("تلاوة", opts);
      }
    }
    playerAudio.pause();
    adhanAudio.src = ADHAN_SRC;
    adhanAudio.play().catch(() => toast("لم يتم تشغيل الأذان: تأكد من وجود ملف adhan/adhan.mp3"));
  }

  // the settings the server needs to compute this phone's prayer times
  function pushRecord() {
    const loc = store.get("location", DEFAULT_LOC);
    return {
      lat: loc.lat,
      lng: loc.lng,
      method: store.get("method", "Egyptian"),
      madhab: store.get("madhab", "standard"),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    };
  }
  function pushSync() {
    if (!adhanOn() || !window.TilawaPush || !TilawaPush.supported()) return Promise.resolve(false);
    return TilawaPush.enablePush(pushRecord());
  }

  function checkAdhan() {
    if (!adhanOn() || typeof adhan === "undefined") return;
    const now = new Date();
    const p = computePrayers(now);
    const day = now.toDateString();
    let fired = store.get("adhanFired", { day: "", keys: [] });
    if (fired.day !== day) fired = { day, keys: [] };
    PRAYER_KEYS.forEach((k) => {
      const diff = now - p[k];
      // only fire within 5 minutes of the time, so opening the app late does not blast old adhans
      if (diff >= 0 && diff < 5 * 60 * 1000 && !fired.keys.includes(k)) {
        fired.keys.push(k);
        store.set("adhanFired", fired);
        announce(k);
      }
    });
  }
  setInterval(checkAdhan, 20000);

  // ---------- Quran reader ----------
  let quranCache = null;
  let scrollObserver = null;

  const TYPE_AR = { meccan: "مكية", medinan: "مدنية" };

  function readerRoute(parts) {
    const n = parseInt(parts[1], 10);
    const a = parseInt(parts[2], 10);
    const scrollTo = Number.isFinite(a) ? a : null;
    const en = showEnOn() ? loadEn().catch(() => null) : Promise.resolve(null);
    return Promise.all([quranP(), en]).then(([q]) => {
      quranCache = q;
      const s = q[n - 1];
      if (!s) return notFound();
      const bism = n !== 1 && n !== 9;
      const size = store.get("quranSize", 30);
      const lastRead = store.get("lastRead", null);
      const bookmarks = new Set(store.get("bookmarks", []));
      titleEl.textContent = s.name;

      const verses = s.verses
        .map((text, i) => {
          const ayah = i + 1;
          const bm = bookmarks.has(n + ":" + ayah) ? " bookmarked" : "";
          const cur = lastRead && lastRead.s === n && lastRead.a === ayah ? " current" : "";
          const enLine = quranEn && quranEn[n - 1] && quranEn[n - 1][i]
            ? '<span class="en-line" dir="ltr">' + esc(quranEn[n - 1][i]) + "</span>"
            : "";
          return (
            '<span class="ayah' + bm + cur + '" id="ayah-' + ayah + '" data-a="' + ayah + '">' +
            esc(text) +
            '<span class="ayah-num" title="التفسير">﴿' + toAr(ayah) + "﴾</span>" +
            enLine + "</span> "
          );
        })
        .join("");

      app.innerHTML =
        '<div class="surah-head"><h2>' + esc(s.name) + "</h2>" +
        '<div class="muted">' + (TYPE_AR[s.type] || "") + " · " + toAr(s.verses.length) + " آية</div></div>" +
        '<div class="reader-toolbar">' +
        '<button class="btn ghost" id="prev-surah" ' + (n === 1 ? "disabled" : "") + ">السورة السابقة</button>" +
        '<button class="btn ghost" id="next-surah" ' + (n === 114 ? "disabled" : "") + ">السورة التالية</button>" +
        '<label for="fs">حجم الخط</label><input type="range" id="fs" min="20" max="44" value="' + size + '">' +
        "</div>" +
        (bism ? '<div class="bismillah">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</div>' : "") +
        '<div class="verses" id="verses">' + verses + "</div>" +
        '<p class="hint">اضغط نص الآية لحفظها في المفضلة، واضغط رقمها ﴿﴾ لقراءة تفسيرها. آخر آية تظهر على الشاشة تُحفظ كمكان توقفك.</p>';

      $("#prev-surah").onclick = () => (location.hash = "#/quran/" + (n - 1));
      $("#next-surah").onclick = () => (location.hash = "#/quran/" + (n + 1));
      $("#fs").oninput = (e) => {
        store.set("quranSize", +e.target.value);
        applyFontSize();
      };

      document.querySelectorAll(".ayah").forEach((el) => {
        el.addEventListener("click", () => {
          const key = n + ":" + el.dataset.a;
          const list = store.get("bookmarks", []);
          const idx = list.indexOf(key);
          if (idx >= 0) {
            list.splice(idx, 1);
            el.classList.remove("bookmarked");
            toast("أُزيلت من المفضلة");
          } else {
            list.push(key);
            el.classList.add("bookmarked");
            toast("تمت الإضافة إلى المفضلة");
          }
          store.set("bookmarks", list);
        });
      });

      // tap the ayah number to read its tafsir (does not toggle the bookmark)
      document.querySelectorAll(".ayah-num").forEach((el) => {
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          openTafsir(n, +el.closest(".ayah").dataset.a);
        });
      });

      // remember the ayah the reader is currently looking at
      if (scrollObserver) scrollObserver.disconnect();
      if ("IntersectionObserver" in window) {
        scrollObserver = new IntersectionObserver(
          (entries) => {
            entries.forEach((en) => {
              if (en.isIntersecting) {
                const ayah = +en.target.dataset.a;
                store.set("lastRead", { s: n, a: ayah });
                document.querySelectorAll(".ayah.current").forEach((x) => x.classList.remove("current"));
                en.target.classList.add("current");
              }
            });
          },
          { rootMargin: "-35% 0px -55% 0px" }
        );
        document.querySelectorAll(".ayah").forEach((el) => scrollObserver.observe(el));
      }

      if (scrollTo) {
        const target = document.getElementById("ayah-" + scrollTo);
        if (target) target.scrollIntoView({ block: "center" });
      } else {
        window.scrollTo(0, 0);
      }
    });
  }

  function quranListRoute() {
    return quranP().then((q) => {
      quranCache = q;
      titleEl.textContent = "القرآن الكريم";
      const lastRead = store.get("lastRead", null);
      const rows = q
        .map(
          (s) =>
            '<li data-name="' + esc(s.name + " " + s.transliteration + " " + s.id) + '">' +
            '<a href="#/quran/' + s.id + '"><span class="num">' + toAr(s.id) + "</span>" +
            '<span style="flex:1">' + esc(s.name) + '<div class="meta">' + (TYPE_AR[s.type] || "") + " · " + toAr(s.verses.length) + " آية</div></span></a></li>"
        )
        .join("");
      app.innerHTML =
        (lastRead
          ? '<div class="card hero"><div class="muted">آخر ما وصلت له</div><h2>سورة ' + esc(q[lastRead.s - 1].name) +
            " - آية " + toAr(lastRead.a) + '</h2><a class="btn" href="#/quran/' + lastRead.s + "/" + lastRead.a + '">متابعة القراءة</a></div>'
          : "") +
        '<input class="search" id="q" type="search" placeholder="ابحث عن سورة بالاسم أو الرقم">' +
        '<ul class="list" id="surah-list">' + rows + "</ul>";
      $("#q").addEventListener("input", (e) => {
        const term = e.target.value.trim().toLowerCase();
        document.querySelectorAll("#surah-list li").forEach((li) => {
          li.hidden = term !== "" && !li.dataset.name.toLowerCase().includes(term);
        });
      });
    });
  }

  function bookmarksRoute() {
    return quranP().then((q) => {
      titleEl.textContent = "المفضلة";
      const list = store.get("bookmarks", []);
      if (!list.length) {
        app.innerHTML = '<div class="card"><p class="muted">لا توجد آيات محفوظة بعد. افتح أي سورة واضغط على الآية لحفظها.</p></div>';
        return;
      }
      app.innerHTML =
        '<ul class="list">' +
        list
          .map((k) => {
            const [s, a] = k.split(":").map(Number);
            const surah = q[s - 1];
            const text = surah ? surah.verses[a - 1] : "";
            return '<li><a href="#/quran/' + s + "/" + a + '"><span style="flex:1">' +
              esc(surah ? surah.name : "") + " - آية " + toAr(a) +
              '<div class="meta">' + esc(text.slice(0, 60)) + "…</div></span></a></li>";
          })
          .join("") +
        "</ul>";
    });
  }

  // ---------- Azkar ----------
  let azkarCats = null;
  function azkarRoute(parts) {
    return azkarP().then((data) => {
      azkarCats = Object.keys(data);
      if (parts.length < 2) {
        titleEl.textContent = "الأذكار";
        app.innerHTML =
          '<input class="search" id="q" type="search" placeholder="ابحث عن ذكر أو دعاء">' +
          '<ul class="list" id="cat-list">' +
          azkarCats
            .map((name, i) => '<li data-name="' + esc(name) + '"><a href="#/azkar/' + i + '"><span>' + esc(name) +
              '</span><span class="meta">' + toAr(data[name].length) + "</span></a></li>")
            .join("") +
          "</ul>";
        $("#q").addEventListener("input", (e) => {
          const term = e.target.value.trim();
          document.querySelectorAll("#cat-list li").forEach((li) => {
            li.hidden = term !== "" && !li.dataset.name.includes(term);
          });
        });
        return;
      }
      const idx = parseInt(parts[1], 10);
      const name = azkarCats[idx];
      if (!name) return notFound();
      titleEl.textContent = name;
      const items = data[name];
      const counts = store.get("azkarCounts:" + idx, {});
      app.innerHTML =
        '<div class="btn-row" style="margin-bottom:12px"><button class="btn ghost" id="reset-cat">إعادة العدّ</button></div>' +
        items
          .map((z, j) => {
            const done = (counts[j] || 0) >= z.count;
            return '<div class="zekr"><p>' + esc(z.text) + '</p><div class="counter">' +
              '<button class="counter-btn' + (done ? " done" : "") + '" data-j="' + j + '">' +
              (done ? "تم ✓" : "اضغط للعدّ") + "</button>" +
              '<span class="count-text" id="ct-' + j + '">' + toAr(Math.min(counts[j] || 0, z.count)) + " من " + toAr(z.count) + "</span></div></div>";
          })
          .join("");

      document.querySelectorAll(".counter-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const j = +btn.dataset.j;
          const need = items[j].count;
          const c = store.get("azkarCounts:" + idx, {});
          if ((c[j] || 0) >= need) return;
          c[j] = (c[j] || 0) + 1;
          store.set("azkarCounts:" + idx, c);
          if (navigator.vibrate) navigator.vibrate(15);
          $("#ct-" + j).textContent = toAr(c[j]) + " من " + toAr(need);
          if (c[j] >= need) {
            btn.textContent = "تم ✓";
            btn.classList.add("done");
          }
        });
      });
      $("#reset-cat").onclick = () => {
        store.remove("azkarCounts:" + idx);
        azkarRoute(parts);
      };
    });
  }

  // ---------- Prayer times ----------
  const METHODS = [
    ["Egyptian", "الهيئة المصرية العامة للمساحة (افتراضي)"],
    ["UmmAlQura", "أم القرى (مكة)"],
    ["MuslimWorldLeague", "رابطة العالم الإسلامي"],
    ["Karachi", "جامعة العلوم الإسلامية - كراتشي"],
    ["NorthAmerica", "الجمعية الإسلامية لأمريكا الشمالية"],
    ["Kuwait", "الكويت"],
    ["Qatar", "قطر"],
    ["Dubai", "دبي"],
    ["Singapore", "سنغافورة"],
  ];
  const DEFAULT_LOC = { lat: 30.0444, lng: 31.2357, label: "القاهرة (موقع افتراضي)" };
  const PRAYER_AR = { fajr: "الفجر", sunrise: "الشروق", dhuhr: "الظهر", asr: "العصر", maghrib: "المغرب", isha: "العشاء" };
  let countdownTimer = null;

  function computePrayers(date) {
    if (typeof adhan === "undefined") return null;
    const loc = store.get("location", DEFAULT_LOC);
    const methodKey = store.get("method", "Egyptian");
    const madhab = store.get("madhab", "standard");
    const coords = new adhan.Coordinates(loc.lat, loc.lng);
    const params = adhan.CalculationMethod[methodKey]();
    params.madhab = madhab === "hanafi" ? adhan.Madhab.Hanafi : adhan.Madhab.Shafi;
    return new adhan.PrayerTimes(coords, date, params);
  }

  function nextPrayerInfo(now) {
    const today = computePrayers(now);
    if (!today) return null;
    const order = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
    for (const k of order) {
      if (today[k] > now) return { key: k, time: today[k], prayers: today };
    }
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const t = computePrayers(tomorrow);
    return { key: "fajr", time: t.fajr, prayers: today, tomorrow: true };
  }

  function fmtTime(d) {
    return d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  }
  function fmtCountdown(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    return [h, m, s].map((x) => String(x).padStart(2, "0")).join(":");
  }

  function prayerRoute() {
    titleEl.textContent = "مواقيت الصلاة";
    if (typeof adhan === "undefined") {
      app.innerHTML = '<div class="notice">تعذّر تحميل مكتبة المواقيت. تأكد من الاتصال بالإنترنت مرة واحدة.</div>';
      return Promise.resolve();
    }
    const loc = store.get("location", DEFAULT_LOC);
    const methodKey = store.get("method", "Egyptian");
    const now = new Date();
    const info = nextPrayerInfo(now);
    const p = info.prayers;
    const rows = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"]
      .map((k) => {
        const isNext = k === info.key && k !== "sunrise";
        return '<tr class="' + (isNext ? "next" : "") + '"><td>' + PRAYER_AR[k] + "</td><td>" + fmtTime(p[k]) + "</td></tr>";
      })
      .join("");
    const dateStr = now.toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const methodLabel = (METHODS.find((m) => m[0] === methodKey) || METHODS[0])[1];

    app.innerHTML =
      '<div class="card hero"><div class="muted">' + esc(dateStr) + "</div>" +
      "<h2>الصلاة القادمة: " + PRAYER_AR[info.key] + "</h2>" +
      '<div class="countdown" id="countdown">--:--:--</div><div class="muted">' + esc(loc.label) + "</div></div>" +
      '<div class="card"><table class="prayer-table">' + rows + "</table></div>" +
      '<div class="card"><h2>الأذان</h2>' +
      '<div class="setting-row"><span>تشغيل صوت الأذان عند الوقت</span><input type="checkbox" id="adhan-on"' + (adhanOn() ? " checked" : "") + "></div>" +
      '<div class="setting-row"><span>إشعار على الجهاز</span>' +
      (notifPerm() === "granted" ? '<span class="muted">مفعّل ✓</span>' :
        notifPerm() === "denied" ? '<span class="muted">مرفوض من إعدادات المتصفح</span>' :
        notifPerm() === "unsupported" ? '<span class="muted">غير مدعوم</span>' :
        '<button class="btn ghost" id="notif-perm">تفعيل</button>') + "</div>" +
      '<p class="muted">الأذان والإشعار يعملان والموقع أو التطبيق مفتوح. على iPhone لازم تكون الإشعارات مفعّلة من التطبيق المثبّت على الشاشة الرئيسية. ملف الأذان: adhan/adhan.mp3</p></div>' +
      '<div class="card"><div class="muted">طريقة الحساب: ' + esc(methodLabel) + "</div>" +
      '<div class="btn-row" style="margin-top:10px"><button class="btn" id="locate">تحديد موقعي</button>' +
      '<a class="btn ghost" href="#/settings">تغيير الطريقة والمذهب</a></div></div>';

    $("#adhan-on").onchange = (e) => {
      store.set("adhanOn", e.target.checked);
      if (e.target.checked) {
        pushSync().then((ok) => { if (!ok && window.TilawaPush && TilawaPush.supported()) toast("تعذّر تسجيل الإشعارات على السيرفر"); });
        // a user tap unlocks audio playback on mobile browsers
        adhanAudio.src = ADHAN_SRC;
        adhanAudio.load();
      } else if (window.TilawaPush) {
        TilawaPush.disablePush();
      }
    };
    const np = $("#notif-perm");
    if (np) np.onclick = () => {
      if (!("Notification" in window)) return toast("المتصفح لا يدعم الإشعارات");
      Notification.requestPermission().then(() => prayerRoute());
    };

    $("#locate").onclick = () => {
      if (!navigator.geolocation) return toast("المتصفح لا يدعم تحديد الموقع");
      toast("جارٍ تحديد الموقع…");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          store.set("location", { lat: pos.coords.latitude, lng: pos.coords.longitude, label: "موقعك الحالي" });
          pushSync();
          prayerRoute();
        },
        () => toast("لم نتمكن من تحديد موقعك. تأكد من السماح بالوصول للموقع"),
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 }
      );
    };

    const target = info.time;
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = setInterval(() => {
      const el = $("#countdown");
      if (!el) return clearInterval(countdownTimer);
      const diff = target - new Date();
      if (diff <= 0) {
        clearInterval(countdownTimer);
        return prayerRoute();
      }
      el.textContent = fmtCountdown(diff);
    }, 1000);
    const el = $("#countdown");
    if (el) el.textContent = fmtCountdown(target - new Date());
    return Promise.resolve();
  }

  // ---------- Listen (mp3quran full-surah recitations, Hafs narration) ----------
  const MP3_API = "https://www.mp3quran.net/api/v3/reciters?language=ar";
  const FALLBACK_RECITERS = [
    {
      name: "مشاري راشد العفاسي",
      server: "https://cdn.mp3quran.net/audio/mishary-alafasy/r1/",
      surahs: Array.from({ length: 114 }, (_, i) => i + 1),
    },
  ];
  let reciters = null;

  function parseReciters(json) {
    const out = [];
    (json.reciters || []).forEach((r) => {
      const m = (r.moshaf || []).find((x) => x.rewaya_id === 1) || (r.moshaf || [])[0];
      if (!m || !m.server || !String(m.server).startsWith("https://")) return;
      const surahs = String(m.surah_list || "").split(",").map(Number).filter((n) => n >= 1 && n <= 114);
      if (!surahs.length) return;
      out.push({ name: r.name, server: m.server.endsWith("/") ? m.server : m.server + "/", surahs });
    });
    return out;
  }

  async function loadReciters() {
    if (reciters) return { list: reciters, offline: false };
    const cached = store.get("reciters", null);
    if (cached && cached.length) reciters = cached;
    try {
      const res = await fetch(MP3_API);
      if (!res.ok) throw new Error("bad status");
      const parsed = parseReciters(await res.json());
      if (parsed.length) {
        reciters = parsed;
        store.set("reciters", parsed);
      }
    } catch (e) {
      if (!reciters) {
        reciters = FALLBACK_RECITERS;
        return { list: reciters, offline: true };
      }
    }
    return { list: reciters, offline: false };
  }

  function listenRoute(parts) {
    return loadReciters().then((res) => {
      const list = (res && res.list) || reciters;
      const offline = res && res.offline;
      if (parts.length < 2) {
        titleEl.textContent = "الاستماع";
        app.innerHTML =
          (offline ? '<div class="notice">تعذّر تحميل قائمة القرّاء الكاملة، يتم عرض القارئ الافتراضي فقط.</div>' : "") +
          '<input class="search" id="q" type="search" placeholder="ابحث عن قارئ">' +
          '<ul class="list" id="rec-list">' +
          list.map((r, i) => '<li data-name="' + esc(r.name) + '"><a href="#/listen/' + i + '"><span>' + esc(r.name) +
            '</span><span class="meta">' + toAr(r.surahs.length) + " سورة</span></a></li>").join("") +
          "</ul>";
        $("#q").addEventListener("input", (e) => {
          const term = e.target.value.trim();
          document.querySelectorAll("#rec-list li").forEach((li) => {
            li.hidden = term !== "" && !li.dataset.name.includes(term);
          });
        });
        return;
      }
      const ri = parseInt(parts[1], 10);
      const reciter = list[ri];
      if (!reciter) return notFound();
      return quranP().then((q) => {
        titleEl.textContent = reciter.name;
        app.innerHTML =
          '<p class="muted">التلاوة كاملة للسورة (رواية حفص عن عاصم). اختر السورة للاستماع.</p>' +
          '<ul class="list">' +
          q.map((s) => {
            const has = reciter.surahs.includes(s.id);
            return has
              ? '<li><button data-n="' + s.id + '"><span style="flex:1">' + esc(s.name) +
                '</span><span class="meta">▶</span></button></li>'
              : '<li><button disabled style="opacity:.45"><span style="flex:1">' + esc(s.name) +
                '</span><span class="meta">غير متوفرة</span></button></li>';
          }).join("") +
          "</ul>";
        document.querySelectorAll("button[data-n]").forEach((btn) => {
          btn.addEventListener("click", () => playSurah(reciter, +btn.dataset.n));
        });
      });
    });
  }

  // ---------- Settings ----------
  function settingsRoute() {
    titleEl.textContent = "الإعدادات";
    const theme = store.get("theme", "system");
    const method = store.get("method", "Egyptian");
    const madhab = store.get("madhab", "standard");
    const autoNext = store.get("autoNext", true);
    app.innerHTML =
      '<div class="card"><h2>المظهر</h2>' +
      '<div class="setting-row"><span>لون الواجهة</span><select id="theme">' +
      '<option value="system"' + (theme === "system" ? " selected" : "") + ">حسب الجهاز</option>" +
      '<option value="light"' + (theme === "light" ? " selected" : "") + ">فاتح</option>" +
      '<option value="dark"' + (theme === "dark" ? " selected" : "") + ">داكن</option></select></div></div>" +
      '<div class="card"><h2>مواقيت الصلاة</h2>' +
      '<div class="setting-row stack"><span>طريقة الحساب</span><select id="method">' +
      METHODS.map((m) => '<option value="' + m[0] + '"' + (m[0] === method ? " selected" : "") + ">" + esc(m[1]) + "</option>").join("") +
      "</select></div>" +
      '<div class="setting-row"><span>المذهب (وقت العصر)</span><select id="madhab">' +
      '<option value="standard"' + (madhab === "standard" ? " selected" : "") + ">الجمهور (قياسي)</option>" +
      '<option value="hanafi"' + (madhab === "hanafi" ? " selected" : "") + ">حنفي</option></select></div></div>" +
      '<div class="card"><h2>القرآن</h2>' +
      '<div class="setting-row"><span>عرض الترجمة الإنجليزية تحت الآية</span><input type="checkbox" id="showen"' + (showEnOn() ? " checked" : "") + "></div></div>" +
      '<div class="card"><h2>الاستماع</h2>' +
      '<div class="setting-row"><span>تشغيل السورة التالية تلقائياً</span><input type="checkbox" id="autonext"' + (autoNext ? " checked" : "") + "></div></div>" +
      '<div class="card"><h2>البيانات</h2><p class="muted">المفضلة ومكان آخر قراءة محفوظة على هذا الجهاز فقط.</p>' +
      '<div class="btn-row"><button class="btn ghost" id="reset">مسح البيانات المحفوظة</button></div></div>' +
      '<div class="card"><h2>تثبيت التطبيق على الهاتف</h2><div id="install-help" class="muted"></div></div>';

    $("#theme").onchange = (e) => { store.set("theme", e.target.value); applyTheme(); };
    $("#method").onchange = (e) => { store.set("method", e.target.value); pushSync(); toast("تم حفظ طريقة الحساب"); };
    $("#madhab").onchange = (e) => { store.set("madhab", e.target.value); pushSync(); toast("تم حفظ المذهب"); };
    $("#showen").onchange = (e) => store.set("showEn", e.target.checked);
    $("#autonext").onchange = (e) => store.set("autoNext", e.target.checked);
    $("#reset").onclick = () => {
      if (!confirm("سيتم حذف المفضلة ومكان آخر قراءة والأذكار المعدودة. هل تريد المتابعة؟")) return;
      ["bookmarks", "lastRead", "reciters"].forEach((k) => store.remove(k));
      Object.keys(localStorage).filter((k) => k.startsWith("tilawa.azkarCounts")).forEach((k) => localStorage.removeItem(k));
      toast("تم مسح البيانات");
    };
    const help = $("#install-help");
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    help.innerHTML = isIOS
      ? "على iPhone: افتح الموقع في Safari، اضغط زر المشاركة ⬆️ ثم اختر <b>إضافة إلى الشاشة الرئيسية</b>."
      : "على Android: افتح الموقع في Chrome واضغط القائمة ⋮ ثم اختر <b>تثبيت التطبيق</b> أو <b>إضافة إلى الشاشة الرئيسية</b>. أو اضغط زر «تثبيت» أعلى الصفحة إن ظهر.";
    return Promise.resolve();
  }

  // ---------- Home ----------
  function homeRoute() {
    titleEl.textContent = "تلاوة";
    const lastRead = store.get("lastRead", null);
    return quranP().then((q) => {
      quranCache = q;
      const info = nextPrayerInfo(new Date());
      const prayerLine = info
        ? "الصلاة القادمة: " + PRAYER_AR[info.key] + " الساعة " + fmtTime(info.time)
        : "مواقيت الصلاة غير متاحة";
      const continueLine = lastRead
        ? '<div class="muted">آخر ما وصلت له</div><h2>سورة ' + esc(q[lastRead.s - 1].name) + " - آية " + toAr(lastRead.a) + "</h2>" +
          '<a class="btn" href="#/quran/' + lastRead.s + "/" + lastRead.a + '">متابعة القراءة</a>'
        : '<h2>السلام عليكم</h2><div class="muted">ابدأ بقراءة القرآن الكريم من أي سورة</div>' +
          '<div style="margin-top:12px"><a class="btn" href="#/quran">افتح المصحف</a></div>';
      app.innerHTML =
        '<div class="card hero">' + continueLine + '<div class="muted" style="margin-top:10px">' + esc(prayerLine) + "</div></div>" +
        '<div class="grid-links">' +
        '<a class="tile" href="#/quran"><strong>القرآن الكريم</strong><span>114 سورة برواية حفص</span></a>' +
        '<a class="tile" href="#/azkar"><strong>الأذكار</strong><span>أذكار الصباح والمساء وغيرها</span></a>' +
        '<a class="tile" href="#/prayer"><strong>مواقيت الصلاة</strong><span>حسب موقعك</span></a>' +
        '<a class="tile" href="#/listen"><strong>الاستماع</strong><span>تلاوة كاملة للسورة</span></a>' +
        '<a class="tile" href="#/bookmarks"><strong>المفضلة</strong><span>الآيات التي حفظتها</span></a>' +
        '<a class="tile" href="#/settings"><strong>الإعدادات</strong><span>المظهر والمواقيت</span></a>' +
        "</div>";
    });
  }

  function notFound() {
    titleEl.textContent = "غير موجود";
    app.innerHTML = '<div class="card"><p>الصفحة المطلوبة غير موجودة.</p><a class="btn" href="#/">الرئيسية</a></div>';
    return Promise.resolve();
  }

  // ---------- router ----------
  const NAV_OF = { "": "home", quran: "quran", bookmarks: "quran", azkar: "azkar", prayer: "prayer", listen: "listen" };
  const PARENT = { quran: "#/quran", azkar: "#/azkar", listen: "#/listen", bookmarks: "#/quran", settings: "#/" };

  function parse() {
    const raw = (location.hash || "#/").replace(/^#\/?/, "");
    return raw.split("/").filter(Boolean);
  }

  let routeToken = 0;
  function route() {
    const parts = parse();
    const token = ++routeToken;
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
    const openSheet = document.getElementById("tafsir-sheet");
    if (openSheet) openSheet.hidden = true;
    if (scrollObserver) { scrollObserver.disconnect(); scrollObserver = null; }
    const head = parts[0] || "";

    document.querySelectorAll(".bottom-nav a").forEach((a) => {
      a.classList.toggle("active", NAV_OF[head] === a.dataset.nav);
    });
    // top-level sections have no back button; sub-pages (surah, azkar category, reciter) and settings/bookmarks do
    backBtn.hidden = !(head === "settings" || head === "bookmarks" || parts.length > 1);
    backBtn.onclick = () => (location.hash = PARENT[head] || "#/");

    let p;
    if (head === "" || head === "home") p = homeRoute();
    else if (head === "quran" && parts.length === 1) p = quranListRoute();
    else if (head === "quran") p = readerRoute(parts);
    else if (head === "bookmarks") p = bookmarksRoute();
    else if (head === "azkar") p = azkarRoute(parts);
    else if (head === "prayer") p = prayerRoute();
    else if (head === "listen") p = listenRoute(parts);
    else if (head === "settings") p = settingsRoute();
    else p = notFound();

    p.catch(() => {
      if (token !== routeToken) return;
      app.innerHTML = '<div class="notice">تعذّر تحميل المحتوى. تحقق من الاتصال بالإنترنت ثم أعد المحاولة.</div>';
    });
    if (head !== "quran" || parts.length === 1) window.scrollTo(0, 0);
  }

  window.addEventListener("hashchange", route);


  // ---------- first-run dialog: enable prayer notifications + adhan ----------
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isInstalled = () =>
    (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;

  function closeNotifDialog() {
    const d = document.getElementById("notif-dialog");
    if (d) d.hidden = true;
  }

  function showNotifDialog() {
    let d = document.getElementById("notif-dialog");
    if (!d) {
      d = document.createElement("div");
      d.id = "notif-dialog";
      d.className = "modal-backdrop";
      d.setAttribute("role", "dialog");
      d.setAttribute("aria-modal", "true");
      document.body.appendChild(d);
    }
    const needInstall = isIOS && !isInstalled();
    d.innerHTML =
      '<div class="modal">' +
      "<h2>تفعيل تنبيهات الأذان</h2>" +
      '<p>هنبعتلك تنبيه في وقت كل صلاة، ومعاه صوت الأذان لو الموقع مفتوح.</p>' +
      (needInstall
        ? '<div class="notice">على iPhone: اضغط زر المشاركة ⬆️ ثم <b>إضافة إلى الشاشة الرئيسية</b>، وافتح تلاوة من الأيقونة، وبعدين فعّل الإشعارات من هنا.</div>'
        : "") +
      '<div class="btn-row modal-actions">' +
      '<button class="btn" id="notif-enable"' + (needInstall ? " disabled" : "") + ">تفعيل الإشعارات</button>" +
      '<button class="btn ghost" id="notif-later">ليس الآن</button>' +
      "</div></div>";
    d.hidden = false;

    d.querySelector("#notif-later").onclick = () => {
      store.set("notifPrompted", true);
      closeNotifDialog();
    };
    d.querySelector("#notif-enable").onclick = () => {
      store.set("notifPrompted", true);
      if (!("Notification" in window)) {
        toast("متصفحك لا يدعم الإشعارات");
        return closeNotifDialog();
      }
      Notification.requestPermission().then((perm) => {
        if (perm === "granted") {
          store.set("adhanOn", true);
          pushSync().then((ok) =>
            toast(ok || !(window.TilawaPush && TilawaPush.supported())
              ? "تم تفعيل تنبيهات الأذان"
              : "تم التفعيل، لكن تعذّر تسجيل الإشعارات على السيرفر"));
        } else {
          toast("لم يتم السماح بالإشعارات. يمكنك تفعيلها لاحقاً من صفحة مواقيت الصلاة");
        }
        closeNotifDialog();
        if (location.hash.replace(/^#\/?/, "").startsWith("prayer")) prayerRoute();
      });
    };
  }

  function maybeShowNotifDialog() {
    if (!("Notification" in window)) return;
    if (store.get("notifPrompted", false)) return;
    if (Notification.permission === "granted") {
      // already allowed in the browser: just switch the adhan on once
      store.set("adhanOn", true);
      store.set("notifPrompted", true);
      pushSync();
      return;
    }
    if (Notification.permission === "denied") {
      store.set("notifPrompted", true);
      return;
    }
    showNotifDialog();
  }

  // ---------- install (PWA) ----------
  let deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    $("#btn-install").hidden = false;
  });
  $("#btn-install").addEventListener("click", async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $("#btn-install").hidden = true;
  });
  window.addEventListener("appinstalled", () => {
    $("#btn-install").hidden = true;
    toast("تم تثبيت تلاوة على جهازك");
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => { /* offline support optional */ });
    });
  }

  // ---------- start ----------
  applyTheme();
  applyFontSize();
  route();
  maybeShowNotifDialog();
  setTimeout(pushSync, 3000); // keeps the server's copy of location/time zone up to date
})();
