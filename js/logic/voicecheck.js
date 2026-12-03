/* Voice answers: what a speech recogniser heard, turned into candidate answers for the normal answer checking.
   Nothing here judges anything. quiz.js runs each candidate through the same Check functions typed answers use, so a
   spoken answer is right or wrong for exactly the same reasons a typed one is (synonyms, blacklist, the "wrong kind of
   reading" notice, and so on). This file only deals with how speech differs from typing:
     meanings   "3" instead of "three", a leading "the" or "a", a full stop on the end.
     readings   a Japanese recogniser returns katakana, kana with spaces, or the word itself in kanji. The word itself
                counts as saying the word (vocabulary only: a kanji on its own has no single reading to say). */
(function (root) {
  'use strict';

  const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
    'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

  /** English for a whole number, as WaniKani writes its number meanings. 100 and up give both "hundred" and "one hundred". */
  function numberWords(n) {
    if (!Number.isInteger(n) || n < 0) return [];
    if (n < 20) return [ONES[n]];
    if (n < 100) return [TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '')];
    if (n === 100) return ['hundred', 'one hundred'];
    if (n === 1000) return ['thousand', 'one thousand'];
    if (n === 10000) return ['ten thousand'];
    return [];
  }

  /** "3" -> ["three"]; "1,000" -> ["thousand", "one thousand"]. Text without digits gives []. */
  function digitsToWords(text) {
    const s = String(text);
    if (!/\d/.test(s)) return [];
    const tokens = s.replace(/(\d),(?=\d{3}\b)/g, '$1').split(/(\b\d+\b)/);
    let outs = [''];
    tokens.forEach((t) => {
      if (/^\d+$/.test(t)) {
        const w = numberWords(Number(t));
        if (!w.length) { outs = outs.map((o) => o + t); return; }
        outs = [].concat(...w.map((x) => outs.map((o) => o + x)));
      } else {
        outs = outs.map((o) => o + t);
      }
    });
    return outs;
  }

  const tidy = (s) => String(s || '').replace(/[.,!?;:"“”]+/g, ' ').replace(/\s+/g, ' ').trim();
  const ARTICLE = /^(?:the|a|an)\s+/i;

  /** Candidate typed answers for a meaning question, best guess first. */
  function meaningCandidates(alts) {
    const out = [];
    const add = (s) => { s = tidy(s); if (s && !out.includes(s)) out.push(s); };
    (alts || []).forEach((a) => {
      const bare = tidy(a);
      add(bare);
      digitsToWords(bare).forEach(add);
      const noArticle = bare.replace(ARTICLE, '');
      if (noArticle !== bare) { add(noArticle); digitsToWords(noArticle).forEach(add); }
    });
    return out;
  }

  // Everything that can be part of a spoken reading, written down: hiragana, katakana and the long-vowel mark.
  const ALL_KANA = /^[\u3041-\u3096\u309d\u309e\u30a1-\u30fa\u30fc\u30fd\u30fe]+$/;
  // Spaces and the punctuation a recogniser adds. Applied to both sides when a word is compared with what was heard.
  const compact = (s) => String(s || '').normalize('NFKC').replace(/[\s。、．，.,!?！？「」『』・]+/g, '');

  /** Candidate typed answers for a reading question. `subject` is the item being asked. */
  function readingCandidates(subject, alts) {
    const out = [];
    const add = (s) => { if (s && !out.includes(s)) out.push(s); };
    const word = subject && subject.object === 'vocabulary' && subject.data ? compact(subject.data.characters) : '';
    const accepted = word ? (subject.data.readings || []).filter((r) => r.accepted_answer).map((r) => r.reading) : [];
    (alts || []).forEach((a) => {
      const t = compact(a);
      if (!t) return;
      if (ALL_KANA.test(t)) add(root.Kana.kataToHira(t));
      else if (word && t === word) accepted.forEach(add); // the recogniser wrote the word out: the word was said
    });
    return out;
  }

  /** The candidates for one question, in the order they should be tried. A reading looks at all of the recogniser's
      guesses (one of them is often the kana when the best one is kanji). A meaning only trusts its best guess: the
      others are often a near-sounding word ("tree", "three"), and taking one would pass a wrong answer. */
  function candidates(subject, kind, alts) {
    return kind === 'reading' ? readingCandidates(subject, alts) : meaningCandidates((alts || []).slice(0, 1));
  }

  /** What to show in the answer box for something heard that was not a match (so the person can see what was understood). */
  function display(kind, heard) {
    const t = String(heard || '').trim();
    if (kind !== 'reading') return tidy(t);
    const c = compact(t);
    return ALL_KANA.test(c) ? root.Kana.kataToHira(c) : t;
  }

  root.VoiceCheck = { candidates, meaningCandidates, readingCandidates, digitsToWords, numberWords, display };
})(typeof window !== 'undefined' ? window : globalThis);
