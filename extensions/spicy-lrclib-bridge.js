// Spicy Lyrics + LRCLIB bridge (local addition).
// When the Spicy Lyrics server has no lyrics for a track, this fetches them from
// LRCLIB, stores them in Spicy's own local lyrics library as TTML, and turns the
// "not found" answer into "queued", so Spicy retries and shows them in its own design.
(function SpicyLrclibBridge() {
  if (window.__spicyLrclibBridge) return;
  window.__spicyLrclibBridge = true;

  const API = "https://api.spicylyrics.org/query";
  const TAG = "[Spicy-LRCLIB]";
  const KEYS = "spicy-lrclib-bridge:keys";

  // --- one-time Spicy settings: single lyrics button, capped animation frame rate ---
  try {
    if (!localStorage.getItem("spicy-lrclib-bridge:settings-v1")) {
      const blob = JSON.parse(localStorage.getItem("SL:settings") || "{}");
      blob.removeSpotifyLyricsButton = true;
      blob.animationFpsCapEnabled = true;
      blob.animationFpsCap = 60;
      localStorage.setItem("SL:settings", JSON.stringify(blob));
      localStorage.setItem("spicy-lrclib-bridge:settings-v1", "1");
    }
  } catch (e) {
    console.warn(TAG, "settings", e);
  }

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const ts = (ms) => {
    ms = Math.max(0, Math.round(ms));
    const m = Math.floor(ms / 60000);
    const s = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
    return `${String(m).padStart(2, "0")}:${s}`;
  };
  const clean = (t) =>
    String(t || "")
      .replace(/\s+-\s+.*(remaster|version|edit|mix|live|mono|stereo|deluxe).*$/i, "")
      .replace(/\s*[\(\[][^\)\]]*(remaster|version|edit|live|feat\.?|with )[^\)\]]*[\)\]]/gi, "")
      .trim();

  // ---------- LRCLIB ----------
  async function lrclib(meta) {
    const durS = Number(meta.duration) / 1000;
    const headers = { "x-user-agent": "spicy-lrclib-bridge (spicetify)" };
    const get = async (params) => {
      const r = await fetchOrig(`https://lrclib.net/api/get?${new URLSearchParams(params)}`, { headers });
      return r.ok ? r.json() : null;
    };
    let d = await get({ track_name: meta.title, artist_name: meta.artist_name, album_name: meta.album_title || "", duration: Math.round(durS) });
    if (!d?.syncedLyrics && !d?.lyricsfile) {
      const r = await fetchOrig(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: clean(meta.title), artist_name: meta.artist_name })}`, { headers });
      const list = r.ok ? await r.json() : [];
      d =
        list
          .filter((x) => (x.syncedLyrics || x.lyricsfile) && Math.abs((x.duration || 0) - durS) <= 4)
          .sort((a, b) => Math.abs(a.duration - durS) - Math.abs(b.duration - durS))[0] || null;
    }
    return d;
  }

  async function wordLines(d, durMs) {
    if (!d?.lyricsfile) return null;
    try {
      const yaml = await import("https://cdn.jsdelivr.net/npm/js-yaml@4.1.1/dist/js-yaml.mjs");
      const data = yaml.load(d.lyricsfile);
      const lines = (data?.lines || []).filter((l) => typeof l.text === "string" && Number.isFinite(l.start_ms));
      const withWords = lines.filter((l) => Array.isArray(l.words) && l.words.length && l.words.map((w) => w.text).join("") === l.text);
      if (withWords.length < lines.length * 0.8) return null;
      return lines.map((l, i) => {
        const next = lines[i + 1]?.start_ms ?? durMs;
        const end = l.end_ms ?? next;
        const words = (l.words || [{ text: l.text, start_ms: l.start_ms, end_ms: end }]).map((w, j, arr) => ({
          text: w.text,
          start: w.start_ms,
          end: w.end_ms ?? arr[j + 1]?.start_ms ?? end,
        }));
        return { start: l.start_ms, end, text: l.text, words };
      });
    } catch (e) {
      console.warn(TAG, "lyricsfile", e);
      return null;
    }
  }

  function syncedLines(d, durMs) {
    if (!d?.syncedLyrics) return null;
    const out = [];
    for (const raw of d.syncedLyrics.split(/\r?\n/)) {
      const m = raw.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
      if (!m) continue;
      out.push({ start: (Number(m[1]) * 60 + Number(m[2])) * 1000, text: m[3].trim() });
    }
    out.sort((a, b) => a.start - b.start);
    return out.map((l, i) => ({ ...l, end: out[i + 1]?.start ?? Math.min(l.start + 6000, durMs || l.start + 6000) }));
  }

  function buildTTML(lines, wordTiming, durMs) {
    const ps = lines
      .filter((l) => /\p{L}|\p{N}/u.test(l.text))
      .map((l) => {
        if (!wordTiming) return `<p begin="${ts(l.start)}" end="${ts(l.end)}" ttm:agent="v1">${esc(l.text)}</p>`;
        const spans = l.words
          .filter((w) => w.text.trim())
          .map((w) => `<span begin="${ts(w.start)}" end="${ts(Math.max(w.end, w.start + 1))}">${esc(w.text.trim())}</span>${/\s$/.test(w.text) ? " " : ""}`)
          .join("");
        return `<p begin="${ts(l.start)}" end="${ts(l.end)}" ttm:agent="v1">${spans.trim()}</p>`;
      });
    if (!ps.length) return null;
    return (
      `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" ` +
      `xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="${wordTiming ? "Word" : "Line"}" xml:lang="en">` +
      `<head><metadata><ttm:agent type="person" xml:id="v1"/></metadata></head>` +
      `<body dur="${ts(durMs)}"><div begin="${ts(lines[0].start)}" end="${ts(durMs)}">${ps.join("")}</div></body></tt>`
    );
  }


  // ---------- Spicy's local lyrics library (IndexedDB "spicylyrics" / "lyricsStore") ----------
  function openStore(mode) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("spicylyrics");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("lyricsStore")) { db.close(); reject(new Error("no lyricsStore yet")); return; }
        resolve({ db, store: db.transaction("lyricsStore", mode).objectStore("lyricsStore") });
      };
    });
  }
  const idbReq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const mgr = {
    async getRaw(uri) { const { db, store } = await openStore("readonly"); try { return await idbReq(store.get(uri)); } finally { db.close(); } },
    async put(uri, ttml) { const { db, store } = await openStore("readwrite"); try { await idbReq(store.put(ttml, uri)); } finally { db.close(); } },
  };

  // ---------- storing into Spicy's local library ----------
  const pending = new Map();
  function prepare(trackId) {
    if (!pending.has(trackId)) pending.set(trackId, doPrepare(trackId).finally(() => setTimeout(() => pending.delete(trackId), 30000)));
    return pending.get(trackId);
  }
  async function doPrepare(trackId) {
    const item = Spicetify.Player.data?.item;
    if (!item || item.uri !== `spotify:track:${trackId}`) return false;
    const uri = item.uri;
    if (await mgr.getRaw(uri)) return false; // already stored, nothing new to add
    const meta = item.metadata || {};
    const durMs = Number(meta.duration) || 0;
    const d = await lrclib(meta);
    if (!d || d.instrumental) return false;
    const words = await wordLines(d, durMs);
    const lines = words || syncedLines(d, durMs);
    if (!lines?.length) return false;
    const ttml = buildTTML(lines, !!words, durMs);
    if (!ttml) return false;
    await mgr.put(uri, ttml);
    try {
      const keys = JSON.parse(localStorage.getItem(KEYS) || "[]");
      if (!keys.includes(uri)) keys.push(uri);
      localStorage.setItem(KEYS, JSON.stringify(keys));
    } catch {}
    console.log(TAG, `stored ${words ? "word" : "line"}-synced lyrics from LRCLIB for`, uri);
    return true;
  }

  // ---------- intercept the Spicy server answer ----------
  const fetchOrig = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const res = await fetchOrig(input, init);
    try {
      const url = typeof input === "string" ? input : input?.url;
      if (!url || !url.startsWith(API) || typeof init?.body !== "string") return res;
      const body = JSON.parse(init.body);
      const idx = (body.queries || []).findIndex((q) => q.operation === "lyrics");
      if (idx < 0 || !res.ok) return res;
      const trackId = body.queries[idx].variables?.id;
      const data = JSON.parse(await res.clone().text());
      const job = (data.queries || []).find((j) => String(j.operationId) === String(idx));
      if (!trackId || job?.result?.httpStatus !== 404) return res;
      if (!(await prepare(trackId))) return res;
      job.result.httpStatus = 503; // "queued": Spicy retries and then reads its local library
      return new Response(JSON.stringify(data), { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (e) {
      console.warn(TAG, e);
      return res;
    }
  };
})();
