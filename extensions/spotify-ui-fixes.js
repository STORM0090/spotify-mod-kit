// Local fixes for Spicetify on Spotify 1.3.x.
// 1) Spicetify's class renaming reorders the card rules, so round cards (artists)
//    keep a square coloured background behind the round photo. Make the wrapper round too.
//    Plain class selectors only. An earlier version used
//    `.main-cardImage-imageWrapper:has(> * > img[class*="..."])`, and an attribute
//    selector on `class` inside :has() made Chromium re-match every card wrapper on ANY
//    class change in the window. Spicy flips word/line classes all the time, so each flip
//    cost a full-document style+layout pass (~150 ms) and lyrics stuttered after track changes.
//    The wrapper itself carries the circular class (renamed by Spicetify to
//    main-cardImage-circular, original hash GrixKggY7SwNQjHURBdU), so no :has() is needed.
// 2) The translator's "connection indicator" dot pulses forever with an animated box-shadow
//    (since SLT 2.3 as a "slt-ci-ring" animation on its ::after).
//    That keeps Chromium rebuilding frames at full screen refresh (240 Hz here) and roughly
//    doubled the frame work on the lyrics page. The dot stays, only the pulse is removed.
(function () {
  const css = `
    .main-cardImage-imageWrapper.main-cardImage-circular,
    .main-cardImage-imageWrapper.GrixKggY7SwNQjHURBdU {
      border-radius: 50% !important;
    }
    .slt-ci-dot, .slt-ci-dot::before, .slt-ci-dot::after, .slt-ci-dot * { animation: none !important; }
    /* 4) #main holds the whole app and always fills the window (its size comes from
       width/height 100%, not from its content). Every tooltip, menu or popup Spotify
       shows is inserted straight into <body>, which is a flex container, so each
       insertion re-laid out the entire app; tooltips read sizes 7-10 times while
       positioning, ~80 ms each: a 0.5-1 s freeze on hover. Size+layout containment
       makes #main a layout boundary. Its box and look stay exactly the same. */
    #main { contain: size layout; }
    /* 5) Toasts (Spicetify.showNotification, Spicy, translator, video backgrounds) are capped
       at 450 px and wrapped a word or two onto a second line. Allow up to 720 px. */
    .notistack-Snackbar .e-101111-legacy-box--elevated { max-width: min(720px, 90vw) !important; }
    /* 6) The translator puts a small dot after every translated line ("Cached · Google" on
       hover). Not wanted: hide it. */
    .slt-quality-indicator { display: none !important; }
    /* 7) Spotify keeps every cover image and every button on its own GPU layer all the time
       (will-change), and the covers' 0.25 s fade-in never ends (fill-mode: forwards). The home
       page alone has ~300 such layers, and Chromium re-sorted all of them on every frame of the
       lyrics animation: 12 ms per frame, ~45 FPS next to the lyrics card. Release the layer
       once the fade is over. The fade and the hover transitions still play (the browser makes a
       layer by itself while something is moving). Keep will-change on the carousels: it helps. */
    .main-image-image { will-change: auto !important; }
    .main-image-image.main-image-loaded { opacity: 1; animation-fill-mode: none !important; }
    #main button { will-change: auto !important; }
  `;
  const add = () => {
    if (document.getElementById("spotify-ui-fixes")) return;
    const s = document.createElement("style");
    s.id = "spotify-ui-fixes";
    s.textContent = css;
    document.head.appendChild(s);
  };
  document.head ? add() : document.addEventListener("DOMContentLoaded", add);

  // 3) Spotify's own now-playing-bar CSS has
  //      .HhJWIqCk_DWVpXI6k3zh:not(:has(.Q6F1xV8MLG392y6DrQvF)) { ...compact 32px button... }
  //    (the sleep timer button without its "time left" label). Chromium cannot invalidate
  //    :not(:has()) precisely, so EVERY node inserted anywhere in the window re-checked the
  //    whole document (~125 ms per insertion). Spicy inserts lyric lines on every track change
  //    and while scrolling, so lyrics stuttered for seconds. Replace the two rules with the same
  //    declarations keyed on a class, and keep that class in sync with a tiny observer that only
  //    watches the now playing bar for added/removed nodes.
  const BTN = "HhJWIqCk_DWVpXI6k3zh", LABEL = "Q6F1xV8MLG392y6DrQvF", MARK = "smk-has-label";
  const npbCss = `
    .${BTN}:not(.${MARK}) { justify-content: center; gap: 0px; width: 32px; min-width: 32px; padding-inline: 0px; }
    .${BTN}:not(.${MARK}) > :first-child { margin-inline: 0px; }
  `;
  const stripHasRules = () => {
    let removed = 0;
    for (const sheet of document.styleSheets) {
      if (!(sheet.href || "").includes("dwp-now-playing-bar")) continue;
      let rules; try { rules = sheet.cssRules; } catch { continue; }
      for (let i = rules.length - 1; i >= 0; i--) {
        const sel = rules[i].selectorText || "";
        if (sel.includes(BTN) && sel.includes(":not(:has(")) { sheet.deleteRule(i); removed++; }
      }
    }
    return removed;
  };
  const syncMarks = (root) => {
    for (const b of root.getElementsByClassName(BTN)) b.classList.toggle(MARK, !!b.getElementsByClassName(LABEL).length);
  };
  let done = false;
  const tryInstall = () => {
    if (done) return true;
    const bar = document.querySelector(".Root__now-playing-bar");
    if (!bar || !stripHasRules()) return false;
    const s = document.createElement("style");
    s.id = "spotify-ui-fixes-npb";
    s.textContent = npbCss;
    document.head.appendChild(s);
    syncMarks(bar);
    new MutationObserver(() => syncMarks(bar)).observe(bar, { childList: true, subtree: true });
    done = true;
    return true;
  };
  // The bar and its stylesheet appear a little after start; give up after 2 minutes.
  let tries = 0;
  const iv = setInterval(() => { if (tryInstall() || ++tries > 240) clearInterval(iv); }, 500);
})();

// 8) Sometimes Spotify started without Spicy Lyrics and every other mod. Spicetify registers a
//    "tell me when everything is loaded" callback, but Spotify's module loader only runs such
//    callbacks when one more file finishes loading. If everything was already loaded by then, the
//    callback never ran, Spicetify.Player.origin stayed empty and all mods waited forever, with no
//    error. Known upstream (spicetify/cli #4095, #4096, #4024), not fixed there as of 2.46.7.
//    Once Spotify's main view exists, ask the loader to run its waiting callbacks: calling O()
//    without arguments is what it does itself after each file. Does nothing on a normal start.
(function () {
  if (window.__smkStartRescue) return;
  const state = (window.__smkStartRescue = { flushed: 0, at: null });
  let tries = 0, waited = 0;
  const iv = setInterval(() => {
    if (window.Spicetify?.Player?.origin || ++tries > 240) return clearInterval(iv);
    if (!document.querySelector(".main-view-container") || ++waited < 3) return;
    try {
      const queue = window.rspackChunk || window.rspackChunkclient_web || window.webpackChunkclient_web;
      const loader = queue?.push([[Symbol()], {}, (r) => r]);
      if (typeof loader?.O !== "function") return;
      loader.O();
      if (!state.flushed++) {
        state.at = Math.round(performance.now());
        console.warn("[spotify-ui-fixes] Spicetify was stuck at start, resumed it");
      }
    } catch (e) {
      console.warn("[spotify-ui-fixes] start rescue", e);
    }
  }, 500);
})();
