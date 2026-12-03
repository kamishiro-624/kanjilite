/* KanjiLite – The lessons view.
   Part of the app: see js/app.js for the entry point. Shares what other files need through window.KL. */
(function (KL) {
  'use strict';
  const S = KL.S;
  const { $, LESSON_CAP, TYPE_ORDER, TYPE_LABEL, app, dlg, empty, ensureLocal, esc, flushBg, glyph, guardNow, hero, lessonsGate, loading, makeItem, primaryMeaning, renderInfo, runQuiz, settings, tile, toast, typeClass } = KL;

  // ---------- lessons ----------
  async function lessonsView(my) {
    const stale = () => my !== S.routeSeq;
    loading('Loading lessons…');
    await ensureLocal();
    if (stale()) return;
    if (!KL.settled()) { loading('Catching up with WaniKani…'); await KL.whenSettled(6000); if (stale()) return; } // not a pile that was done elsewhere
    const all = Local.lessonsAvailable();
    if (!all.length) return empty('No lessons right now', 'New lessons unlock as you pass items in your reviews.');
    // If reviews are piled up, say so before adding to the pile (a prompt; "Start lessons anyway" always works).
    if (!(await lessonsGate(false))) return;
    if (stale()) return;

    const subs = await api.getSubjects(all.slice(0, LESSON_CAP).map((a) => a.data.subject_id));
    if (stale()) return;
    const items = all.filter((a) => subs.has(a.data.subject_id)).map((a) => makeItem(a, subs.get(a.data.subject_id)));
    items.sort((a, b) => a.subject.data.level - b.subject.data.level
      || TYPE_ORDER[a.subject.object] - TYPE_ORDER[b.subject.object]
      || (a.subject.data.lesson_position || 0) - (b.subject.data.lesson_position || 0));
    lessonBatch(items, my);
  }

  async function lessonBatch(remaining, my) {
    const stale = () => my !== S.routeSeq;
    const size = settings.lessonBatch;
    const mixed = settings.lessonOrder === 'mixed';
    // Interleaved: radicals, kanji and words in one batch, related items close together (js/logic/interleave.js).
    // By type: the next few items in WaniKani's order, as before.
    // With a backlog, the current level's radicals and kanji are still offered (see composeBatch), as WaniKani does.
    const curLevel = S.userCache && S.userCache.u ? S.userCache.u.level : undefined;
    const { batch, rest, mix, pairs, fromCurrent } = Interleave.composeBatch(remaining, size, { mode: settings.lessonOrder, currentLevel: curLevel });

    loading();
    const relIds = batch.flatMap((i) => i.subject.data.component_subject_ids || []);
    const related = await api.getSubjects(relIds).catch(() => new Map());
    if (stale()) return;

    // What you already know that these items connect to: other words with the same kanji, other kanji with the same
    // radical. The lessons you are about to start are not in it. Worked out from the saved copy; only subjects not
    // saved yet cost a request, and a failure just leaves the section out.
    const stageOf = (id) => { const a = Local.assignmentFor(id); return a && !a.data.hidden ? (a.data.srs_stage || 0) : null; };
    const knownIds = new Map(batch.map((i) => [i.subject.id, Interleave.knownSiblingIds(i.subject, related, stageOf, 6)]));
    const knownSubs = await api.getSubjects([...new Set([].concat(...knownIds.values()).map((x) => x.id))]).catch(() => new Map());
    if (stale()) return;

    let idx = 0;
    const seen = new Set([0]);
    const onKey = (e) => {
      if (dlg.open || /input|select|textarea/i.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
    };
    if (S.cleanup) S.cleanup();
    document.addEventListener('keydown', onKey);
    S.cleanup = () => document.removeEventListener('keydown', onKey);

    function step(d) {
      const n = idx + d;
      if (n < 0 || n >= batch.length) return;
      idx = n; seen.add(n); draw();
    }

    // The kanji or radical two items have in common, when it is one of the parts this batch looked up.
    function sharedPart(a, b) {
      const mine = a.data.component_subject_ids || [], theirs = new Set(b.data.component_subject_ids || []);
      const id = mine.find((x) => theirs.has(x));
      return id != null ? related.get(id) || null : null;
    }

    /** What is in this batch and why it is mixed. Shown on the first card only. */
    function mixNote() {
      const kinds = ['radical', 'kanji', 'vocabulary'].filter((t) => mix[t]).length;
      if (!mixed) return `<p class="muted lmix">${esc(Interleave.describeMix(mix))}, in WaniKani’s order.</p>`;
      const ahead = fromCurrent ? ` ${fromCurrent === 1 ? '1 is' : fromCurrent + ' are'} from level ${curLevel}, your current level, so it keeps moving, at the pace of your backlog, while older lessons are still waiting.` : '';
      const link = pairs ? ` ${pairs === batch.length ? 'They are' : pairs + ' of them are'} connected by a shared kanji or radical, so look for the link.` : '';
      return `<div class="lmix"><strong>${esc(Interleave.describeMix(mix))}</strong>
        <span class="muted">${kinds > 1 ? 'Mixed on purpose: switching between radicals, kanji and words keeps you thinking, and it is what makes them stick.' : 'Only one kind is unlocked right now, so this batch is not mixed.'}${ahead}${link}</span></div>`;
    }

    /** Items in this batch tied to the current one, and words or kanji you already know that share its kanji or radical. */
    function connectHTML(i) {
      const cur = batch[i].subject;
      let h = '';
      const near = Interleave.inBatchLinks(batch, i);
      if (near.length) {
        h += `<section class="lconn"><h3>Connects to this batch</h3><div class="lchips">${near.map((j) => {
          const o = batch[j].subject;
          const via = Interleave.isPartOf(o, cur) ? null : Interleave.isPartOf(cur, o) ? null : sharedPart(cur, o);
          const note = Interleave.isPartOf(o, cur) ? 'part of this' : Interleave.isPartOf(cur, o) ? 'uses this' : via ? 'shares' : 'related';
          return `<button type="button" class="lchip t-${typeClass(o.object)}" data-jump="${j}" title="${esc(TYPE_LABEL[o.object])}, ${esc(note)}">
            <span class="lg">${glyph(o)}</span><span class="lw">${esc(primaryMeaning(o))}</span>${via ? `<span class="lv">via ${glyph(via)}</span>` : ''}</button>`;
        }).join('')}</div></section>`;
      }
      const known = (knownIds.get(cur.id) || []).filter((x) => knownSubs.has(x.id));
      if (known.length) {
        const groups = new Map();
        known.forEach((x) => { if (!groups.has(x.via)) groups.set(x.via, []); groups.get(x.via).push(x.id); });
        const what = cur.object === 'vocabulary' ? 'Words you already know with' : 'Kanji you already know with';
        h += `<section class="lconn"><h3>You already know these</h3>${[...groups].map(([via, ids]) => {
          const part = related.get(via);
          return `<p class="muted lknown">${what} <span class="lpart">${part ? glyph(part) : ''}</span></p>
            <div class="tiles">${ids.map((id) => tile(knownSubs.get(id), Local.assignmentFor(id))).join('')}</div>`;
        }).join('')}</section>`;
      }
      return h;
    }

    function draw() {
      const cur = batch[idx].subject;
      const last = idx === batch.length - 1;
      const allSeen = seen.size === batch.length;
      app.innerHTML = `<div class="wrap">
        <div class="row between" style="margin-bottom:10px"><span class="muted">Lesson ${idx + 1} of ${batch.length}${rest.length ? `, ${rest.length} more after this batch` : ''}</span><a class="link" href="#/">Leave</a></div>
        <div class="ltabs">${batch.map((b, i) => `<button type="button" class="ltab t-${typeClass(b.subject.object)}${i === idx ? ' on' : seen.has(i) ? ' seen' : ''}" data-tab="${i}" aria-label="Item ${i + 1}, ${esc(TYPE_LABEL[b.subject.object])}">${glyph(b.subject)}</button>`).join('')}</div>
        ${idx === 0 ? mixNote() : ''}
        ${hero(cur)}
        ${connectHTML(idx)}
        <div class="info-body">${renderInfo(cur, related, { usedIn: false })}</div>
        <div class="lnav">
          <button class="btn ghost" id="l-prev" type="button"${idx === 0 ? ' disabled' : ''}>Back</button>
          ${last ? `<button class="btn" id="l-quiz" type="button"${allSeen ? '' : ' disabled'}>${allSeen ? 'Start quiz' : 'View every item first'}</button>`
            : '<button class="btn" id="l-next" type="button">Next</button>'}
        </div></div>`;
      window.scrollTo(0, 0);
      document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { idx = Number(b.dataset.tab); seen.add(idx); draw(); }; });
      document.querySelectorAll('[data-jump]').forEach((b) => { b.onclick = () => { idx = Number(b.dataset.jump); seen.add(idx); draw(); }; });
      $('#l-prev').onclick = () => step(-1);
      const nx = $('#l-next'); if (nx) nx.onclick = () => step(1);
      const q = $('#l-quiz'); if (q) q.onclick = startQuiz;
    }

    function startQuiz() {
      S.cleanup(); S.cleanup = null;
      // Known items the new ones are built from (a word's kanji, a kanji's radicals), asked just before the new item,
      // weakest first and only a few. They are practice like the rest: nothing about them is sent to WaniKani.
      const warm = !settings.lessonWarmup ? [] : Interleave.warmups(batch, related, stageOf, Math.max(1, Math.floor(batch.length / 3)))
        .map((w) => {
          const a = Local.assignmentFor(w.subject.id);
          if (!a) return null;
          const it = makeItem(a, w.subject);
          it.forIds = it.warmFor = w.forIds;
          return it;
        }).filter(Boolean);
      const quizItems = Interleave.quizOrder(batch.map((i) => makeItem(i.assignment, i.subject)), warm);
      runQuiz({
        items: quizItems,
        poolSize: quizItems.length,
        pick: mixed ? Interleave.pick : undefined, // a different kind of item next, related ones close together
        practice: true,
        quitMessage: 'Quit the quiz? These lessons will not be started.',
        onFinish: () => {
          // The items show as started straight away; telling WaniKani happens in the background.
          batch.forEach((i) => Local.markStarted(i.assignment.id, api.queueStart(i.assignment.id).started_at));
          if (stale()) { flushBg(); return; }
          app.innerHTML = `<div class="wrap center"><h1>Batch complete</h1>
            <p>${batch.length} item${batch.length === 1 ? '' : 's'} started. The first review comes in about four hours.</p>
            <p class="muted" id="sync">Saving to WaniKani…</p>
            <p class="muted" id="guard-note"></p>
            <div class="row" style="justify-content:center">
              ${rest.length ? `<button class="btn" id="nb" type="button">Next batch (${rest.length} left)</button>` : ''}
              <a class="btn ghost" href="#/">Back home</a></div></div>`;
          const nb = $('#nb'); if (nb) nb.onclick = async () => { if (await lessonsGate(true)) lessonBatch(rest, my); };
          // What these lessons add, and where that leaves today (the workload guard).
          if (Guard.prefs().on) {
            guardNow().then((res) => {
              if (!res) return;
              const el = $('#guard-note'); if (el) el.textContent = Guard.afterLessons(res, batch.length);
              const a = res.allowance;
              if (a.paused || (a.allowed && a.done >= a.allowed)) toast('That’s today’s safe amount of lessons. The rest can wait until tomorrow.', 6000);
            }).catch(() => {});
          }
          api.flushPending().then((n) => {
            const el = $('#sync');
            if (el) el.textContent = n ? 'Still waiting to send. It will retry automatically.' : 'Saved to WaniKani.';
          }).catch((e) => { const el = $('#sync'); if (el) { el.textContent = e.message + ' Your lessons are kept and will retry.'; el.classList.add('error'); } });
        },
      });
    }

    draw();
  }

  Object.assign(KL, { lessonBatch, lessonsView });
})(window.KL);
