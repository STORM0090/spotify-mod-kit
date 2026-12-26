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

  // Black bars burned into the clip, as fractions of the clip's own picture: { y, x }.
  // Measured on YouTube's auto frames (25/50/75 %). Those are 16:9 or 4:3 pictures with the clip
  // fitted inside, so the clip's real aspect ratio is needed to tell padding from burned-in bars
  // (old clips are often 4:3 or 5:4 with a widescreen film inside).
  async function measureBars(id, ar) {
    const found = [];
    for (const n of [1, 2, 3]) {
      try {
        let r = await fetch(`https://i.ytimg.com/vi/${id}/maxres${n}.jpg`);
        if (!r.ok) r = await fetch(`https://i.ytimg.com/vi/${id}/sd${n}.jpg`);
        if (!r.ok) r = await fetch(`https://i.ytimg.com/vi/${id}/hq${n}.jpg`);
        if (!r.ok) continue;
        const bmp = await createImageBitmap(await r.blob());
        const w = bmp.width, h = bmp.height;
        const cv = new OffscreenCanvas(w, h), g = cv.getContext("2d"); g.drawImage(bmp, 0, 0);
        const d = g.getImageData(0, 0, w, h).data;
        const ph = Math.min(h, w / ar), pw = Math.min(w, h * ar); // the clip inside the frame
        const y0 = Math.ceil((h - ph) / 2), x0 = Math.ceil((w - pw) / 2);
        const px = (x, y) => { const i = (y * w + x) * 4; return Math.max(d[i], d[i + 1], d[i + 2]); };
        const row = (y) => { let t = 0, k = 0; for (let x = x0; x < w - x0; x += 4) { t += px(x, y); k++; } return t / k; };
        const col = (x) => { let t = 0, k = 0; for (let y = y0; y < h - y0; y += 4) { t += px(x, y); k++; } return t / k; };
        const run = (line, a, b, max) => { let i = 0; while (i < max && line(a + i) < 16 && line(b - i) < 16) i++; return i; };
        found.push([run(row, y0, h - 1 - y0, ph * 0.27) / ph, run(col, x0, w - 1 - x0, pw * 0.27) / pw]);
      } catch {}
    }
    // A frame without bars wins: a dark scene must not be cropped.
    const min = (k) => { const v = found.length ? Math.min(...found.map((b) => b[k])) : 0; return v > 0.012 ? +(v + 0.006).toFixed(4) : 0; };
    return { y: min(0), x: min(1) };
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
#SpicyLyricsPage.mvbg-active.mvbg-hold .mvbg-layer { opacity:0; transition-duration:.25s; }
#SpicyLyricsPage.mvbg-ad .mvbg-layer { opacity:0 !important; transition:none !important; }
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

  // Cover the stage. The player gets the clip's own shape (no padding from YouTube), then burned-in
  // black bars and a thin safety edge are cropped away.
  function sizeIframe() {
    if (!cur?.layer || !cur.iframe) return;
    const r = cur.layer.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const ar = cur.ar || 16 / 9;
    const cy = Math.max(cur.bars?.y || 0, 0.08), cx = Math.max(cur.bars?.x || 0, 0.04);
    const h = Math.max(r.height / (1 - 2 * cy), r.width / (1 - 2 * cx) / ar), w = h * ar;
    const k = Math.max(1, w / 1920, h / 1080); // YouTube picks quality from the player size
    cur.iframe.style.width = Math.ceil(w / k) + "px";
    cur.iframe.style.height = Math.ceil(h / k) + "px";
    cur.iframe.style.transform = "translate(-50%,-50%) scale(" + k.toFixed(4) + ")";
  }

  // The player reports where the picture sits inside it: that is the clip's real shape. At first it
  // reports the whole player (or an ad's shape), so keep comparing instead of trusting the first value.
  function learnShape() {
    const q = cur?.info?.videoContentRect;
    if (!q?.width || !q.height || cur.shapeBusy) return;
    const ar = Math.min(3, Math.max(0.4, q.width / q.height)), known = cur.ar || 16 / 9;
    const changed = Math.abs(ar / known - 1) > 0.015;
    if (!changed && cur.bars) return;
    if (changed && (cur.shapes = (cur.shapes || 0) + 1) > 5) return;
    const me = cur;
    if (changed) { cur.ar = ar; sizeIframe(); }
    cur.shapeBusy = true;
    const shape = cur.ar || known;
    measureBars(cur.vid, shape).catch(() => ({ y: 0, x: 0 })).then((bars) => {
      patchItem(me.uri, me.vid, { ar: +shape.toFixed(4), bars });
      me.bars = bars; me.shapeBusy = false;
      if (cur === me) { sizeIframe(); evalVisible(); }
    });
  }

  // Tracks without a Spotify canvas use Spicy's cover layout, where its own background
  // paints over the canvas spot. While a clip shows, switch to the canvas layout.
  // In that layout Spicy pins its button panel to the top corner in fullscreen, measured from the cover
  // spot ("--CanvasSquareTop" on the NowBar). It only measures while its own canvas plays, so without
  // this the panel hangs in the middle of the left side.
  function placePanel() {
    if (!cur?.page?.classList.contains("mvbg-forced")) return;
    const bar = cur.page.querySelector(".NowBar"), box = bar?.querySelector(".Header > .MediaBox");
    if (box) bar.style.setProperty("--CanvasSquareTop", Math.round(box.getBoundingClientRect().top - bar.getBoundingClientRect().top) + "px");
  }
  function dropForced(p) {
    if (!p?.classList.contains("mvbg-forced")) return;
    p.classList.remove("CanvasImmersive", "mvbg-forced");
    p.querySelector(".NowBar")?.style.removeProperty("--CanvasSquareTop");
  }
  function setActive(on) {
    if (!cur) return;
    const p = cur.page;
    p.classList.toggle("mvbg-active", on);
    p.querySelectorAll(".CanvasStageFrame > .CanvasLayer video").forEach((v) => { if (on) { if (!v.paused) { v.pause(); v.dataset.mvbgPaused = "1"; } } else if (v.dataset.mvbgPaused) { delete v.dataset.mvbgPaused; v.play().catch(() => {}); } });
    if (on && !p.classList.contains("CanvasImmersive")) { p.classList.add("CanvasImmersive", "mvbg-forced"); for (const t of [0, 350, 1000]) setTimeout(placePanel, t); }
    if (!on) dropForced(p);
  }
  function unmount() {
    if (!cur) return;
    try { cur.ro?.disconnect(); } catch {}
    cur.layer?.remove();
    clearTimeout(cur.cmdT); clearTimeout(cur.cleanT);
    cur.page?.classList.remove("mvbg-active", "mvbg-hold", "mvbg-ad");
    dropForced(cur.page);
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
    // No "loop"/"playlist" parameters: they add previous/next buttons to YouTube's overlay.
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
    const start = Math.floor(clipTarget(pick.dur));
    const params = new URLSearchParams({ autoplay: "1", mute: "1", controls: "0", disablekb: "1", fs: "0", iv_load_policy: "3", modestbranding: "1", rel: "0", playsinline: "1", enablejsapi: "1", start: String(start), origin: location.origin });
    iframe.src = "https://www.youtube-nocookie.com/embed/" + pick.id + "?" + params;
    iframe.allow = "autoplay; encrypted-media";
    iframe.setAttribute("tabindex", "-1");
    layer.appendChild(iframe);
    frame.appendChild(layer);
    cur = { uri: track.uri, page, layer, iframe, vid: pick.id, dur: pick.dur, ar: pick.ar, bars: pick.bars, ready: false, info: {}, lastT: 0, lastTAt: 0, moveStart: 0, rate: 1, lead: 0.8, seeks: 0, cleanAt: Date.now() + OVERLAY_MS };
    const ro = new ResizeObserver(() => { sizeIframe(); placePanel(); setTimeout(placePanel, 400); }); ro.observe(layer); cur.ro = ro;
    const bar = page.querySelector(".NowBar"); if (bar) ro.observe(bar);
    sizeIframe();
    iframe.addEventListener("load", () => {
      const ping = () => { if (cur?.iframe === iframe) { try { iframe.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*"); } catch {} } };
      ping(); setTimeout(ping, 500); setTimeout(ping, 1500);
      setTimeout(() => { for (const n of ["onStateChange", "onApiChange", "onAdStart", "onAdStateChange", "onAdEnd"]) post("addEventListener", [n]); noCaptions(); }, 600);
    });
  }

  // YouTube's embed paints its own play/pause buttons over the video for about 4 s after every start,
  // seek and re-buffering, and nothing in the embed API turns that off. So: keep those moments rare
  // (small drift is corrected with the playback speed, which causes no buffering) and fade the clip
  // out while they last. The page layout stays, only the video fades.
  const OVERLAY_MS = 4500;
  function hold(ms = OVERLAY_MS) {
    if (!cur) return;
    cur.cleanAt = Math.max(cur.cleanAt || 0, Date.now() + ms);
    clearTimeout(cur.cleanT); cur.cleanT = setTimeout(evalVisible, cur.cleanAt - Date.now() + 30);
    evalVisible();
  }

  // YouTube switches automatic captions on by itself for muted videos. "No track" sticks through
  // pauses and seeks; unloading the captions module does not.
  const noCaptions = () => post("setOption", ["captions", "track", {}]);

  // YouTube ads play inside the same player, under the clip's own id and title. The player says so
  // itself: ad events, and a progress bar with the ad's length instead of the clip's. Never guess from
  // the position alone: an ad that starts together with the song looks like a clip in sync.
  function checkAd() {
    const i = cur.info, p = i.progressState;
    const other = !!p?.duration && !!i.duration && Math.abs(p.duration - i.duration) > 3;
    const ad = !!cur.adEvent || other;
    if (ad === !!cur.ad) return;
    cur.ad = ad;
    clearTimeout(cur.adT);
    if (ad) {
      cur.page.classList.add("mvbg-ad");
      const me = cur;
      cur.adT = setTimeout(() => { if (cur === me && me.ad && !me.adNotified && P.isPlaying()) { me.adNotified = true; Spicetify.showNotification?.("Идёт реклама YouTube, клип появится после неё"); } }, 3000);
    } else {
      // Two ads often run back to back: stay hidden until the clip itself is up.
      hold(); cur.lastSeekAt = 0; cur.seeks = 0; cur.landing = 0; cur.moveStart = Date.now();
      cur.adT = setTimeout(() => { if (cur && !cur.ad) { cur.page.classList.remove("mvbg-ad"); syncNow(true); } }, 400);
    }
  }

  // Where the clip should be now. A clip clearly shorter than the song starts over before its end screen.
  function clipTarget(dur) {
    const e = expectedTime(), song = Number(P.data?.item?.duration?.milliseconds || P.data?.item?.metadata?.duration || 0) / 1000;
    return dur > 20 && e > dur - 3 && song - dur > 12 ? e % (dur - 3) : e;
  }
  function clipTime() {
    const i = cur.info, age = (Date.now() - cur.lastTAt) / 1000;
    return (i.currentTime || 0) + (cur.stalled || i.playerState === 2 || !cur.lastTAt ? 0 : Math.min(age, 1.5) * cur.rate);
  }

  window.addEventListener("message", (ev) => {
    if (!cur || ev.source !== cur.iframe?.contentWindow) return;
    let d; try { d = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data; } catch { return; }
    if (!d) return;
    if (d.event === "onApiChange") noCaptions();
    if (d.event === "onAdStart" || (d.event === "onAdStateChange" && d.info > 0)) cur.adEvent = true;
    if (d.event === "onAdEnd" || (d.event === "onAdStateChange" && d.info === 0)) cur.adEvent = false;
    const st0 = cur.info.playerState;
    if (d.event === "infoDelivery" && d.info) {
      Object.assign(cur.info, d.info);
      const p = d.info.progressState; // the clip's own seekable progress is back: the ad is over even if its end event got lost
      if (p?.allowSeeking && Math.abs(p.duration - cur.info.duration) < 1) cur.adEvent = false;
      if (!cur.ready) { cur.ready = true; post("mute"); noCaptions(); syncNow(true); }
    }
    if (d.event === "onStateChange" && typeof d.info === "number") cur.info.playerState = d.info;
    const i = cur.info, now = Date.now(), st = i.playerState;
    if (st !== st0) {
      cur.stalled = st === 3;
      if (st === 3 || (st === -1 && st0 === 1) || (st === 1 && (st0 === 2 || st0 === 3))) hold();
      if (st === 1) noCaptions();
    }
    checkAd();
    if (typeof i.currentTime === "number" && i.currentTime !== cur.lastT) {
      const jump = Math.abs(i.currentTime - cur.lastT - ((now - cur.lastTAt) / 1000) * cur.rate);
      if (!cur.lastTAt || now - cur.lastTAt > 4000) cur.moveStart = now;
      if (jump > 3 && now - (cur.lastSeekAt || 0) > 3000) { cur.lastSeekAt = 0; cur.seeks = 0; hold(); }
      cur.lastT = i.currentTime; cur.lastTAt = now;
    }
    evalVisible();
  });

  function realVideoPlaying() {
    const i = cur?.info || {};
    const vidOk = !i.videoData || !i.videoData.video_id || i.videoData.video_id === cur.vid;
    const durOk = !cur.dur || !i.duration || Math.abs(i.duration - cur.dur) < 4;
    const now = Date.now();
    const moving = now - cur.lastTAt < 1800 && now - cur.moveStart > 2500;
    const target = clipTarget(cur.dur);
    const inSync = Math.abs(clipTime() - target) < 3.5;
    const beforeEnd = !cur.dur || target < cur.dur - 1;
    const ok = !cur.ad && vidOk && durOk && i.playerState !== 0 && !cur.stalled && (i.currentTime || 0) > 0.2 && moving && inSync && beforeEnd;
    if (ok) learnShape();
    return ok && !cur.shapeBusy && now >= cur.cleanAt;
  }
  function evalVisible() {
    if (!cur || document.hidden) return;
    const c = cur.page.classList, shown = c.contains("mvbg-active");
    if (realVideoPlaying()) { cur.badSince = 0; c.remove("mvbg-hold"); if (!shown) setActive(true); return; }
    if (!shown) return;
    if (!P.isPlaying() && Date.now() >= cur.cleanAt) return; // paused: keep the frozen picture (or the faded state)
    c.add("mvbg-hold");
    if (!P.isPlaying()) { cur.badSince = 0; return; }
    cur.badSince = cur.badSince || Date.now();
    if (Date.now() - cur.badSince > 15000) { setActive(false); c.remove("mvbg-hold"); cur.badSince = 0; } // long gap (ads): back to Spicy's own layout
  }

  // Fades the clip out first, then runs the command that would bring YouTube's buttons up.
  function quietly(fn) {
    const me = cur; hold(OVERLAY_MS + 300);
    clearTimeout(cur.cmdT); cur.cmdT = setTimeout(() => { if (cur === me) fn(); }, 280);
  }
  function setRate(r) { if (cur.rate !== r) { cur.rate = r; post("setPlaybackRate", [r]); } }

  function syncNow(force) {
    if (!cur?.ready || document.hidden) return; // hidden window: the engine pauses the clip anyway
    const now = Date.now(), sinceSeek = now - (cur.lastSeekAt || 0);
    if (!P.isPlaying()) { if (cur.info.playerState !== 2) post("pauseVideo"); cur.wasPaused = true; return; }
    if (cur.ad) return; // ads ignore seeks
    const target = clipTarget(cur.dur), d = target - clipTime(), far = Math.abs(d);
    if (cur.dur && target > cur.dur - 1) return; // the clip is over, the song goes on for a moment
    const stuck = now - cur.lastTAt > 1500;
    if (cur.wasPaused || (stuck && now - (cur.lastPlayAt || 0) > 4000)) {
      cur.lastPlayAt = now;
      if (cur.wasPaused && far < 3) { cur.wasPaused = false; quietly(() => post("playVideo")); return; }
      if (!cur.wasPaused) post("playVideo");
    }
    // After a seek has settled, remember how late it landed and aim further ahead next time.
    if (cur.landing && now > cur.landing && !stuck) { cur.landing = 0; if (far < 4) cur.lead = Math.min(3, Math.max(0, cur.lead + d)); }
    if (far < 3 && !(force && far > 1.5)) {
      if (far < (cur.rate === 1 ? 0.35 : 0.12)) setRate(1); else setRate(1 + Math.sign(d) * (far > 1 ? 0.25 : 0.1));
      return;
    }
    // Far off: a real seek. Each one re-buffers, so back off when they do not help (slow network, ads).
    const wait = [5000, 8000, 15000, 30000, 60000][Math.min(cur.seeks, 4)];
    if (sinceSeek > 120000) cur.seeks = 0;
    if ((force && sinceSeek > 1500) || cur.wasPaused || sinceSeek > wait) {
      cur.wasPaused = false; cur.lastSeekAt = now; cur.seeks = force ? 0 : cur.seeks + 1; cur.landing = now + 2500;
      setRate(1);
      quietly(() => { post("seekTo", [clipTarget(cur.dur) + cur.lead, true]); post("playVideo"); });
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
    if (document.hidden || !cur || !P.isPlaying()) return;
    cur.moveStart = Date.now(); cur.lastSeekAt = 0; hold();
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
    else { if (P.isPlaying()) noCaptions(); syncNow(false); evalVisible(); }
  }, 2000);

  window.MusicVideoBg = { get state() { return cur && { uri: cur.uri, vid: cur.vid, dur: cur.dur, ar: cur.ar, bars: cur.bars, rate: cur.rate, lead: cur.lead, seeks: cur.seeks, ad: !!cur.ad, drift: +(clipTarget(cur.dur) - clipTime()).toFixed(2), info: cur.info, shown: cur.page.classList.contains("mvbg-active") && !cur.page.classList.contains("mvbg-hold") && !cur.ad }; }, cache: loadCache, remount: () => { unmount(); mount(); } };
})();
