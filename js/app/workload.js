/* KanjiLite – Workload guard: gathers the numbers for logic/guard.js and gates lessons.
   Part of the app: see js/app.js for the entry point. Shares what other files need through window.KL. */
(function (KL) {
  'use strict';
  const S = KL.S;
  const { $, go } = KL;

  // ---------- workload guard ----------
  // Warns when the lessons and reviews someone is piling up are more than they can keep up with (see logic/guard.js).

  /** Everything Guard.evaluate needs, from the saved copy of your data (no requests). hist and rs may still be null. */
  function guardContext(userId, level, hist, rs, frac) {
    const now = Date.now();
    const due = Local.reviewsDue().length;
    const week = now - 7 * 86400000;
    const today = Stats.dayKey(new Date(now));
    let apprentice = 0, lessons7 = 0, lessonsToday = 0;
    const items = []; // everything still to review, for the forecast of the days ahead (not just Apprentice)
    const pending = api.pending();
    const queued = new Set(pending.map((r) => r.assignment_id));
    Local.allAssignments().forEach((a) => {
      const d = a.data;
      if (d.hidden) return;
      if (d.srs_stage >= 1 && d.srs_stage <= 4) apprentice++;
      if (d.started_at && d.available_at && d.srs_stage >= 1 && d.srs_stage <= 8 && !queued.has(a.id)) items.push({ stage: d.srs_stage, at: Date.parse(d.available_at) });
      if (d.started_at) {
        const t = Date.parse(d.started_at);
        if (t >= week) { lessons7++; if (Stats.dayKey(new Date(t)) === today) lessonsToday++; }
      }
    });
    // Reviews answered here but not sent yet are not due any more, but they are not gone: each comes back at its next
    // stage. Leaving them out made the forecast too light whenever a session had just been finished.
    const byId = new Map(Local.allAssignments().map((x) => [x.id, x]));
    pending.forEach((r) => {
      const a = byId.get(r.assignment_id);
      const d = a && a.data;
      if (!d || d.hidden || !(d.srs_stage >= 1 && d.srs_stage <= 8)) return;
      const ns = KL.nextStage(d.srs_stage, (r.incorrect_meaning_answers || 0) + (r.incorrect_reading_answers || 0));
      const at = Date.parse(r.created_at);
      if (ns >= 1 && ns <= 8 && Number.isFinite(at)) items.push({ stage: ns, at: at + Guard.WAIT_H[ns] * Guard.HOUR });
    });
    return {
      now, due, next24: Math.max(0, Local.reviewsDueBy(now + 86400000) - due), apprentice, items, lessons7, lessonsToday,
      counts: Stats.dayCounts(hist), acc: rs ? Stats.accuracyOf(rs.rows) : null,
      plan: Plan.load(userId), pos: frac != null ? level + frac : null,
    };
  }

  /** Is everything warnings and counts are built from up to date: the saved WaniKani data and, when it is on, the synced plan
      and review counts? False while a returning visit is still catching up (see Local.settled and Sync.settled). */
  const settled = () => Local.settled() && (!window.Sync || Sync.settled());
  /** Resolves once settled() is true, or after `ms` whichever comes first. Resolves to settled(). */
  function whenSettled(ms) {
    return new Promise((resolve) => {
      if (settled()) return resolve(true);
      let off1 = () => {}, off2 = () => {}, timer = 0;
      const fin = () => { clearTimeout(timer); off1(); off2(); resolve(settled()); };
      const check = () => { if (settled()) fin(); };
      off1 = Local.subscribe(check);
      if (window.Sync && Sync.on) off2 = Sync.on(check);
      timer = setTimeout(fin, ms || 6000);
    });
  }

  /** The guard's verdict right now, from what is saved on this device. null until there is data. */
  async function guardNow() {
    const u = S.userCache ? S.userCache.u : null;
    if (!u || !Local.hasData()) return null;
    const [hist, rs] = await Promise.all([Stats.savedHistory().catch(() => null), Stats.savedReviewStats().catch(() => null)]);
    return Guard.evaluate(guardContext(u.id, u.level, hist, rs, S.lastFrac));
  }

  /** Before lessons (or another batch): if reviews are piled up, or today's safe amount is done, ask first.
      Only ever a prompt; "Start anyway" always works. Resolves true to carry on. */
  async function lessonsGate(another) {
    const p = Guard.prefs();
    if (!p.on || !p.gate) return true;
    let res = null;
    await whenSettled(6000); // don't warn about a pile that was cleared on another device
    try { res = await guardNow(); } catch (e) { return true; }
    if (!res) return true;
    const a = res.allowance, m = res.m;
    if (a.paused) {
      const ok = await UI.confirm({
        title: m.backlog ? 'Your reviews are piled up' : 'The coming days are already heavy',
        message: `${m.backlog ? `${m.due.toLocaleString()} reviews are due` : `About ${Math.round(m.weekAvg).toLocaleString()} reviews a day are already scheduled for the coming week`}${m.backlog && m.loadSev ? `, and the coming week is heavy too` : ''}. New lessons now add to the pile, and the pile is what makes people quit. ${m.due ? 'Work through what is due first' : 'Holding off for a few days lets it ease'}; the lessons will still be here.`,
        ok: 'Start lessons anyway', cancel: 'Reviews first',
      });
      if (!ok) go(m.due ? '#/reviews' : '#/');
      return ok;
    }
    if (another && a.allowed && a.done >= a.allowed) {
      const ok = await UI.confirm({
        title: 'That’s today’s safe amount',
        message: `You have started ${a.done} lessons today. ${a.eased ? 'With the reviews already scheduled for the coming days, that is about as many as fit comfortably.' : a.hasPlan ? 'That meets your plan’s daily goal.' : 'That is about what you can sustain.'} More now means more reviews over the next few days. It is fine to stop here and carry on tomorrow.`,
        ok: 'Do another batch', cancel: 'Stop for today',
      });
      if (!ok) go('#/');
      return ok;
    }
    return true;
  }

  Object.assign(KL, { guardContext, guardNow, lessonsGate, settled, whenSettled });
})(window.KL);
