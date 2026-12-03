/* Which vocabulary words are read differently from their kanji. Plain functions, no DOM and no network.

   A word's reading is compared with the readings of the kanji it is written with. The ones WaniKani teaches in the kanji
   lessons are the "taught" readings (the ones its kanji quiz accepts); the kanji's other on'yomi and kun'yomi are only
   met in vocabulary. Names (nanori) are ignored.
     regular    built only from taught readings (a trailing つ/く/ち/き/ふ may become っ, as in 学校 がっこう)
     new        built from the kanji's readings, but at least one is not taught in its lessons: 選ぶ (えら), 食べる (た),
                人 (ひと), 三人 (さんにん, にん)
     dakuten    built from them, but a kanji's first sound is voiced or half-voiced (手紙 てがみ, from かみ; 一本 いっぽん,
                from ほん; 大丈夫 だいじょうぶ, from ふ)
     different  can't be built from the kanji's readings at all (大人 おとな, 今日 きょう, 明日 あした, 一人 ひとり)
   Words with no kanji, or with a kanji that isn't known here, have no class. */
(function (root) {
  'use strict';

  const VERSION = 5; // bump when the rules change, so saved results are worked out again

  const hira = (s) => String(s || '').replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  // Marks that are part of how WaniKani writes a word but are never read aloud: the ～ of a prefix or suffix (～放題), ・, spaces.
  const isMark = (c) => /[\p{P}\p{S}\p{Z}]/u.test(c) && c !== '\u30fc'; // ー is a sound, not a mark
  // Only these can be part of a word's reading: kana (and ー), kanji, 々, and Latin letters or digits. Anything else
  // (marks, invisible characters, variation selectors) is not read aloud, so it is left out of the comparison.
  const isReadable = (c) => !isMark(c) && /[\u3041-\u3096\u309d\u309e\u30a1-\u30fa\u30fc-\u30ff\u3005\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaffA-Za-z0-9\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/.test(c);
  const isKanji = (c) => /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(c);

  // First sound of a reading after a voicing change: か->が, は->ば or ぱ. ち and つ also show up as じ and ず.
  const VOICED = {
    か: ['が'], き: ['ぎ'], く: ['ぐ'], け: ['げ'], こ: ['ご'],
    さ: ['ざ'], し: ['じ'], す: ['ず'], せ: ['ぜ'], そ: ['ぞ'],
    た: ['だ'], ち: ['ぢ', 'じ'], つ: ['づ', 'ず'], て: ['で'], と: ['ど'],
    は: ['ば', 'ぱ'], ひ: ['び', 'ぴ'], ふ: ['ぶ', 'ぷ'], へ: ['べ', 'ぺ'], ほ: ['ぼ', 'ぽ'],
  };
  const voiced = (r) => (VOICED[r[0]] || []).map((v) => v + r.slice(1));
  const geminated = (r) => (r.length >= 2 && 'つくちきふ'.includes(r[r.length - 1]) ? [r.slice(0, -1) + 'っ'] : []);

  /** The readings a kanji subject offers inside words: on'yomi and kun'yomi, with and without the okurigana part.
      taughtOnly: just the readings its lessons teach (the ones its quiz accepts; the primary one if none is marked). */
  function kanjiReadings(kanji, taughtOnly) {
    const list = ((kanji && kanji.data && kanji.data.readings) || []).filter((r) => r.type !== 'nanori');
    const taught = list.some((r) => r.accepted_answer) ? list.filter((r) => r.accepted_answer) : list.filter((r) => r.primary);
    const out = new Set();
    (taughtOnly ? taught : list).forEach((r) => {
      const full = hira(r.reading).replace(/-/g, '');
      const stem = full.split('.')[0];
      if (stem) out.add(stem);
      const joined = full.replace(/\./g, '');
      if (joined) out.add(joined);
    });
    return [...out];
  }

  /** Every form a kanji can take inside a word, with what kind of reading it is and whether its lessons teach it. */
  function kanjiForms(kanji) {
    const list = ((kanji && kanji.data && kanji.data.readings) || []).filter((r) => r.type !== 'nanori');
    const anyTaught = list.some((r) => r.accepted_answer);
    const out = [];
    list.forEach((r) => {
      const taught = anyTaught ? !!r.accepted_answer : !!r.primary;
      const full = hira(r.reading).replace(/-/g, '');
      const stem = full.split('.')[0];
      const joined = full.replace(/\./g, '');
      if (stem) out.push({ kana: stem, type: r.type, taught });
      if (joined && joined !== stem) out.push({ kana: joined, type: r.type, taught });
    });
    return out;
  }

  /* ---------- one engine for classify() and explain() ----------
     A word's reading is split in every possible way into the readings of its kanji (and its kana), then the best split is
     chosen. Both functions use these splits, so the class a word is practised under and the breakdown shown in its details
     can never disagree. */

  /** The word's characters turned into tokens: { kana, text } for kana, { char, forms, kanjiIndex } for a kanji.
      Returns { tokens } or { status: 'none' | 'unknown' } (no kanji, a kanji that is not at hand, or no reading). */
  function prepare(vocab, kanjiByChar) {
    const d = vocab && vocab.data;
    if (!d || !d.characters) return { status: 'unknown' };
    const chars = Array.from(d.characters).filter(isReadable);
    if (!chars.some(isKanji) && !chars.includes('\u3005')) return { status: 'none' };
    const seen = new Set();
    const readings = (d.readings || []).slice().sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0))
      .map((r) => hira(r.reading)).filter((r) => r && !seen.has(r) && seen.add(r));
    if (!readings.length) return { status: 'unknown' };
    const tokens = [];
    let prev = null;
    for (const c of chars) {
      if (isKanji(c)) {
        const k = kanjiByChar && kanjiByChar[c];
        if (!k) return { status: 'unknown' };
        prev = { char: c, forms: kanjiForms(k) };
        tokens.push(prev);
      } else if (c === '\u3005') {
        if (!prev) return { status: 'unknown' };
        tokens.push({ char: c, forms: prev.forms });
      } else {
        const last = tokens[tokens.length - 1];
        const h = hira(c);
        if (last && last.kana != null) { last.kana += h; last.text += c; } else tokens.push({ kana: h, text: c });
        prev = null;
      }
    }
    return { tokens, readings };
  }

  /** Every way `reading` can be built from the tokens (at most `cap`). A part is
      { text, kana, kind: 'kanji' | 'kana', type, taught, change, changes }; `changes` lists 'voiced' and/or 'small-tsu'. */
  function splits(tokens, reading, cap) {
    const out = [];
    const acc = [];
    const go = (ti, pos) => {
      if (out.length >= cap) return;
      if (ti === tokens.length) { if (pos === reading.length) out.push(acc.slice()); return; }
      const t = tokens[ti];
      if (t.kana != null) {
        if (!reading.startsWith(t.kana, pos)) return;
        acc.push({ text: t.text, kana: t.kana, kind: 'kana', type: undefined, taught: true, change: null, changes: [] });
        go(ti + 1, pos + t.kana.length);
        acc.pop();
        return;
      }
      const last = ti === tokens.length - 1;
      t.forms.forEach((f) => {
        // Unchanged first, then a shortened final sound (がく -> がっ), then a voiced first sound (かみ -> がみ), then both.
        const vs = [{ kana: f.kana, changes: [] }];
        if (!last) geminated(f.kana).forEach((g) => vs.push({ kana: g, changes: ['small-tsu'] }));
        if (pos > 0) vs.slice().forEach((v) => voiced(v.kana).forEach((x) => vs.push({ kana: x, changes: ['voiced'].concat(v.changes) })));
        const done = new Set();
        vs.forEach((v) => {
          if (!reading.startsWith(v.kana, pos)) return;
          const key = v.kana + '|' + f.type + '|' + f.taught; // the same sound from the same kind of reading is one way, not two
          if (done.has(key)) return;
          done.add(key);
          acc.push({ text: t.char, kana: v.kana, kind: 'kanji', type: f.type, taught: f.taught, change: v.changes[0] || null, changes: v.changes });
          go(ti + 1, pos + v.kana.length);
          acc.pop();
        });
      });
    };
    go(0, 0);
    return out;
  }

  const RANK = { regular: 0, new: 1, dakuten: 2, different: 3 };
  /** What kind of word this split makes: a voiced sound needs dakuten, a reading its kanji lesson doesn't teach is new. */
  function classOfSplit(parts) {
    if (parts.some((p) => p.changes && p.changes.includes('voiced'))) return 'dakuten';
    if (parts.some((p) => p.kind === 'kanji' && !p.taught)) return 'new';
    return 'regular';
  }

  /** Lower is better. Among splits of the same class: fewer untaught readings, fewer sound changes, then the kind of
      reading a word like this normally uses (on'yomi when kanji are joined, kun'yomi next to okurigana). */
  function scoreOf(parts, tokens) {
    const hasKana = tokens.some((t) => t.kana != null);
    const kanjiParts = parts.filter((p) => p.kind === 'kanji');
    const untaught = kanjiParts.filter((p) => !p.taught).length;
    const changes = parts.reduce((n, p) => n + (p.changes ? p.changes.length : 0), 0);
    const voices = parts.filter((p) => p.changes && p.changes.includes('voiced')).length;
    let odd = 0;
    if (kanjiParts.length > 1 && !hasKana) odd = kanjiParts.filter((p) => p.type === 'kunyomi').length;
    else if (hasKana) odd = kanjiParts.filter((p) => p.type === 'onyomi').length;
    return [RANK[classOfSplit(parts)], untaught, voices, changes, odd];
  }
  const better = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

  /** The best way to build one reading: { reading, cls, parts }, parts being null (cls 'different') when it cannot be built. */
  function analyze(prep, reading) {
    const all = splits(prep.tokens, reading, 400);
    if (!all.length) return { reading, cls: 'different', parts: null };
    let best = all[0], bs = scoreOf(all[0], prep.tokens);
    for (let i = 1; i < all.length; i++) { const sc = scoreOf(all[i], prep.tokens); if (better(sc, bs)) { best = all[i]; bs = sc; } }
    return { reading, cls: classOfSplit(best), parts: best };
  }

  /**
   * vocab: a vocabulary subject; kanjiByChar: { '人': kanji subject, ... } for the kanji it uses.
   * Returns 'regular', 'new', 'dakuten', 'different', 'none' (no kanji in the word) or 'unknown' (a kanji is missing from
   * kanjiByChar, or the word has no readings). When a word has several readings the most irregular one decides.
   */
  function classify(vocab, kanjiByChar) {
    const prep = prepare(vocab, kanjiByChar);
    if (!prep.tokens) return prep.status;
    let worst = 'regular';
    prep.readings.forEach((r) => { const c = analyze(prep, r).cls; if (RANK[c] > RANK[worst]) worst = c; });
    return worst;
  }

  /**
   * Take every reading of a word apart, kanji by kanji: 正義 せいぎ -> 正 せい, 義 ぎ. The word's own first (primary) reading
   * comes first. Returns null when the word has no kanji, a kanji is missing from kanjiByChar, or there is no reading.
   * Otherwise a list of { reading, cls, parts } where cls is as for classify() and parts is a list of
   *   { text, kana, kind: 'kanji' | 'kana', type: 'onyomi' | 'kunyomi' (kanji only), taught, change, changes }
   *   with change 'voiced' (rendaku: かみ -> がみ) or 'small-tsu' (がく -> がっ) when the kanji's reading is altered
   *   (changes lists both when both apply).
   *   parts is null when the word cannot be built from its kanji's readings (大人 おとな): it is read as a whole.
   * Of the ways to split a reading, the one that uses only taught readings, then only unchanged ones, is preferred.
   */
  function explainAll(vocab, kanjiByChar) {
    const prep = prepare(vocab, kanjiByChar);
    if (!prep.tokens) return null;
    return prep.readings.slice(0, 4).map((r) => analyze(prep, r));
  }

  /** The first reading of explainAll(), as { reading, cls, parts }, or null. Meant for the lesson on a word. */
  function explain(vocab, kanjiByChar) {
    const all = explainAll(vocab, kanjiByChar);
    return all ? all[0] : null;
  }

  root.Readings = { VERSION, classify, kanjiReadings, explain, explainAll };
})(window);
