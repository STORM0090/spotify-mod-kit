// Runs once: turns on Russian auto-translation in Spicy Lyric Translator.
// Later changes made in its own settings are kept.
(function () {
  const P = "spicy-lyric-translator:";
  if (localStorage.getItem("slt-defaults:v1")) return;
  localStorage.setItem(P + "target-language", "ru");
  localStorage.setItem(P + "overlay-mode", "interleaved");
  localStorage.setItem(P + "auto-translate", "true");
  localStorage.setItem(P + "translation-enabled", "true");
  localStorage.setItem("slt-defaults:v1", "1");
})();
