// music-video-bg.js: muted YouTube music video in the Spicy Lyrics canvas spot.
// Search via YouTube Data API v3 (key below, stays on this PC). Results cached per track.
(function MusicVideoBg() {
  const KEY = "__YOUTUBE_API_KEY__";
  const CACHE = "music-video-bg:cache2";
  const QUOTA_KEY = "music-video-bg:quota";
  const ENABLED_KEY = "music-video-bg:enabled";
  // Global on/off (left click on the button). Off until the user turns it on once: a fresh
  // install or an update never starts searching YouTube and loading players by itself.
  let enabled = localStorage.getItem(ENABLED_KEY) === "1";
  if (!(window.Spicetify?.Player?.addEventListener && Spicetify.Platform && Spicetify.Player.getProgress && document.head)) {
    return setTimeout(MusicVideoBg, 500);
  }
  // always read the live Spicetify.Player (it can be replaced during startup)
  const P = new Proxy({}, { get: (_, k) => { const pl = Spicetify.Player, v = pl[k]; return typeof v === "function" ? v.bind(pl) : v; } });

  // ---------- cache ----------
  const loadCache = () => { try { return JSON.parse(localStorage.getItem(CACHE)) || {}; } catch { return {}; } };
  const saveCache = (c) => {
    const keys = Object.keys(c);
    if (keys.length > 1500) keys.sort((a, b) => (c[a].ts || 0) - (c[b].ts || 0)).slice(0, keys.length - 1500).forEach((k) => delete c[k]);
    try { localStorage.setItem(CACHE, JSON.stringify(c)); } catch {}
  };
  const patchItem = (uri, vid, patch) => { const c = loadCache(); const it = c[uri]?.list?.find((x) => x.id === vid); if (it) { Object.assign(it, patch); saveCache(c); } };

  // ---------- search ----------
  const norm = (s) => (s || "").toLowerCase().normalize("NFKC").replace(/[\s\p{P}\p{S}]+/gu, " ").trim();
  const cleanTitle = (t) => (t || "")
    .replace(/\s*[-–]\s*(\d{4}\s*)?(remaster(ed)?|live|mono|stereo|radio edit|single version|version|edit|from).*$/i, "")
    .replace(/\s*[(\[](feat|ft|with|from|prod)\.?[^)\]]*[)\]]/gi, "")
    .replace(/\s*[(\[][^)\]]*(remaster|version|edit|mix)[^)\]]*[)\]]/gi, "")
    .trim();
  const isoDur = (d) => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d || ""); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };

  // Keywords include Russian/Japanese/Korean spellings on purpose: they match video titles.
  const GOOD = /official\s*(music\s*)?video|music\s*video|\bm\/?v\b|official\s*clip|клип|ミュージックビデオ|뮤직비디오|\bmv\b/i;
  const BAD = /lyric|текст|subtitul|legendad|tradu|перевод|traduction|session|acoustic|acústic|unplugged|fan\s*made|fanmade|karaoke|караоке|cover|кавер|reaction|реакция|remix|ремикс|sped\s*up|slowed|nightcore|instrumental|8d|tutorial|piano|guitar|drum|bass\s*boost|amv|edit\b|full\s*album|1\s*hour|10\s*hours|loop/i;
  const LIVE = /\blive\b|концерт|концерте|live at|en vivo/i;
  const AUDIO = /official\s*audio|\baudio\b|visuali[sz]er|аудио/i;

  async function yt(path) {
    const r = await fetch("https://www.googleapis.com/youtube/v3/" + path + "&key=" + KEY);
    if (!r.ok) throw new Error("yt " + r.status);
    return r.json();
  }

  async function findVideos(track) {
    const artist = track.artists?.[0]?.name || "";
    const title = cleanTitle(track.name);
    const q = (artist + " " + title).trim();
    const s = await yt("search?part=snippet&type=video&videoEmbeddable=true&maxResults=10&q=" + encodeURIComponent(q));
    const ids = (s.items || []).map((i) => i.id.videoId).filter(Boolean);
    if (!ids.length) return [];
    const v = await yt("videos?part=snippet,contentDetails,status&id=" + ids.join(","));
    const nArtist = norm(artist).replace(/ /g, "");
    const nTitle = norm(title).replace(/ /g, "");
    const trackSec = (track.duration?.milliseconds || P.getDuration() || 0) / 1000;
    const scored = (v.items || []).filter((it) => it.status?.embeddable !== false).map((it) => {
      const t = it.snippet.title || "";
      const ch = it.snippet.channelTitle || "";
      const nt = norm(t).replace(/ /g, "");
      const nch = norm(ch).replace(/ /g, "");
      const dur = isoDur(it.contentDetails?.duration);
      const titleOk = !!nTitle && nt.includes(nTitle);
      const chanOk = !!nArtist && nch.length > 1 && (nch.includes(nArtist) || nArtist.includes(nch.replace(/vevo$|official$|music$|records$/, "")));
      if (!titleOk || !(chanOk || GOOD.test(t))) return { id: it.id, sc: -99 };
      let sc = 3;
      if (chanOk) sc += 3;
      if (/vevo$/i.test(ch)) sc += 1;
      if (GOOD.test(t)) sc += 3;
      if (BAD.test(t)) sc -= 5;
      if (LIVE.test(t) && !LIVE.test(track.name)) sc -= 3;
      if (AUDIO.test(t)) sc -= 4;
      if (/ - topic$/i.test(ch)) sc -= 6; // static cover-art uploads
      if (trackSec && (dur < trackSec * 0.5 || dur > trackSec + 300)) sc -= 4;
      return { id: it.id, title: t, channel: ch, dur, sc };
    });
    return scored.filter((x) => x.sc >= 3).sort((a, b) => b.sc - a.sc).slice(0, 5);
  }

  function quotaOk() {
    const day = new Date().toISOString().slice(0, 10);
    let q; try { q = JSON.parse(localStorage.getItem(QUOTA_KEY)) || {}; } catch { q = {}; }
    if (q.day !== day) q = { day, n: 0 };
    if (q.n >= 95) return false;
    q.n++; localStorage.setItem(QUOTA_KEY, JSON.stringify(q));
    return true;
  }

  const pending = {};
  const failedUntil = {};
  let quotaBlockedUntil = 0;
  async function getEntry(track) {
    const uri = track.uri;
    const c = loadCache();
    if (c[uri] && (c[uri].list?.length || Date.now() - c[uri].ts < 7 * 864e5)) return c[uri];
    if (pending[uri]) return pending[uri];
    if (Date.now() < (failedUntil[uri] || 0) || Date.now() < quotaBlockedUntil) return null;
    if (!quotaOk()) return null;
    pending[uri] = (async () => {
      try {
        const list = await findVideos(track);
        const e = { list, idx: list.length ? 0 : -1, ts: Date.now() };
        const c2 = loadCache(); c2[uri] = e; saveCache(c2);
        return e;
      } catch (err) {
        console.warn("[music-video-bg]", err);
        failedUntil[uri] = Date.now() + 10 * 60e3;
        if (/yt 403/.test(String(err))) quotaBlockedUntil = Date.now() + 3 * 3600e3; // daily quota used up
        return null;
      } finally { delete pending[uri]; }
    })();
    return pending[uri];
  }
  function setIdx(uri, idx) { const c = loadCache(); if (c[uri]) { c[uri].idx = idx; c[uri].ts = Date.now(); saveCache(c); } }

  // Black bars burned into the clip: measured on YouTube's auto frames (25/50/75 %).
  async function measureLetterbox(id) {
    const fracs = [];
    for (const n of [1, 2, 3]) {
      try {
        let r = await fetch(`https://i.ytimg.com/vi/${id}/maxres${n}.jpg`), pad = 0;
        if (!r.ok) { r = await fetch(`https://i.ytimg.com/vi/${id}/sd${n}.jpg`); pad = 60; } // sd frames are 640x480 with 60px padding
        if (!r.ok) continue;
        const bmp = await createImageBitmap(await r.blob());
        const w = bmp.width, h = bmp.height;
        const cv = new OffscreenCanvas(w, h), g = cv.getContext("2d"); g.drawImage(bmp, 0, 0);
        const d = g.getImageData(0, 0, w, h).data;
        const lum = (y) => { let s = 0, k = 0; for (let x = 0; x < w; x += 4) { const i = (y * w + x) * 4; s += Math.max(d[i], d[i + 1], d[i + 2]); k++; } return s / k; };
        let top = pad; while (top < h * 0.3 && lum(top) < 16) top++;
        let bot = pad; while (bot < h * 0.3 && lum(h - 1 - bot) < 16) bot++;
        fracs.push(Math.max(0, Math.min(top, bot) - pad) / (h - 2 * pad));
      } catch {}
    }
    if (!fracs.length) return 0;
    const f = Math.min(...fracs); // a frame without bars wins: avoid cropping on dark scenes
    return f > 0.02 ? Math.min(f, 0.2) : 0;
  }

  // ---------- styles ----------
  // The clip lives inside Spicy's own CanvasStage, so it gets Spicy's fade masks and placement.
  const st = document.createElement("style");
  st.id = "music-video-bg-style";
  st.textContent = `
.mvbg-layer { position:absolute; inset:0; overflow:hidden; pointer-events:none; opacity:0; transition:opacity 1s ease; }
.mvbg-layer iframe { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); border:0; pointer-events:none; }
#SpicyLyricsPage.mvbg-active .CanvasStage { visibility:visible !important; display:block !important; }
#SpicyLyricsPage.mvbg-active:not(.CanvasImmersive) .CanvasStage { opacity:.75 !important; }
#SpicyLyricsPage.mvbg-active .mvbg-layer { opacity:1; }
#SpicyLyricsPage.mvbg-active .CanvasStageFrame > .CanvasLayer { opacity:0 !important; transition:opacity 1s ease; }
#SpicyLyricsPage.mvbg-forced .CanvasStage { z-index:1; }
#SpicyLyricsPage.mvbg-forced .spicy-dynamic-bg { display:block !important; visibility:visible !important; opacity:1 !important; }
#MusicVideoToggle svg { width:55%; height:55%; }
#MusicVideoToggle.mv-off { opacity:.45; }`;
  document.head.appendChild(st);

  // ---------- player state ----------
  let cur = null;
  let mountToken = 0;

  const mainPage = () => [...document.querySelectorAll("#SpicyLyricsPage")].find((p) => !p.closest(".CardBody") && p.getBoundingClientRect().width > 0);

  function post(func, args = []) {
    try { cur?.iframe?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" }), "*"); } catch {}
  }
  const expectedTime = () => (P.getProgress() || 0) / 1000;

  // Cover the stage, cropping burned-in black bars and YouTube's title/"more videos" strips.
  function sizeIframe() {
    if (!cur?.layer || !cur.iframe) return;
    const r = cur.layer.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const crop = Math.max(cur.lb || 0, 0.08);
    let h = r.height / (1 - 2 * crop), w = (h * 16) / 9;
    const minW = r.width / (1 - 2 * 0.04);
    if (w < minW) { w = minW; h = (w * 9) / 16; }
    const k = Math.max(1, w / 1920); // YouTube picks quality from the player size
    cur.iframe.style.width = Math.ceil(w / k) + "px";
    cur.iframe.style.height = Math.ceil(h / k) + "px";
    cur.iframe.style.transform = "translate(-50%,-50%) scale(" + k.toFixed(4) + ")";
  }

  // Tracks without a Spotify canvas use Spicy's cover layout, where its own background
  // paints over the canvas spot. While a clip shows, switch to the canvas layout.
  function setActive(on) {
    if (!cur) return;
    const p = cur.page;
    p.classList.toggle("mvbg-active", on);
    p.querySelectorAll(".CanvasStageFrame > .CanvasLayer video").forEach((v) => { if (on) { if (!v.paused) { v.pause(); v.dataset.mvbgPaused = "1"; } } else if (v.dataset.mvbgPaused) { delete v.dataset.mvbgPaused; v.play().catch(() => {}); } });
    if (on && !p.classList.contains("CanvasImmersive")) { p.classList.add("CanvasImmersive", "mvbg-forced"); }
    if (!on && p.classList.contains("mvbg-forced")) { p.classList.remove("CanvasImmersive", "mvbg-forced"); }
  }
  function unmount() {
    if (!cur) return;
    try { cur.ro?.disconnect(); } catch {}
    cur.layer?.remove();
    cur.page?.classList.remove("mvbg-active");
    if (cur.page?.classList.contains("mvbg-forced")) cur.page.classList.remove("CanvasImmersive", "mvbg-forced");
    cur = null;
  }

  // Resolves once the Spicy page shows lyric lines (skeleton gone), or after 2.5 s for
  // tracks without lyrics, and then waits for an idle moment (at most 1 s more).
  function lyricsSettled(page) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const ready = () => {
        const sk = page.querySelector(".LyricsSkeleton");
        const skVisible = sk && sk.offsetParent !== null && getComputedStyle(sk).opacity !== "0";
        return !skVisible && page.querySelector(".LyricsContainer .line");
      };
      const check = () => {
        if (ready() || Date.now() - t0 > 2500) {
          if (window.requestIdleCallback) requestIdleCallback(() => resolve(), { timeout: 1000 });
          else setTimeout(resolve, 0);
        } else setTimeout(check, 150);
      };
      check();
    });
  }

  let mountPending = 0; // token of a mount() that is waiting for the lyrics; the 2 s watchdog leaves it alone
  async function mount() {
    const token = ++mountToken;
    const page = mainPage();
    const track = P.data?.item;
    updateButton();
    if (!page || !track?.uri?.startsWith("spotify:track:") || !enabled) { unmount(); return; }
    if (cur && cur.uri === track.uri && cur.page === page && cur.layer?.isConnected) return;
    unmount();
    const entry = await getEntry(track);
    if (token !== mountToken) return;
    updateButton(entry);
    if (!entry || entry.idx < 0 || !entry.list[entry.idx]) return;
    // The YouTube player runs on the same main thread as Spicy. Let Spicy draw the
    // lyrics of the new track first, then start the iframe when the thread is idle.
    mountPending = token;
    try { await lyricsSettled(page); } finally { if (mountPending === token) mountPending = 0; }
    if (token !== mountToken) return;
    const pick = entry.list[entry.idx];
    const frame = page.querySelector(".CanvasStage .CanvasStageFrame");
    if (!frame) return;
    const layer = document.createElement("div");
    layer.className = "mvbg-layer";
    const iframe = document.createElement("iframe");
    const start = Math.floor(expectedTime() % Math.max(pick.dur || 1, 1));
    const params = new URLSearchParams({ autoplay: "1", mute: "1", controls: "0", disablekb: "1", fs: "0", iv_load_policy: "3", cc_load_policy: "0", modestbranding: "1", rel: "0", playsinline: "1", enablejsapi: "1", loop: "1", playlist: pick.id, start: String(start), origin: location.origin });
    iframe.src = "https://www.youtube-nocookie.com/embed/" + pick.id + "?" + params;
    iframe.allow = "autoplay; encrypted-media";
    iframe.setAttribute("tabindex", "-1");
    layer.appendChild(iframe);
    frame.appendChild(layer);
    cur = { uri: track.uri, page, layer, iframe, vid: pick.id, dur: pick.dur, lb: pick.lb, ready: false, info: {}, lastT: 0, lastTAt: 0, moveStart: 0 };
    const ro = new ResizeObserver(sizeIframe); ro.observe(layer); cur.ro = ro;
    sizeIframe();
    if (pick.lb === undefined) {
      measureLetterbox(pick.id).then((lb) => { patchItem(track.uri, pick.id, { lb }); if (cur?.vid === pick.id) { cur.lb = lb; sizeIframe(); } });
    }
    iframe.addEventListener("load", () => {
      const ping = () => { if (cur?.iframe === iframe) { try { iframe.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*"); } catch {} } };
      ping(); setTimeout(ping, 500); setTimeout(ping, 1500);
      setTimeout(() => { post("addEventListener", ["onStateChange"]); post("unloadModule", ["captions"]); post("unloadModule", ["cc"]); }, 600);
    });
  }

  // Messages from the YouTube player. The clip becomes visible only after the real
  // video (not a pre-roll ad) has been playing for a few seconds, so YouTube's own
  // start-up overlays have faded out by then.
  window.addEventListener("message", (ev) => {
    if (!cur || ev.source !== cur.iframe?.contentWindow) return;
    let d; try { d = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data; } catch { return; }
    if (!d) return;
    if (d.event === "infoDelivery" && d.info) {
      Object.assign(cur.info, d.info);
      if (!cur.ready) { cur.ready = true; post("mute"); post("unloadModule", ["captions"]); syncNow(true); }
    }
    if (d.event === "onStateChange" && typeof d.info === "number") cur.info.playerState = d.info;
    const i = cur.info, now = Date.now();
    if (typeof i.currentTime === "number" && i.currentTime !== cur.lastT) {
      if (!cur.lastTAt || now - cur.lastTAt > 4000) cur.moveStart = now;
      cur.lastT = i.currentTime; cur.lastTAt = now;
    }
    evalVisible();
  });

  function realVideoPlaying() {
    const i = cur?.info || {};
    const vidOk = !i.videoData || !i.videoData.video_id || i.videoData.video_id === cur.vid;
    const durOk = !cur.dur || !i.duration || Math.abs(i.duration - cur.dur) < 4;
    const now = Date.now();
    const moving = now - cur.lastTAt < 4000 && now - cur.moveStart > 2500;
    // Pre-roll ads report their own time under the clip's id and ignore seeks, so an
    // ad never lines up with the track position: require the clip to be in sync.
    const exp = expectedTime();
    const clipNow = (i.currentTime || 0) + Math.min((now - cur.lastTAt) / 1000, 1.5);
    const inSync = (cur.dur && exp > cur.dur - 2) || Math.abs(clipNow - exp) < 3.5;
    // Moving but out of sync for a while: YouTube is playing an ad. Say so once.
    if (moving && !inSync && P.isPlaying()) {
      cur.adSince = cur.adSince || now;
      if (!cur.adNotified && now - cur.adSince > 4000) { cur.adNotified = true; Spicetify.showNotification?.("Идёт реклама YouTube, клип появится после неё"); }
    } else if (inSync) cur.adSince = 0;
    return vidOk && durOk && i.playerState !== 0 && (i.currentTime || 0) > 0.2 && moving && inSync;
  }
  function evalVisible() {
    if (!cur || document.hidden) return;
    const shown = cur.page.classList.contains("mvbg-active");
    setActive(realVideoPlaying() || (shown && !P.isPlaying()));
  }

  function syncNow(force) {
    if (!cur?.ready || document.hidden) return; // hidden window: the engine pauses the clip anyway
    if (!P.isPlaying()) { post("pauseVideo"); return; }
    if (Date.now() - cur.lastTAt > 1500) post("playVideo");
    const exp = expectedTime();
    if (cur.dur && exp > cur.dur - 1) return; // past the clip's end: let it loop freely
    const now = (cur.info.currentTime || 0) + Math.min((Date.now() - cur.lastTAt) / 1000, 1.5);
    const sinceSeek = Date.now() - (cur.lastSeekAt || 0);
    // Re-sync well inside the 3.5 s "visible" window. It used to wait for a 4 s drift, so a clip
    // that settled 3.5-4 s behind (common after a mid-roll ad) was hidden for good and kept
    // reporting an ad.
    if ((force && sinceSeek > 1500) || (Math.abs(now - exp) > 1.5 && sinceSeek > 6000)) {
      cur.lastSeekAt = Date.now();
      post("seekTo", [exp + (cur.ready ? 0.8 : 0), true]); // small lead to absorb buffering
    }
  }

  // ---------- choosing a clip: menu ----------
  const fmtDur = (s) => s ? Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0") : "";
  const parseYtId = (txt) => {
    const t = (txt || "").trim();
    const m = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/.exec(t);
    return m ? m[1] : (/^[\w-]{11}$/.test(t) ? t : null);
  };

  function setEnabled(on) {
    enabled = on;
    localStorage.setItem(ENABLED_KEY, on ? "1" : "0");
  }
  function selectClip(uri, idx) {
    if (idx >= 0) setEnabled(true);
    setIdx(uri, idx);
    unmount();
    mount();
  }

  // Adds videos to the track's list (by id), returns how many were new.
  async function addVideos(uri, ids, mark) {
    if (!ids.length) return 0;
    const v = await yt("videos?part=snippet,contentDetails,status&id=" + ids.join(","));
    const c = loadCache();
    const e = c[uri] || (c[uri] = { list: [], idx: -1, ts: Date.now() });
    let added = 0;
    for (const it of v.items || []) {
      if (it.status?.embeddable === false || / - topic$/i.test(it.snippet.channelTitle || "")) continue;
      if (e.list.some((x) => x.id === it.id)) continue;
      e.list.push({ id: it.id, title: it.snippet.title, channel: it.snippet.channelTitle, dur: isoDur(it.contentDetails?.duration), sc: 0, src: mark });
      added++;
    }
    e.ts = Date.now();
    saveCache(c);
    return added;
  }

  async function searchMore(track) {
    if (!quotaOk()) throw new Error("Лимит поиска на сегодня исчерпан");
    const c = loadCache();
    const e = c[track.uri] || {};
    const base = ((track.artists?.[0]?.name || "") + " " + cleanTitle(track.name)).trim();
    const q = e.moreToken ? base : base + " music video";
    const s = await yt("search?part=snippet&type=video&videoEmbeddable=true&maxResults=15&q=" + encodeURIComponent(q) + (e.moreToken ? "&pageToken=" + e.moreToken : ""));
    const n = await addVideos(track.uri, (s.items || []).map((i) => i.id.videoId).filter(Boolean), "more");
    const c2 = loadCache(); if (c2[track.uri]) { c2[track.uri].moreToken = s.nextPageToken || ""; saveCache(c2); }
    return n;
  }

  async function addByLink(track, text) {
    const id = parseYtId(text);
    if (!id) throw new Error("Это не ссылка на YouTube");
    const before = loadCache()[track.uri]?.list || [];
    let idx = before.findIndex((x) => x.id === id);
    if (idx < 0) {
      const n = await addVideos(track.uri, [id], "link");
      if (!n) throw new Error("Это видео нельзя встроить или его нет");
      idx = loadCache()[track.uri].list.findIndex((x) => x.id === id);
    }
    return idx;
  }

  function openMenu() {
    const track = P.data?.item;
    if (!track?.uri) return;
    const root = document.createElement("div");
    root.className = "mvbg-menu";
    const render = (status) => {
      const e = loadCache()[track.uri] || { list: [], idx: -1 };
      root.innerHTML = "";
      const mk = (tag, cls, txt) => { const el = document.createElement(tag); if (cls) el.className = cls; if (txt != null) el.textContent = txt; return el; };
      const list = mk("div", "mvbg-list");
      const offSel = !enabled || e.idx < 0;
      const off = mk("button", "mvbg-item" + (offSel ? " sel" : ""));
      off.append(mk("div", "mvbg-thumb mvbg-thumb-off", "✕"), Object.assign(mk("div", "mvbg-meta"), { innerHTML: "" }));
      off.lastChild.append(mk("div", "mvbg-title", "Без клипа"), mk("div", "mvbg-sub", "обычный фон Spicy"));
      off.append(mk("span", "mvbg-act" + (offSel ? " on" : ""), offSel ? "✓ Сейчас" : "Выбрать"));
      off.onclick = (ev) => { ev.stopPropagation(); choose(-1, "Клип выключен, обычный фон Spicy"); };
      list.append(off);
      e.list.forEach((x, i) => {
        const isOn = enabled && i === e.idx;
        const b = mk("button", "mvbg-item" + (isOn ? " sel" : ""));
        const th = mk("div", "mvbg-thumb"); th.style.backgroundImage = `url(https://i.ytimg.com/vi/${x.id}/mqdefault.jpg)`;
        if (x.dur) th.append(mk("span", "mvbg-dur", fmtDur(x.dur)));
        const meta = mk("div", "mvbg-meta");
        meta.append(mk("div", "mvbg-title", x.title || x.id), mk("div", "mvbg-sub", (x.channel || "") + (x.src === "link" ? " · твоя ссылка" : x.src === "more" ? " · доп. поиск" : "")));
        b.append(th, meta, mk("span", "mvbg-act" + (isOn ? " on" : ""), isOn ? "✓ На фоне" : "Поставить"));
        b.onclick = (ev) => { ev.stopPropagation(); choose(i); };
        list.append(b);
      });
      const tools = mk("div", "mvbg-tools");
      const more = mk("button", "mvbg-btn", "Найти ещё варианты");
      more.onclick = async (ev) => {
        ev.stopPropagation();
        more.disabled = true; more.textContent = "Ищу…";
        try { const n = await searchMore(track); render(n ? `Добавлено: ${n}` : "Ничего нового не нашлось"); }
        catch (err) { render(String(err.message || err)); }
      };
      const row = mk("div", "mvbg-row");
      const inp = mk("input", "mvbg-input"); inp.placeholder = "Свой клип: вставь ссылку YouTube и нажми Enter";
      const go = mk("button", "mvbg-btn", "Добавить");
      const useLink = async () => {
        go.disabled = true;
        try { const i = await addByLink(track, inp.value); choose(i); }
        catch (err) { render(String(err.message || err)); }
      };
      go.onclick = (ev) => { ev.stopPropagation(); useLink(); };
      inp.addEventListener("keydown", (ev) => { ev.stopPropagation(); if (ev.key === "Enter") useLink(); });
      row.append(inp, go);
      tools.append(more, row);
      root.append(list, tools);
      if (status) root.append(mk("div", "mvbg-status", status));
    };
    // Close after the click has finished dispatching; re-rendering during the click made
    // the modal think the click landed outside and close with nothing applied.
    const choose = (idx, msg) => setTimeout(() => {
      selectClip(track.uri, idx);
      Spicetify.PopupModal.hide();
      Spicetify.showNotification?.(msg || "Клип выбран, появится через несколько секунд");
    }, 0);
    render();
    Spicetify.PopupModal.display({ title: "Клип на фоне: " + track.name, content: root, isLarge: true });
  }

  const ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 5h11a2 2 0 0 1 2 2v2.2l3.4-2.3A1 1 0 0 1 22 7.7v8.6a1 1 0 0 1-1.6.8L17 14.8V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/></svg>';
  function updateButton(entry) {
    const vc = mainPage()?.querySelector(".ViewControls");
    if (!vc) return;
    let b = vc.querySelector("#MusicVideoToggle");
    if (!b) {
      b = document.createElement("button");
      b.id = "MusicVideoToggle";
      b.className = "ViewControl";
      b.innerHTML = ICON;
      // Left click: clips on/off for all tracks. Right click: choose a clip for this track.
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        setEnabled(!enabled);
        unmount(); mount();
        Spicetify.showNotification?.(enabled ? "Клипы на фоне включены" : "Клипы на фоне выключены");
      });
      b.addEventListener("contextmenu", (ev) => { ev.preventDefault(); ev.stopPropagation(); openMenu(); });
      const ref = vc.querySelector("#LyricsManager") || vc.querySelector("#SettingsToggle");
      vc.insertBefore(b, ref && ref.parentElement === vc ? ref : null);
    }
    const e = entry || loadCache()[P.data?.item?.uri];
    const n = e?.list?.length || 0;
    const on = enabled && e && e.idx >= 0 && n > 0;
    b.classList.toggle("mv-off", !on);
    const hint = "\nПравый клик: выбрать другой клип";
    b.title = !enabled ? "Клипы на фоне выключены. Нажми, чтобы включить" + hint
      : (!e ? "Клип: ищу…" : on ? `Клип: ${e.list[e.idx].title}\nНажми, чтобы выключить клипы` : n ? "Для этого трека выбрано «Без клипа». Нажми, чтобы выключить клипы" : "Клип не найден. Нажми, чтобы выключить клипы") + hint;
  }

  const menuCss = document.createElement("style");
  menuCss.textContent = `
.mvbg-menu { display:flex; flex-direction:column; gap:14px; min-width:min(640px,80vw); }
.mvbg-list { display:flex; flex-direction:column; gap:6px; max-height:52vh; overflow-y:auto; padding-right:4px; }
.mvbg-item { display:flex; gap:12px; align-items:center; text-align:left; background:rgba(255,255,255,.04); border:1px solid transparent; border-radius:10px; padding:8px; color:inherit; cursor:pointer; transition:background .15s; }
.mvbg-item:hover { background:rgba(255,255,255,.09); }
.mvbg-item.sel { border-color:var(--spice-button, #1ed760); background:rgba(30,215,96,.10); }
.mvbg-thumb { position:relative; flex:none; width:128px; height:72px; border-radius:6px; background:#222 center/cover; display:grid; place-items:center; font-size:22px; color:rgba(255,255,255,.5); }
.mvbg-dur { position:absolute; right:4px; bottom:4px; font-size:11px; padding:1px 4px; border-radius:4px; background:rgba(0,0,0,.75); color:#fff; }
.mvbg-meta { min-width:0; flex:1; }
.mvbg-act { flex:none; margin-left:8px; padding:7px 14px; border-radius:999px; font-size:13px; font-weight:700; background:rgba(255,255,255,.1); white-space:nowrap; transition:background .15s; }
.mvbg-item:hover .mvbg-act:not(.on) { background:#fff; color:#000; }
.mvbg-act.on { background:transparent; color:var(--spice-button, #1ed760); }
.mvbg-title { font-weight:600; font-size:14px; line-height:1.3; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.mvbg-sub { font-size:12px; opacity:.65; margin-top:3px; }
.mvbg-tools { display:flex; flex-direction:column; gap:8px; }
.mvbg-row { display:flex; gap:8px; }
.mvbg-input { flex:1; min-width:0; background:rgba(255,255,255,.07); border:1px solid rgba(255,255,255,.12); border-radius:999px; padding:9px 14px; color:inherit; font-size:14px; outline:none; }
.mvbg-input:focus { border-color:rgba(255,255,255,.35); }
.mvbg-btn { background:rgba(255,255,255,.1); border:0; border-radius:999px; padding:9px 16px; color:inherit; font-weight:600; font-size:14px; cursor:pointer; white-space:nowrap; }
.mvbg-btn:hover:not(:disabled) { background:rgba(255,255,255,.18); }
.mvbg-btn:disabled { opacity:.5; cursor:default; }
.mvbg-status { font-size:13px; opacity:.8; }`;
  document.head.appendChild(menuCss);

  // ---------- wiring ----------
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !cur) return;
    cur.moveStart = Date.now(); cur.lastSeekAt = 0;
    post("playVideo"); syncNow(true);
  });
  P.addEventListener("songchange", () => { unmount(); setTimeout(mount, 300); });
  P.addEventListener("onplaypause", () => { syncNow(false); setTimeout(evalVisible, 600); });
  let lastProg = 0, lastProgAt = 0;
  P.addEventListener("onprogress", () => {
    const p = P.getProgress(), t = Date.now();
    if (lastProgAt && Math.abs((p - lastProg) - (t - lastProgAt)) > 2000) syncNow(true); // user seeked
    lastProg = p; lastProgAt = t;
  });
  setInterval(() => {
    const page = mainPage();
    if (!page) { if (cur) unmount(); return; }
    if (!page.querySelector("#MusicVideoToggle")) updateButton();
    if (!cur || cur.page !== page || !cur.layer.isConnected || cur.uri !== P.data?.item?.uri) { if (!mountPending) mount(); }
    else { syncNow(false); evalVisible(); }
  }, 2000);

  window.MusicVideoBg = { get state() { return cur && { uri: cur.uri, vid: cur.vid, dur: cur.dur, lb: cur.lb, info: cur.info, shown: cur.page.classList.contains("mvbg-active") }; }, cache: loadCache, remount: () => { unmount(); mount(); } };
})();
