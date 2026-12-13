// Local fixes for Spicetify on Spotify 1.3.x.
// 1) Spicetify's class renaming reorders the card rules, so round cards (artists)
//    keep a square coloured background behind the round photo. Make the wrapper round too.
// 2) The translator's "connection indicator" dot pulses forever with an animated box-shadow.
//    That keeps Chromium rebuilding frames at full screen refresh (240 Hz here) and roughly
//    doubled the frame work on the lyrics page. The dot stays, only the pulse is removed.
(function () {
  const css = `
    .main-cardImage-imageWrapper:has(> * > img.main-cardImage-image[class*="GrixKggY7SwNQjHURBdU"]),
    .main-cardImage-imageWrapper:has(> img.main-cardImage-image[class*="GrixKggY7SwNQjHURBdU"]),
    .main-cardImage-imageWrapper.GrixKggY7SwNQjHURBdU {
      border-radius: 50% !important;
    }
    .slt-ci-dot, .slt-ci-dot * { animation: none !important; }
  `;
  const add = () => {
    if (document.getElementById("spotify-ui-fixes")) return;
    const s = document.createElement("style");
    s.id = "spotify-ui-fixes";
    s.textContent = css;
    document.head.appendChild(s);
  };
  document.head ? add() : document.addEventListener("DOMContentLoaded", add);
})();
