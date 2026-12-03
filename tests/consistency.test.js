/* Tests for the reading breakdown, and for the review forecast and plan figures agreeing with each other.
   No dependencies. Run from the repo root:  node tests/consistency.test.js */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const store = {};
const ctx = { console, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } } };
ctx.window = ctx;
vm.createContext(ctx);
['js/logic/readings.js', 'js/data/stats.js', 'js/logic/plan.js', 'js/logic/guard.js'].forEach((f) => {
  try { vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f }); } catch (e) { console.error('could not load ' + f + ': ' + e.message); process.exit(1); }
});
const { Readings: R, Guard: G, Plan: P } = ctx;
const plain = (x) => JSON.parse(JSON.stringify(x));
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.error('FAIL ' + name + '\n' + e.stack); process.exitCode = 1; } };

let id = 1;
const rd = (reading, type, accepted) => ({ reading, type, primary: !!accepted, accepted_answer: !!accepted });
const k = (ch, readings) => ({ id: id++, object: 'kanji', data: { characters: ch, readings } });
const w = (ch, readings) => ({ id: id++, object: 'vocabulary', data: { characters: ch, readings: readings.map((r, i) => ({ reading: r, primary: i === 0, accepted_answer: true })) } });
const world = {
  人: k('人', [rd('じん', 'onyomi', true), rd('にん', 'onyomi', false), rd('ひと', 'kunyomi', false)]),
  気: k('気', [rd('き', 'onyomi', true), rd('け', 'onyomi', false)]),
  今: k('今', [rd('こん', 'onyomi', true), rd('いま', 'kunyomi', false)]),
  日: k('日', [rd('にち', 'onyomi', true), rd('じつ', 'onyomi', false), rd('ひ', 'kunyomi', false), rd('か', 'kunyomi', false)]),
  三: k('三', [rd('さん', 'onyomi', true), rd('み', 'kunyomi', false)]),
  本: k('本', [rd('ほん', 'onyomi', true), rd('もと', 'kunyomi', false)]),
  時: k('時', [rd('じ', 'onyomi', true), rd('とき', 'kunyomi', false)]),
  十: k('十', [rd('じゅう', 'onyomi', true), rd('じっ', 'onyomi', false), rd('じゅっ', 'onyomi', false), rd('とお', 'kunyomi', false)]),
  分: k('分', [rd('ふん', 'onyomi', true), rd('ぶん', 'onyomi', false), rd('ぷん', 'onyomi', false), rd('わ.ける', 'kunyomi', false)]),
};

test('explainAll: a word with two readings is explained once for each', () => {
  const all = R.explainAll(w('人気', ['にんき', 'ひとけ']), world);
  assert.equal(all.length, 2);
  assert.deepEqual(plain(all[0].parts.map((p) => [p.text, p.kana, p.type])), [['人', 'にん', 'onyomi'], ['気', 'き', 'onyomi']]);
  assert.deepEqual(plain(all[1].parts.map((p) => [p.text, p.kana, p.type])), [['人', 'ひと', 'kunyomi'], ['気', 'け', 'onyomi']]);
});

test('explain: still the first reading only', () => {
  assert.equal(R.explain(w('人気', ['にんき', 'ひとけ']), world).reading, 'にんき');
});

test('a combined small tsu and voiced sound is found, and both are marked', () => {
  const e = R.explain(w('十分', ['じゅっぷん']), world);
  assert.notEqual(e.parts, null);
  assert.deepEqual(plain(e.parts.map((p) => p.kana)), ['じゅっ', 'ぷん']);
});

test('the split that needs the fewest sound changes wins', () => {
  // 三本: ぼん is only reachable by voicing ほん, so it is dakuten and marked voiced.
  const e = R.explain(w('三本', ['さんぼん']), world);
  assert.equal(e.cls, 'dakuten');
  assert.equal(e.parts[1].change, 'voiced');
  // 今日 きょう cannot be built at all.
  assert.equal(R.explain(w('今日', ['きょう']), world).parts, null);
});

test('classify uses the same engine as explain for every reading', () => {
  const v = w('人気', ['にんき', 'ひとけ']);
  assert.equal(R.classify(v, world), 'new'); // ひとけ uses 人 ひと, which its lesson does not teach
  assert.equal(R.classify(w('今日', ['こんにち']), world), 'regular');
});

// ---------- forecast ----------
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const H = 3600 * 1000;
const items = [
  { stage: 1, at: NOW - 5 * H },   // overdue, due now
  { stage: 2, at: NOW + 3 * H },   // inside 24 hours
  { stage: 5, at: NOW + 30 * H },  // second day
  { stage: 8, at: NOW + 10 * 24 * H }, // beyond the week
];

test('forecast: sched is what is on the calendar, matching due now plus the next 24 hours', () => {
  const fc = G.forecast(items, NOW, 7, 0.85);
  assert.equal(fc.sched[0], 2);
  assert.equal(fc.sched[1], 1);
  assert.equal(fc.sched.reduce((a, b) => a + b, 0), 3);
});

test('forecast: the expected count is never below the scheduled one, and counts repeats', () => {
  const fc = G.forecast(items, NOW, 7, 0.85);
  assert.ok(fc.days[0] >= fc.sched[0]);
  assert.ok(fc.raw[0] > 2 * 1.15, 'the stage 1 item comes back within the day, so day 0 holds more than its first review');
});

test('Plan.loadOf: follows accuracy, so every screen can quote one figure', () => {
  const p = { start: NOW, end: NOW + 120 * 24 * H, lpd: 10, acc: 0.85, rpd: 1, rpk: 1 };
  const good = P.loadOf(p, 0.95), poor = P.loadOf(p, 0.7);
  assert.ok(poor.avg > good.avg && poor.peak > good.peak);
  assert.equal(P.loadOf(p, 0.85).avg, Math.round(P.reviewsPerDay(10, 120, 0.85)));
  const old = P.loadOf({ start: NOW, end: NOW + 100 * 24 * H, rpd: 80, rpk: 120 }, 0.9); // saved without lessons a day
  assert.deepEqual(plain([old.avg, old.peak, old.live]), [80, 120, false]);
});

test('the guard quotes the live plan load, not the one frozen when it was saved', () => {
  const plan = { target: 30, start: NOW, end: NOW + 200 * 24 * H, lpd: 20, rpd: 10, rpk: 12, acc: 0.85 };
  const res = G.evaluate({ now: NOW, due: 0, next24: 0, apprentice: 0, items: [], counts: {}, lessons7: 0, lessonsToday: 0, acc: 0.85, plan, pos: 12, prefs: { on: true, cap: 100, gate: true } });
  const warn = res.warnings.find((x) => x.id === 'plan');
  assert.ok(warn, 'a plan of 20 lessons a day is heavy against 100 reviews a day, whatever was saved');
  assert.ok(warn.text.includes(String(P.loadOf(plan, 0.85).peak.toLocaleString())));
});

console.log(`\n${passed} passed` + (process.exitCode ? ', some FAILED' : ''));
