// Spicy Lyrics + LRCLIB bridge (local addition).
// When the Spicy Lyrics server has no lyrics for a track, this fetches them from
// LRCLIB, stores them in Spicy's own local lyrics library as TTML, and puts them into
// the server's "not found" answer, so Spicy shows them at once in its own design.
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

  const loadYaml = () => import("https://cdn.jsdelivr.net/npm/js-yaml@4.1.1/dist/js-yaml.mjs");
  async function wordLines(d, durMs) {
    if (!d?.lyricsfile) return null;
    try {
      const yaml = await loadYaml();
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

  // LRCLIB often only has line timings. Spicy draws such lyrics as a whole-line fill, which is
  // hard to read; give every word an estimated slot inside its line (weighted by its letters,
  // about 80 ms per letter, never longer than the gap to the next line) so Spicy can sweep the
  // line word by word in its normal style.
  function estimateWords(lines) {
    return lines.map((l) => {
      const parts = l.text.split(/\s+/).filter(Boolean);
      const weight = parts.map((w) => (w.match(/[\p{L}\p{N}]/gu) || []).length + 1);
      const total = weight.reduce((a, b) => a + b, 0) || 1;
      const gap = Math.max(300, l.end - l.start);
      const span = Math.min(gap, Math.max(600, total * 80 + 300));
      let t = l.start;
      const words = parts.map((text, i) => {
        const dur = (span * weight[i]) / total;
        const w = { text: i < parts.length - 1 ? text + " " : text, start: t, end: t + dur };
        t += dur;
        return w;
      });
      return { start: l.start, end: Math.min(l.end, l.start + span + 400), text: l.text, words };
    });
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

  // The same lines as the object Spicy's server would send (and its TTML parser would build).
  function toSpicy(lines, id) {
    const sec = (ms) => Math.max(0, Math.round(ms)) / 1000;
    const Content = lines
      .filter((l) => /\p{L}|\p{N}/u.test(l.text))
      .map((l) => {
        const words = l.words.filter((w) => w.text.trim());
        const Syllables = words.map((w, i) => ({
          Text: w.text.trim(),
          IsPartOfWord: i < words.length - 1 && !/\s$/.test(w.text),
          StartTime: sec(w.start),
          EndTime: sec(Math.max(w.end, w.start + 1)),
        }));
        const StartTime = Math.min(sec(l.start), ...Syllables.map((x) => x.StartTime));
        const EndTime = Math.max(sec(l.end), ...Syllables.map((x) => x.EndTime));
        return { Type: "Vocal", OppositeAligned: false, Lead: { Syllables, StartTime, EndTime } };
      });
    if (!Content.length) return null;
    return { Type: "Syllable", StartTime: Content[0].Lead.StartTime, Content, EndTime: Content[Content.length - 1].Lead.EndTime, id, source: "ldb" };
  }

  // Spicy's wire format (SLObjPack): [values, stream]. Stream: value index, or -1 object, -2 array,
  // -4 empty array, -5 one-item array, -6 empty object.
  function pack(root) {
    const values = [], index = new Map(), stream = [];
    const ref = (v) => { if (!index.has(v)) { index.set(v, values.length); values.push(v); } return index.get(v); };
    (function walk(v) {
      if (v === null || typeof v !== "object") { stream.push(ref(v)); return; }
      if (Array.isArray(v)) {
        if (!v.length) stream.push(-4); else if (v.length === 1) stream.push(-5); else stream.push(-2, v.length);
        v.forEach(walk); return;
      }
      const keys = Object.keys(v);
      if (!keys.length) { stream.push(-6); return; }
      stream.push(-1, keys.length, ...keys.map(ref)); keys.forEach((k) => walk(v[k]));
    })(root);
    return [values, stream];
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
  // Looking a track up (network) and storing it are separate: upcoming tracks are only looked up, so
  // better lyrics from Spicy's own server still win when the track starts.
  const found = new Map(); // track id -> Promise<{ lines, exact } | null>
  const itemById = (id) => { const d = Spicetify.Player.data; return [d?.item, ...(d?.nextItems || []).slice(0, 5)].find((x) => x?.uri === `spotify:track:${id}`); };
  function lookup(trackId) {
    if (!found.has(trackId)) {
      const item = itemById(trackId);
      if (!item) return Promise.resolve(null);
      const p = doLookup(item);
      found.set(trackId, p);
      p.catch(() => found.delete(trackId)); // a network error may be tried again
      if (found.size > 12) found.delete(found.keys().next().value);
    }
    return found.get(trackId);
  }
  async function doLookup(item) {
    const meta = { ...item.metadata, title: item.metadata?.title || item.name };
    const durMs = Number(meta.duration) || 0;
    const d = await lrclib(meta);
    if (!d || d.instrumental) return null;
    const words = await wordLines(d, durMs);
    const synced = words ? null : syncedLines(d, durMs);
    const lines = words || (synced?.length ? estimateWords(synced) : null);
    return lines?.length ? { lines, exact: !!words, durMs } : null;
  }

  // Returns the track's LRCLIB lyrics in Spicy's format, or null. With save they also go into Spicy's library.
  async function prepare(trackId, save = true) {
    const uri = `spotify:track:${trackId}`;
    const hit = await lookup(trackId);
    if (!hit) return null;
    const ttml = buildTTML(hit.lines, true, hit.durMs);
    const lyrics = ttml && toSpicy(hit.lines, trackId);
    if (!lyrics) return null;
    if (save && !(await mgr.getRaw(uri))) {
      await mgr.put(uri, ttml);
      try {
        const keys = JSON.parse(localStorage.getItem(KEYS) || "[]");
        if (!keys.includes(uri)) keys.push(uri);
        localStorage.setItem(KEYS, JSON.stringify(keys));
      } catch {}
      console.log(TAG, `stored ${hit.exact ? "word" : "estimated word"}-synced lyrics from LRCLIB for`, uri);
    }
    return lyrics;
  }

  // ---------- tracks Spicy already has only line-synced (or unsynced) ----------
  // Spicy keeps fetched lyrics in Cache Storage ("SpicyLyrics_LyricsStore_*", key = xpui URL + track id)
  // and reads them before asking its server. A cached "Line"/"Static" entry would win forever, so when
  // the playing track has one, put a word-timed LRCLIB version in the local library (which Spicy
  // prefers once the cache entry is gone), drop the cache entry and let Spicy load the lyrics again.
  const upgraded = new Set();
  // Returns true when the cached copy was replaced.
  async function upgradeCached(id) {
    if (upgraded.has(id)) return false;
    upgraded.add(id);
    const names = (await caches.keys()).filter((n) => n.startsWith("SpicyLyrics_LyricsStore"));
    const key = location.origin + "/" + id;
    for (const n of names) {
      const cache = await caches.open(n);
      const hit = await cache.match(key);
      if (!hit) continue;
      const type = (await hit.text()).match(/"Content":\{"Type":"(\w+)"/)?.[1];
      if (type !== "Line" && type !== "Static") return false;
      if (!(await prepare(id))) return false;
      await cache.delete(key);
      console.log(TAG, `replaced cached ${type} lyrics with word-timed ones for`, id);
      return true;
    }
    return false;
  }
  const trackId = (item) => (item?.uri?.startsWith("spotify:track:") ? item.uri.split(":")[2] : null);
  async function upgradeCurrent() {
    const id = trackId(Spicetify.Player.data?.item);
    if (!id) return;
    try {
      if ((await upgradeCached(id)) && trackId(Spicetify.Player.data?.item) === id) Spicetify.Player.dispatchEvent?.(new Event("songchange"));
    } catch (e) {
      console.warn(TAG, "cache upgrade", e);
    }
  }

  // While a song plays, get the next one ready: nothing is left to load when it starts.
  async function prepareNext() {
    const id = trackId(Spicetify.Player.data?.nextItems?.[0]);
    if (!id) return;
    try {
      if (await mgr.getRaw(`spotify:track:${id}`)) return;
      for (const n of await caches.keys()) {
        if (!n.startsWith("SpicyLyrics_LyricsStore")) continue;
        if (await (await caches.open(n)).match(location.origin + "/" + id)) { await upgradeCached(id); return; }
      }
      await lookup(id);
    } catch (e) {
      console.warn(TAG, "next track", e);
    }
  }
  let nextTimer = 0;
  const scheduleUpgrade = () => {
    setTimeout(upgradeCurrent, 2500);
    clearTimeout(nextTimer);
    nextTimer = setTimeout(prepareNext, 5000);
  };
  (function hook() {
    if (!window.Spicetify?.Player?.addEventListener) return setTimeout(hook, 500);
    Spicetify.Player.addEventListener("songchange", scheduleUpgrade);
    scheduleUpgrade();
    setTimeout(() => loadYaml().catch(() => {}), 8000);
  })();

  // ---------- faster start ----------
  // Open the connections Spicy needs one after another during its start, all at once.
  for (const host of ["public.storage.spicylyrics.org", "api.spicylyrics.org", "pkgs.spikerko.org", "fonts.spikerko.org", "raw.githubusercontent.com"]) {
    const link = Object.assign(document.createElement("link"), { rel: "preconnect", href: "https://" + host, crossOrigin: "anonymous" });
    document.head.appendChild(link);
  }

  // Spicy loads its Japanese dictionary (Kuromoji) at every start, whatever the language of the song, and
  // unpacks it with a JavaScript gunzip on the main thread (about 0.8 s) just while the page is being built.
  // Hold it back until a song with Japanese text comes up (Spicy waits up to 5 s for it then, it needs about 1 s),
  // and let the browser unpack it off the main thread: the page then gets a gzip file with stored (uncompressed)
  // blocks, which it only copies.
  const DICT = "https://kuromoji.pkgs.spikerko.org/";
  const KANA = /[\u3040-\u30ff]/;
  let releaseDict;
  const dictReleased = new Promise((r) => (releaseDict = r));
  // Everywhere Spicy can take lyrics from: its server (see the fetch hook), its cache, its local library.
  async function checkJapanese() {
    const item = window.Spicetify?.Player?.data?.item;
    const id = trackId(item);
    if (!id) return;
    if (KANA.test([item.name, item.metadata?.title, item.metadata?.artist_name, item.metadata?.album_title].join(" "))) return releaseDict();
    try {
      if (KANA.test((await mgr.getRaw(item.uri)) || "")) return releaseDict();
      for (const n of await caches.keys()) {
        if (!n.startsWith("SpicyLyrics_LyricsStore")) continue;
        const hit = await (await caches.open(n)).match(location.origin + "/" + id);
        if (hit && KANA.test(await hit.text())) return releaseDict();
      }
    } catch {}
  }
  (function hook(tries = 0) {
    if (!window.Spicetify?.Player?.data?.item && tries < 120) return setTimeout(() => hook(tries + 1), 250);
    Spicetify.Player?.addEventListener?.("songchange", () => checkJapanese());
    checkJapanese();
  })();
  function storedGzip(raw, trailer) {
    const blocks = Math.max(1, Math.ceil(raw.length / 65535)), out = new Uint8Array(10 + raw.length + blocks * 5 + 8);
    out.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
    let o = 10;
    for (let i = 0; i < blocks; i++) {
      const part = raw.subarray(i * 65535, (i + 1) * 65535), n = part.length;
      out.set([i === blocks - 1 ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255], o);
      out.set(part, o + 5);
      o += 5 + n;
    }
    out.set(trailer, o); // CRC32 and size of the unpacked data, unchanged
    return out;
  }
  async function dictionaryFile(input, init) {
    await dictReleased;
    const res = await fetchOrig(input, init);
    if (!res.ok || !window.DecompressionStream) return res;
    try {
      const packed = new Uint8Array(await res.clone().arrayBuffer());
      const raw = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
      return new Response(storedGzip(raw, packed.slice(-8)), { status: 200 });
    } catch (e) {
      console.warn(TAG, "dictionary", e);
      return res;
    }
  }

  // ---------- intercept the Spicy server answer ----------
  const fetchOrig = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    let trackId = null, idx = -1;
    try {
      const url = typeof input === "string" ? input : input?.url;
      if (url?.startsWith(DICT) && url.endsWith(".gz")) return dictionaryFile(input, init);
      if (url?.startsWith(API) && typeof init?.body === "string") {
        const queries = JSON.parse(init.body).queries || [];
        idx = queries.findIndex((q) => q.operation === "lyrics");
        trackId = queries[idx]?.variables?.id || null;
        if (trackId) lookup(trackId).catch(() => {}); // ask LRCLIB at the same time, not after the answer
      }
    } catch {}
    const res = await fetchOrig(input, init);
    if (!trackId || !res.ok) return res;
    try {
      const answer = await res.clone().text();
      if (KANA.test(answer)) releaseDict();
      const data = JSON.parse(answer);
      const job = (data.queries || []).find((j) => String(j.operationId) === String(idx));
      if (!job?.result) return res;
      const status = job?.result?.httpStatus;
      // 404: no lyrics at all. 200 without any syllable data: line-synced or unsynced lyrics,
      // which LRCLIB can usually give word by word (exact or estimated, see estimateWords).
      const lineOnly = status === 200 && !JSON.stringify(job.result).includes('"Syllables"');
      if (status !== 404 && !lineOnly) return res;
      // clientValidationState 0: Spicy's human check has not been passed, so the server held back its
      // community lyrics. Show ours for now but do not save them: a saved copy would always win later.
      const lyrics = await prepare(trackId, job.result.clientValidationState !== 0);
      if (!lyrics) return res;
      job.result.httpStatus = 200;
      job.result.data = pack(lyrics);
      return new Response(JSON.stringify(data), { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (e) {
      console.warn(TAG, e);
      return res;
    }
  };
})();
