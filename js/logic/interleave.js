/* Interleaving for Japanese study: radicals, kanji and vocabulary in one pile, with related items close together.
   Plain functions, no DOM and no network.

   Why (see https://www.tofugu.com/japanese/interleaving-japanese/): studying one kind of item at a time feels tidy but
   lets you answer on autopilot. Mixing similar-but-different things (a radical, then a kanji, then a word) keeps the
   brain switching gears, and putting items that can be connected near each other (a kanji, then a word written with
   it) makes the connections while the first item is still fresh.

   What counts as "connected" here, from the lists WaniKani gives every subject:
     - components:     a word's kanji, a kanji's radicals          (component_subject_ids)
     - amalgamations:  the kanji a radical is in, the words a kanji is in   (amalgamation_subject_ids)
   Two items are connected when one is a component of the other, or when they share any such neighbour: two words
   written with the same kanji (正義, 正解), two kanji built from the same radical, two radicals that make the same kanji.

   Items here are { subject } (a WaniKani subject object) plus anything else the caller keeps on them. */
(function (root) {
  'use strict';

  const TYPES = ['radical', 'kanji', 'vocabulary'];
  /** radical | kanji | vocabulary (kana-only words count as vocabulary). */
  const typeKey = (s) => (s.object === 'radical' ? 'radical' : s.object === 'kanji' ? 'kanji' : 'vocabulary');

  const linkCache = new WeakMap();
  /** Ids of everything this subject is directly tied to (its parts and what it is a part of). */
  function links(s) {
    let set = linkCache.get(s);
    if (!set) {
      const d = s.data || {};
      set = new Set([].concat(d.component_subject_ids || [], d.amalgamation_subject_ids || []));
      linkCache.set(s, set);
    }
    return set;
  }

  /** How strongly two subjects are connected: 0 none, otherwise 1 + (up to 2 shared neighbours). A direct
      parent/child tie counts as 3. */
  function strength(a, b) {
    if (!a || !b || a === b || a.id === b.id) return 0;
    const la = links(a), lb = links(b);
    if (la.has(b.id) || lb.has(a.id)) return 3;
    let shared = 0;
    const [small, big] = la.size <= lb.size ? [la, lb] : [lb, la];
    for (const id of small) { if (big.has(id)) { shared++; if (shared >= 2) break; } }
    return shared;
  }
  const connected = (a, b) => strength(a, b) > 0;

  /** Is `parent` built from `part` (a word from its kanji, a kanji from its radicals)? */
  const isPartOf = (part, parent) => !!(parent && part && ((parent.data.component_subject_ids || []).includes(part.id)));

  const level = (s) => (s.data && s.data.level) || 0;

  // ---------- lesson batches ----------
  /**
   * Take the next batch of lessons from a queue that is already in WaniKani's order (level, then radical, kanji, word).
   *
   * mode 'type'   the old way: the next `size` items in queue order.
   * mode 'mixed'  a mix of the three kinds, drawn from the front of the queue only (never more than one level ahead
   *               of the first item, and never more than a few batches deep), so that nothing that unlocks the next
   *               level waits long. No kind takes more than its fair share while another is available, and among
   *               candidates the ones connected to what is already chosen come first. The batch is then put in
   *               teaching order: kinds alternate, and related items are never far apart.
   *
   * opts.currentLevel (the learner's level) switches on backlog handling, as WaniKani does it: while lessons from an
   * earlier level are still waiting, the current level's own radicals and kanji are not stuck behind them. Up to half
   * of every batch (rounded up) is taken from the current level's radicals and kanji, so the level keeps moving, and
   * the rest comes from the backlog by the rules above (so old vocabulary and old kanji are still worked off). The
   * current level's part is in proportion to its share of the work (its radicals and kanji against the whole backlog),
   * at most half, so the level cannot run ahead of the backlog.
   * Without a backlog, or without currentLevel, nothing changes.
   *
   * Returns { batch, rest, mix: { radical, kanji, vocabulary }, pairs, fromCurrent } where pairs is how many items in
   * the batch are connected to another one in it, and fromCurrent how many were pulled forward from the current level
   * past a backlog (0 when there is none).
   */
  function composeBatch(queue, size, opts) {
    const mode = (opts && opts.mode) || 'mixed';
    const n = Math.max(1, size | 0);
    if (mode === 'type' || queue.length <= 1) return finish(queue, queue.slice(0, n));

    const first = level(queue[0].subject);
    const cur = opts && opts.currentLevel;
    const reach = Math.max(n * 4, 16);
    const windowItems = [];
    for (let i = 0; i < queue.length && windowItems.length < reach; i++) {
      if (level(queue[i].subject) > first + 1) break; // the queue is sorted by level, so nothing later qualifies
      windowItems.push(queue[i]);
    }

    // A backlog: lessons are still waiting from an earlier level, and the current level has radicals or kanji
    // unlocked. Those are what lets the level move on, so they are never left behind the old lessons.
    const reserve = cur != null && first < cur
      ? queue.filter((x) => typeKey(x.subject) !== 'vocabulary' && level(x.subject) === cur) : [];

    const chosen = [];
    const count = { radical: 0, kanji: 0, vocabulary: 0 };
    const taken = new Set();
    const add = (x) => { chosen.push(x); taken.add(x); count[typeKey(x.subject)]++; };
    const scoreOf = (x, idx) => {
      let conn = 0;
      for (const c of chosen) conn += strength(x.subject, c.subject);
      return Math.min(conn, 6) * 3 - idx * 0.35; // being earlier in the queue still matters
    };
    /** Add items from `pool` until `chosen` holds `target`; no kind takes more than `fair` while another is available. */
    const grow = (pool, target, fair) => {
      while (chosen.length < target && pool.some((x) => !taken.has(x))) {
        let best = null, bestScore = -Infinity, bestAny = null, bestAnyScore = -Infinity;
        pool.forEach((x, idx) => {
          if (taken.has(x)) return;
          const s = scoreOf(x, idx);
          if (s > bestAnyScore) { bestAny = x; bestAnyScore = s; }
          if (count[typeKey(x.subject)] < fair && s > bestScore) { best = x; bestScore = s; }
        });
        add(best || bestAny); // a kind that has run out of items does not leave the batch short
      }
    };

    let fromCurrent = 0;
    if (reserve.length) {
      // The current level's share of the batch is its share of the work: its radicals and kanji against everything
      // waiting from earlier levels. Half of every batch (as WaniKani does) would level you up faster than the backlog
      // can be cleared, since only the kanji gate a level while the backlog is mostly vocabulary. Sharing in proportion
      // makes the level and the backlog finish together. The share is rarely a whole number, so the fraction is settled
      // batch by batch with a fixed low-discrepancy sequence keyed on how many lessons are left (it changes every batch,
      // so nothing needs saving): over several batches the average comes out right, and the level never stands still
      // for long. Never more than half a batch.
      const old = queue.filter((x) => level(x.subject) < cur).length;
      const share = n * reserve.length / (reserve.length + old);
      const dither = (queue.length * 0.6180339887498949) % 1;
      const whole = Math.floor(share);
      const want = whole + (share - whole > dither ? 1 : 0);
      const quota = Math.min(reserve.length, Math.ceil(n / 2), want);
      const rk = ['radical', 'kanji'].filter((t) => reserve.some((x) => typeKey(x.subject) === t));
      grow(reserve, quota, Math.ceil(quota / rk.length));
      fromCurrent = chosen.length;
    } else {
      add(windowItems[0]);
    }
    // With a backlog, the current level's radicals and kanji come in only through their share above, not on their own
    // merits (they would otherwise be chosen again here and the level would run ahead of the backlog).
    const held = new Set(reserve);
    const pool = held.size ? windowItems.filter((x) => !held.has(x)) : windowItems;
    const kinds = TYPES.filter((t) => pool.some((x) => typeKey(x.subject) === t) || count[t]);
    grow(pool, n, kinds.length > 1 ? Math.ceil(n / kinds.length) : n);
    // Only items more than a level ahead are left (or, with a backlog, only the held-back ones): the batch is still
    // full, in queue order, the backlog's own lessons first.
    for (let i = 0; i < queue.length && chosen.length < n; i++) if (!taken.has(queue[i]) && !held.has(queue[i])) add(queue[i]);
    for (let i = 0; i < queue.length && chosen.length < n; i++) if (!taken.has(queue[i])) add(queue[i]);
    return finish(queue, order(chosen), fromCurrent);
  }

  function finish(queue, batch, fromCurrent) {
    const inBatch = new Set(batch);
    const mix = { radical: 0, kanji: 0, vocabulary: 0 };
    batch.forEach((x) => { mix[typeKey(x.subject)]++; });
    let pairs = 0;
    batch.forEach((x) => { if (batch.some((y) => y !== x && connected(x.subject, y.subject))) pairs++; });
    return { batch, rest: queue.filter((x) => !inBatch.has(x)), mix, pairs, fromCurrent: fromCurrent || 0 };
  }

  /** Teaching order: the kinds alternate (the kind with most items left goes next, so no two of a kind sit side by
      side unless there is no choice), and among the items of that kind the one connected to something just taught
      goes first, so related items are close without being in a block. Otherwise the queue's order is kept. */
  function order(items) {
    const left = items.slice();
    const out = [];
    while (left.length) {
      const prev = out[out.length - 1];
      const remaining = {};
      left.forEach((x) => { const t = typeKey(x.subject); remaining[t] = (remaining[t] || 0) + 1; });
      const kinds = Object.keys(remaining).sort((a, b) => remaining[b] - remaining[a] || left.findIndex((x) => typeKey(x.subject) === a) - left.findIndex((x) => typeKey(x.subject) === b));
      const kind = kinds.find((t) => !prev || t !== typeKey(prev.subject)) || kinds[0];
      const recent = out.slice(-3);
      let bi = -1, bs = -Infinity;
      left.forEach((x, i) => {
        if (typeKey(x.subject) !== kind) return;
        const s = (recent.some((r) => connected(x.subject, r.subject)) ? 1 : 0) - i * 0.01;
        if (s > bs) { bs = s; bi = i; }
      });
      out.push(left.splice(bi, 1)[0]);
    }
    return out;
  }

  // ---------- connections shown in a lesson ----------
  /** Other items in the batch connected to batch[i], strongest first. Returns indexes into `batch`. */
  function inBatchLinks(batch, i) {
    return batch.map((x, j) => ({ j, s: j === i ? 0 : strength(batch[i].subject, x.subject) }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.j - b.j).map((x) => x.j);
  }

  /**
   * Items you already know that this subject is connected to by a shared part: for a word, other words written with
   * its kanji; for a kanji, other kanji built from its radicals.
   * partsById: Map id -> subject for the subject's components. stageOf(id): the SRS stage (0 = not started) or null.
   * Returns [{ id, via }] best-known first, `via` being the shared kanji or radical's id. At most `max` in all.
   */
  function knownSiblingIds(s, partsById, stageOf, max) {
    if (s.object === 'radical') return [];
    const out = [];
    const seen = new Set([s.id]);
    (s.data.component_subject_ids || []).forEach((pid) => {
      const part = partsById.get(pid);
      if (!part) return;
      (part.data.amalgamation_subject_ids || []).forEach((id) => {
        if (seen.has(id)) return;
        const st = stageOf(id);
        if (st == null || st < 1) return;
        seen.add(id);
        out.push({ id, via: pid, stage: st });
      });
    });
    out.sort((a, b) => b.stage - a.stage || a.id - b.id);
    return out.slice(0, max == null ? 6 : max).map((x) => ({ id: x.id, via: x.via }));
  }

  // ---------- the lesson quiz ----------
  /**
   * Known items to ask about just before the new items that are built from them (a word's kanji, a kanji's radicals),
   * so the connection is made while the new item is fresh. Weakest first, because that is where it helps most.
   * batch: [{ subject }]. partsById: Map id -> subject. stageOf(id): SRS stage or null. max: most warm-ups in all.
   * Returns [{ subject, forIds: [ids of batch subjects it is part of] }].
   */
  function warmups(batch, partsById, stageOf, max) {
    const inBatch = new Set(batch.map((x) => x.subject.id));
    const byPart = new Map();
    batch.forEach((x) => {
      (x.subject.data.component_subject_ids || []).forEach((pid) => {
        const part = partsById.get(pid);
        if (!part || inBatch.has(pid)) return;
        const st = stageOf(pid);
        if (st == null || st < 1 || st > 8) return; // started and not burned
        if (!byPart.has(pid)) byPart.set(pid, { subject: part, stage: st, forIds: [] });
        byPart.get(pid).forIds.push(x.subject.id);
      });
    });
    return [...byPart.values()]
      .sort((a, b) => (b.forIds.length - a.forIds.length) || (a.stage - b.stage) || (a.subject.id - b.subject.id))
      .slice(0, Math.max(0, max | 0))
      .map((x) => ({ subject: x.subject, forIds: x.forIds }));
  }

  /** The quiz queue: the batch in a random order, each warm-up placed just before the first item that uses it. */
  function quizOrder(batch, warm, rnd) {
    const r = rnd || Math.random;
    const a = batch.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    const out = [];
    const placed = new Set();
    a.forEach((x) => {
      warm.forEach((w) => { if (!placed.has(w) && w.forIds.includes(x.subject.id)) { placed.add(w); out.push(w); } });
      out.push(x);
    });
    warm.forEach((w) => { if (!placed.has(w)) out.push(w); });
    return out;
  }

  /**
   * Which of the candidate quiz items to ask next, given the one just answered (prev, or null). Prefers a different
   * kind of item, then a connected one, and a word or kanji right after the part it is made of. A little randomness
   * keeps it from being predictable.
   *
   * A new item never comes before its warm-up: items may carry `warmFor` (ids of the lesson items a warm-up leads
   * into), and while a warm-up is still in `pool` (everything not finished, so it must include the items that are not
   * candidates yet) the items it leads into are not offered, however well they would score otherwise. Only when
   * nothing else is left is the rule given up, and then the warm-up itself comes back if it was the one just asked
   * (a wrong answer leaves it in play), rather than the new item.
   */
  function pick(candidates, prev, pool, rnd) {
    const r = rnd || Math.random;
    if (candidates.length <= 1 && !(prev && prev.warmFor)) return candidates[0];
    const waiting = (pool || candidates).filter((x) => x.warmFor && x.warmFor.length);
    const holds = (w, c) => w !== c && w.warmFor.includes(c.subject.id);
    const blocked = (c) => waiting.some((w) => holds(w, c));
    let open = candidates.filter((c) => !blocked(c));
    if (!open.length) {
      // Everything left is waiting on a warm-up. If that warm-up is the one just asked (it was answered wrong and is
      // still in play), ask it again now instead of letting the new item jump ahead of it.
      if (prev && waiting.includes(prev) && candidates.some((c) => holds(prev, c))) return prev;
      open = candidates;
    }
    let best = open[0], bs = -Infinity;
    open.forEach((c) => {
      let s = r() * 0.9;
      if (prev) {
        if (typeKey(c.subject) !== typeKey(prev.subject)) s += 2;
        if (connected(c.subject, prev.subject)) s += 1.2;
        if (isPartOf(prev.subject, c.subject)) s += 1.5; // the part, then what it builds
      }
      if (s > bs) { bs = s; best = c; }
    });
    return best;
  }

  /** "2 radicals, 2 kanji, 1 vocabulary word" for the header of a lesson batch. */
  function describeMix(mix) {
    const part = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : '');
    return [part(mix.radical, 'radical', 'radicals'), part(mix.kanji, 'kanji', 'kanji'), part(mix.vocabulary, 'vocabulary word', 'vocabulary words')]
      .filter(Boolean).join(', ');
  }

  root.Interleave = { typeKey, strength, connected, isPartOf, composeBatch, inBatchLinks, knownSiblingIds, warmups, quizOrder, pick, describeMix };
})(typeof window !== 'undefined' ? window : globalThis);
