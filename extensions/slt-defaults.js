// Spicy Lyric Translator: one-time defaults + a fix for mixed-language songs.
// Must load before the translator.

// 1) Runs once: turns on Russian auto-translation. Later changes made in its own settings are kept.
(function () {
  const P = "spicy-lyric-translator:";
  if (localStorage.getItem("slt-defaults:v1")) return;
  localStorage.setItem(P + "target-language", "ru");
  localStorage.setItem(P + "overlay-mode", "interleaved");
  localStorage.setItem(P + "auto-translate", "true");
  localStorage.setItem(P + "translation-enabled", "true");
  localStorage.setItem("slt-defaults:v1", "1");
})();

// 2) Songs that mix English with Korean/Japanese/Chinese. The translator can label such lines as
//    English (sl=en), and Google then returns the Asian part untouched: "줬잖아, crime signs" came
//    back as "줬잖아, признаки преступления", fully Korean lines were not translated at all, and
//    sometimes the Korean part was silently dropped ("새콤달콤 jelly" -> "желе").
//    Watch the Google requests: when the source language was wrong, every line with Asian script is
//    asked again with the right one; when it was right, only lines that came back untranslated.
(function () {
  if (window.__sltMixedFix) return;
  window.__sltMixedFix = true;

  const API = "https://translate.googleapis.com/translate_a/single";
  const P = "spicy-lyric-translator:";
  const PART = 12; // lines per repeated request
  const CJK = /[\u1100-\u11FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/g;
  const count = (s) => (String(s || "").match(CJK) || []).length;
  const cjkTarget = (lang) => /^(ko|ja|zh)\b/i.test(lang || "");
  const langOf = (line, song) =>
    /[\u1100-\u11FF\uAC00-\uD7AF]/.test(line) ? "ko" : /[\u3040-\u30FF]/.test(line) || /[\u3040-\u30FF]/.test(song) ? "ja" : "zh-CN";
  const textOf = (data) => (data?.[0] || []).map((s) => s?.[0] || "").join("");

  // Drop bad saved translations, so they are made again. First run: everything made from Asian
  // script before this fix. Later: only lines that stayed untranslated (e.g. a failed retry).
  try {
    const first = !localStorage.getItem("slt-mixed-fix:v1");
    const key = P + "translation-cache";
    const lines = JSON.parse(localStorage.getItem(key) || "{}");
    let changed = false;
    for (const k of Object.keys(lines)) {
      if (!cjkTarget(k) && (count(lines[k]?.translation) || (first && count(k)))) { delete lines[k]; changed = true; }
    }
    if (changed) localStorage.setItem(key, JSON.stringify(lines));
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith("slt-track-cache:")) continue;
      const e = JSON.parse(localStorage.getItem(k));
      // "edited" entries were corrected by hand: keep them
      if (Array.isArray(e?.lines) && !e.edited && !cjkTarget(e.targetLang) && (e.lines.some(count) || (first && e.sourceLines?.some(count)))) localStorage.removeItem(k);
    }
    localStorage.setItem("slt-mixed-fix:v1", "1");
  } catch (e) {
    console.warn("[SLT-mixed]", "cache", e);
  }

  const fetchOrig = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const res = await fetchOrig(input, init);
    try {
      const url = typeof input === "string" ? input : input?.url;
      if (!url || !url.startsWith(API) || !res.ok) return res;
      const ask = new URL(url).searchParams, q = ask.get("q") || "";
      if (!count(q) || cjkTarget(ask.get("tl"))) return res;
      const data = await res.clone().json();
      const sl = ask.get("sl") || "auto", wrong = !cjkTarget(sl === "auto" ? data[2] : sl);
      const src = q.split("\n"), out = textOf(data).split("\n");
      if (src.length !== out.length) return res;

      // The translator prefixes every line with a "[[SLT_BATCH_..]]" marker. Google translates long
      // marked batches noticeably worse, so ask with clean text, each distinct line once, in small
      // parts, and put the markers back afterwards.
      const split = (s) => { const m = s.match(/^(\[\[SLT_BATCH_[^\]]*\]\])?(.*)$/); return [m?.[1] || "", (m?.[2] ?? s).trim()]; };
      const groups = {};
      out.forEach((line, i) => {
        if (!count(src[i]) || !(wrong || count(line))) return;
        const text = split(src[i])[1];
        (groups[langOf(text, q)] ||= new Set()).add(text);
      });
      const answers = new Map(), jobs = [];
      for (const [lang, set] of Object.entries(groups)) {
        const all = [...set];
        for (let n = 0; n < all.length; n += PART) jobs.push([lang, all.slice(n, n + PART)]);
      }
      await Promise.all(jobs.map(async ([lang, part]) => {
        const u = new URL(url);
        u.searchParams.set("sl", lang);
        u.searchParams.set("q", part.join("\n"));
        const r = await fetchOrig(u.href, init).catch(() => null);
        if (!r?.ok) return;
        const again = textOf(await r.json()).split("\n");
        if (again.length === part.length) part.forEach((text, n) => answers.set(text, again[n].trim()));
      }));
      let fixed = 0;
      src.forEach((line, i) => {
        const [marker, text] = split(line), better = answers.get(text);
        if (better && (wrong ? count(better) <= count(out[i]) : count(better) < count(out[i]))) { out[i] = marker + better; fixed++; }
      });
      if (!fixed) return res;
      data[0] = [[out.join("\n"), q]];
      return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    } catch (e) {
      console.warn("[SLT-mixed]", e);
      return res;
    }
  };
})();
