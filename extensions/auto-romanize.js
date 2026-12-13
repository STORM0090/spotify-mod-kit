// Auto romanization for Spicy Lyrics (local addition).
// Spicy can show Latin pronunciation under each line (romaji, pinyin, Korean romanization),
// but it is one global switch. This turns it on by itself for songs whose lyrics contain
// Japanese, Chinese or Korean characters and off for everything else (Russian, Ukrainian,
// English...). If you flip the switch yourself on a song, that choice is kept for that song.
(function AutoRomanize() {
  if (window.__autoRomanize) return;
  window.__autoRomanize = true;

  const NEEDS = /[぀-ヿㇰ-ㇿ一-鿿㐀-䶿가-힯ᄀ-ᇿ]/;
  let decidedFor = ""; // track uri we already set the switch for
  let busy = false;

  function lyricsText() {
    const page = document.querySelector("#SpicyLyricsPage");
    const content = page?.querySelector(".LyricsContent, .SpicyLyricsScrollContainer");
    return content ? content.textContent || "" : "";
  }

  function switchState(btn) {
    const pressed = btn.getAttribute("aria-pressed");
    if (pressed === "true" || pressed === "false") return pressed === "true";
    try {
      return JSON.parse(localStorage.getItem("SL:settings") || "{}").romanization === true;
    } catch {
      return false;
    }
  }

  function check() {
    if (busy) return;
    const uri = window.Spicetify?.Player?.data?.item?.uri;
    if (!uri || uri === decidedFor) return;
    const text = lyricsText();
    if (text.trim().length < 20) return; // lyrics not rendered yet
    const btn = document.getElementById("RomanizationToggle");
    if (!btn) return;
    decidedFor = uri;
    const want = NEEDS.test(text);
    if (switchState(btn) !== want) {
      busy = true;
      btn.click();
      setTimeout(() => (busy = false), 1500);
    }
  }

  setInterval(check, 1000);
})();
