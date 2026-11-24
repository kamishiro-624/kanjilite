/* Tests for the pure logic behind interleaved lessons: js/logic/interleave.js and Readings.explain.
   No dependencies. Run from the repo root:  node tests/interleave.test.js */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = { console };
ctx.window = ctx;
vm.createContext(ctx);
['js/logic/readings.js', 'js/logic/interleave.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f }));
const { Interleave: I, Readings: R } = ctx;

let nextId = 1;
const subj = (object, level, extra) => ({ id: nextId++, object, data: Object.assign({ level, characters: '?', component_subject_ids: [], amalgamation_subject_ids: [], readings: [], meanings: [] }, extra) });
const item = (s) => ({ subject: s });
// Arrays made inside the vm context have another Array prototype; compare plain copies.
const plain = (x) => JSON.parse(JSON.stringify(x));
const kinds = (list) => list.map((x) => I.typeKey(x.subject));
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.error('FAIL ' + name + '\n' + e.stack); process.exitCode = 1; } };

// A small WaniKani-shaped world. Radicals r1..r6, kanji k1..k5, words v1..v4 (level 4 words use already learned kanji).
const radicals = Array.from({ length: 6 }, () => subj('radical', 5));
const kanji = Array.from({ length: 5 }, () => subj('kanji', 5));
const words = Array.from({ length: 4 }, () => subj('vocabulary', 4));
// k1 and k2 are both made from radicals[0]; words[0] and words[1] both use a known kanji (id 9001).
kanji[0].data.component_subject_ids = [radicals[0].id]; kanji[1].data.component_subject_ids = [radicals[0].id, radicals[1].id];
radicals[0].data.amalgamation_subject_ids = [kanji[0].id, kanji[1].id]; radicals[1].data.amalgamation_subject_ids = [kanji[1].id];
words[0].data.component_subject_ids = [9001]; words[1].data.component_subject_ids = [9001, 9002]; words[2].data.component_subject_ids = [9003];
// WaniKani's queue order: level, then radical, kanji, word.
const queue = [].concat(words, radicals, kanji).sort((a, b) => a.data.level - b.data.level || ['radical', 'kanji', 'vocabulary'].indexOf(a.object) - ['radical', 'kanji', 'vocabulary'].indexOf(b.object)).map(item);

test('strength: parent/child, shared neighbour, unrelated', () => {
  assert.equal(I.strength(kanji[0], radicals[0]), 3);          // radical is part of the kanji
  assert.equal(I.strength(kanji[0], kanji[1]), 1);             // share a radical
  assert.equal(I.strength(words[0], words[1]), 1);             // share a kanji
  assert.equal(I.strength(words[0], words[2]), 0);
  assert.equal(I.strength(words[0], words[0]), 0);
});

test('type mode takes the next items in queue order, unchanged', () => {
  const r = I.composeBatch(queue, 5, { mode: 'type' });
  assert.deepEqual(r.batch, queue.slice(0, 5));
  assert.equal(r.rest.length, queue.length - 5);
});

test('mixed mode mixes the kinds and loses nothing', () => {
  const r = I.composeBatch(queue, 5, { mode: 'mixed' });
  assert.equal(r.batch.length, 5);
  assert.equal(new Set(r.batch).size, 5);
  assert.equal(r.batch.length + r.rest.length, queue.length);
  assert.ok(r.mix.radical >= 1 && r.mix.kanji >= 1 && r.mix.vocabulary >= 1, JSON.stringify(r.mix));
  assert.ok(Math.max(r.mix.radical, r.mix.kanji, r.mix.vocabulary) <= 2, 'no kind takes more than its share: ' + JSON.stringify(r.mix));
});

test('teaching order does not put the same kind side by side when it can be avoided', () => {
  [3, 5, 7, 10].forEach((n) => {
    const r = I.composeBatch(queue, n, { mode: 'mixed' });
    const k = kinds(r.batch);
    for (let i = 1; i < k.length; i++) assert.notEqual(k[i], k[i - 1], `size ${n}: ${k.join(',')}`);
  });
});

test('a batch is full even when one kind runs out', () => {
  const onlyRadicalsAndOneWord = [item(words[0])].concat(radicals.map(item));
  const r = I.composeBatch(onlyRadicalsAndOneWord, 5, { mode: 'mixed' });
  assert.equal(r.batch.length, 5);
});

test('a single kind keeps queue order but pulls in items that share a radical', () => {
  const ks = Array.from({ length: 8 }, () => subj('kanji', 7));
  const rad = subj('radical', 1);
  ks[0].data.component_subject_ids = [rad.id]; ks[5].data.component_subject_ids = [rad.id]; ks[6].data.component_subject_ids = [rad.id];
  const r = I.composeBatch(ks.map(item), 3, { mode: 'mixed' });
  assert.deepEqual(plain(r.batch.map((x) => x.subject.id).sort()), plain([ks[0].id, ks[5].id, ks[6].id].sort()));
  assert.equal(r.pairs, 3);
});

test('never reaches more than one level past the front of the queue, unless nothing else is left', () => {
  const near = [].concat(
    Array.from({ length: 6 }, () => item(subj('radical', 3))), Array.from({ length: 6 }, () => item(subj('kanji', 3))),
    Array.from({ length: 6 }, () => item(subj('vocabulary', 4))));
  const far = Array.from({ length: 6 }, () => item(subj('kanji', 9)));
  const r = I.composeBatch(near.concat(far), 7, { mode: 'mixed' });
  assert.ok(r.batch.every((x) => x.subject.data.level <= 4));
  const short = [item(subj('kanji', 3)), item(subj('radical', 3)), item(subj('kanji', 9)), item(subj('vocabulary', 9))];
  assert.equal(I.composeBatch(short, 4, { mode: 'mixed' }).batch.length, 4);
});

// A backlog: vocabulary (and some kanji) are still waiting from level 4, and level 5 has unlocked its radicals and kanji.
const backlogQueue = () => [].concat(
  Array.from({ length: 4 }, () => item(subj('kanji', 4))),
  Array.from({ length: 60 }, () => item(subj('vocabulary', 4))),
  Array.from({ length: 5 }, () => item(subj('radical', 5))),
  Array.from({ length: 5 }, () => item(subj('kanji', 5))));

test('backlog: the current level moves in proportion to its share of the work, so it cannot outrun the backlog', () => {
  const q = backlogQueue(); // 64 lessons waiting from level 4, 10 radicals and kanji on level 5
  [3, 5, 10].forEach((n) => {
    const r = I.composeBatch(q, n, { mode: 'mixed', currentLevel: 5 });
    const cur = r.batch.filter((x) => x.subject.data.level === 5 && I.typeKey(x.subject) !== 'vocabulary');
    assert.equal(r.batch.length, n);
    assert.ok(cur.length <= Math.ceil(n * 10 / 74), 'n=' + n + ' took ' + cur.length + ' from the current level');
    assert.equal(r.fromCurrent, cur.length);
    assert.equal(r.batch.length + r.rest.length, q.length);
    assert.ok(r.batch.some((x) => x.subject.data.level === 4), 'the backlog is still worked off');
  });
  // The share never goes past half a batch.
  const small = [].concat(Array.from({ length: 2 }, () => item(subj('vocabulary', 4))), Array.from({ length: 8 }, () => item(subj('kanji', 5))));
  for (let t = 0; t < 5; t++) assert.ok(I.composeBatch(small.slice(t % 2), 6, { mode: 'mixed', currentLevel: 5 }).fromCurrent <= 3);
});

// Do the lessons batch by batch, as someone who always takes the next batch would.
function drain(q, n, opts) {
  const log = [];
  let guard = 0;
  while (q.length && guard++ < 500) {
    const hard = (x) => x.subject.data.level === 5 && I.typeKey(x.subject) !== 'vocabulary';
    const old = q.filter((x) => x.subject.data.level === 4).length;
    const hardBefore = q.filter(hard).length;
    q = I.composeBatch(q, n, opts).rest;
    log.push({ hard: q.filter(hard).length, old: q.filter((x) => x.subject.data.level === 4).length, hardBefore, oldBefore: old });
  }
  return log;
}

test('backlog: the level and the backlog run out at about the same time, for any batch size', () => {
  [3, 5, 10].forEach((n) => {
    const log = drain(backlogQueue(), n, { mode: 'mixed', currentLevel: 5 });
    const levelDone = log.findIndex((x) => x.hard === 0);
    assert.ok(levelDone >= 0, 'n=' + n + ': the level does get its lessons');
    const left = log[levelDone].old;
    assert.ok(left <= 0.2 * 64, 'n=' + n + ': level done with ' + left + ' of the 64 backlog lessons left');
    // It also moves from the start: the level is never frozen for a long stretch.
    let still = 0, worst = 0;
    log.forEach((x, i) => { if (i && x.hard === log[i - 1].hard && x.hard > 0) { still++; worst = Math.max(worst, still); } else still = 0; });
    assert.ok(worst <= 6, 'n=' + n + ': the level stood still for ' + worst + ' batches in a row');
  });
});

test('backlog: a huge backlog slows the level instead of letting it race ahead, but never freezes it', () => {
  const big = () => [].concat(Array.from({ length: 150 }, () => item(subj('vocabulary', 4))), Array.from({ length: 6 }, () => item(subj('kanji', 5))));
  let q = big(), batches = 0, fromCur = 0;
  while (q.some((x) => x.subject.data.level === 5) && batches < 100) {
    const r = I.composeBatch(q, 5, { mode: 'mixed', currentLevel: 5 });
    fromCur += r.fromCurrent; q = r.rest; batches++;
  }
  assert.ok(q.some((x) => x.subject.data.level === 5) === false, 'the level does finish');
  assert.ok(batches >= 20, 'with 150 lessons waiting the level took ' + batches + ' batches (taking half of each would be 2)');
  assert.ok(q.length <= 0.25 * 150, 'the backlog is nearly gone when the level is done: ' + q.length + ' of 150 left');
});

test('backlog: both radicals and kanji of the current level are offered', () => {
  const q = [].concat(Array.from({ length: 8 }, () => item(subj('vocabulary', 4))), Array.from({ length: 5 }, () => item(subj('radical', 5))), Array.from({ length: 5 }, () => item(subj('kanji', 5))));
  const r = I.composeBatch(q, 6, { mode: 'mixed', currentLevel: 5 });
  const cur = r.batch.filter((x) => x.subject.data.level === 5);
  assert.ok(cur.some((x) => x.subject.object === 'radical') && cur.some((x) => x.subject.object === 'kanji'));
});

test('backlog: with fewer current-level items than the share, the rest of the batch is the backlog', () => {
  const q = [].concat(Array.from({ length: 12 }, () => item(subj('vocabulary', 4))), [item(subj('radical', 5))]);
  const r = I.composeBatch(q, 6, { mode: 'mixed', currentLevel: 5 });
  assert.equal(r.batch.length, 6);
  assert.equal(r.fromCurrent, 1);
  assert.ok(r.batch.some((x) => x.subject.object === 'radical'));
});

test('no backlog, or no currentLevel: nothing is pulled forward', () => {
  const q = backlogQueue();
  assert.equal(I.composeBatch(q, 5, { mode: 'mixed' }).fromCurrent, 0);
  const now = [].concat(Array.from({ length: 5 }, () => item(subj('radical', 5))), Array.from({ length: 5 }, () => item(subj('kanji', 5))), Array.from({ length: 5 }, () => item(subj('vocabulary', 5))));
  assert.equal(I.composeBatch(now, 5, { mode: 'mixed', currentLevel: 5 }).fromCurrent, 0);
});

test('backlog: vocabulary from the current level is not reserved, only radicals and kanji', () => {
  const q = [].concat(Array.from({ length: 20 }, () => item(subj('vocabulary', 4))), Array.from({ length: 10 }, () => item(subj('vocabulary', 5))));
  assert.equal(I.composeBatch(q, 5, { mode: 'mixed', currentLevel: 5 }).fromCurrent, 0);
});

test('an empty-ish queue is fine', () => {
  assert.equal(I.composeBatch([], 5).batch.length, 0);
  assert.equal(I.composeBatch([queue[0]], 5).batch.length, 1);
});

test('inBatchLinks lists related items, strongest first', () => {
  const b = [item(kanji[0]), item(radicals[3]), item(kanji[1]), item(radicals[0])];
  assert.deepEqual(plain(I.inBatchLinks(b, 0)), [3, 2]); // its radical (3), then the kanji sharing it (1)
});

test('knownSiblingIds: started items that share a part, best known first', () => {
  const kn = subj('kanji', 2, { amalgamation_subject_ids: [] });
  const wKnown = subj('vocabulary', 2), wNew = subj('vocabulary', 2), wBetter = subj('vocabulary', 2);
  kn.data.amalgamation_subject_ids = [wKnown.id, wNew.id, wBetter.id];
  const v = subj('vocabulary', 3, { component_subject_ids: [kn.id] });
  const stage = { [wKnown.id]: 3, [wNew.id]: 0, [wBetter.id]: 7 };
  const out = I.knownSiblingIds(v, new Map([[kn.id, kn]]), (id) => (id in stage ? stage[id] : null), 6);
  assert.deepEqual(plain(out.map((x) => x.id)), [wBetter.id, wKnown.id]);
  assert.ok(out.every((x) => x.via === kn.id));
  assert.deepEqual(plain(I.knownSiblingIds(radicals[0], new Map(), () => 5)), []);
});

test('warmups: known parts only, weakest first, capped, and never items already in the batch', () => {
  const kA = subj('kanji', 1), kB = subj('kanji', 1), kC = subj('kanji', 1), kD = subj('kanji', 1);
  const stage = { [kA.id]: 6, [kB.id]: 2, [kC.id]: 0, [kD.id]: 9 };
  const parts = new Map([kA, kB, kC, kD].map((k) => [k.id, k]));
  const v1 = subj('vocabulary', 2, { component_subject_ids: [kA.id, kB.id] }), v2 = subj('vocabulary', 2, { component_subject_ids: [kC.id, kD.id] });
  const w = I.warmups([item(v1), item(v2)], parts, (id) => (id in stage ? stage[id] : null), 5);
  assert.deepEqual(plain(w.map((x) => x.subject.id)), [kB.id, kA.id]); // not started (kC) and burned (kD) are left out
  assert.equal(I.warmups([item(v1), item(v2)], parts, (id) => stage[id], 1).length, 1);
  assert.equal(I.warmups([item(v1), item(kA)], parts, (id) => stage[id], 5).some((x) => x.subject.id === kA.id), false);
  assert.equal(I.warmups([item(v1)], parts, (id) => stage[id], 0).length, 0);
});

test('quizOrder puts each warm-up before the first item that uses it and keeps everything', () => {
  const k = subj('kanji', 1), v1 = subj('vocabulary', 2, { component_subject_ids: [k.id] }), v2 = subj('radical', 2), v3 = subj('kanji', 2);
  const warm = [{ subject: k, forIds: [v1.id] }];
  for (let t = 0; t < 30; t++) {
    const out = I.quizOrder([item(v1), item(v2), item(v3)], warm);
    assert.equal(out.length, 4);
    assert.ok(out.indexOf(warm[0]) === out.findIndex((x) => x.subject && x.subject.id === v1.id) - 1);
  }
});

test('pick: switches kind, puts a word after its kanji, and holds a new item until its warm-up is asked', () => {
  const k = subj('kanji', 1), v = subj('vocabulary', 2, { component_subject_ids: [k.id] }), other = subj('vocabulary', 2), rad = subj('radical', 2);
  const half = () => 0.5;
  assert.equal(I.pick([item(other), item(rad)], item(subj('vocabulary', 1)), null, half).subject, rad);
  assert.equal(I.pick([item(other), item(v)], item(k), null, half).subject, v);
  const warm = Object.assign(item(k), { warmFor: [v.id] });
  const newWord = item(v);
  assert.equal(I.pick([newWord, warm], item(subj('radical', 1)), [newWord, warm], half), warm);
  assert.equal(I.pick([newWord], null, null, half), newWord);
});

test('pick: a new item never beats its warm-up, however well it would score', () => {
  // The new word follows a different kind than the last answer, is connected to it and built from it (all the bonuses).
  const k = subj('kanji', 1), v = subj('vocabulary', 2, { component_subject_ids: [k.id] }), rad = subj('radical', 1);
  k.data.component_subject_ids = [rad.id];
  const warm = Object.assign(item(k), { warmFor: [v.id] });
  const newWord = item(v), prev = item(rad), other = item(subj('radical', 3));
  const pool = [newWord, warm, other];
  for (let t = 0; t < 200; t++) {
    const got = I.pick([newWord, warm, other], prev, pool);
    assert.notEqual(got, newWord);
  }
  // Even when the warm-up is the only other thing left and is not a candidate this turn (it was just asked and
  // answered wrong), the new item waits and the warm-up comes back.
  assert.equal(I.pick([newWord], warm, [newWord, warm]), warm);
  // Once the warm-up is finished (no longer in the pool) the new item is free.
  assert.equal(I.pick([newWord, other], prev, [newWord, other], () => 0.5), newWord);
});

test('quiz order end to end: simulating the engine, every warm-up is asked before the item it leads into', () => {
  for (let run = 0; run < 100; run++) {
    const batch = [];
    const warm = [];
    for (let i = 0; i < 8; i++) { // 8 new words, each written with one of 8 known kanji
      const kk = subj('kanji', 1);
      const w = subj('vocabulary', 2, { component_subject_ids: [kk.id] });
      batch.push(item(w));
      if (i < 3) warm.push(Object.assign(item(kk), { warmFor: [w.id], forIds: [w.id] }));
    }
    batch.push(item(subj('radical', 2)), item(subj('kanji', 2)));
    const items = I.quizOrder(batch, warm);
    const BATCH = Math.max(10, items.length);
    const queue = items.slice(), pool = [], asked = [];
    let prev = null;
    while (pool.length || queue.length) {
      while (pool.length < BATCH && queue.length) pool.push(queue.shift());
      let cands = pool;
      if (cands.length > 1 && prev) cands = cands.filter((x) => x !== prev);
      const cur = I.pick(cands, prev, pool) || cands[0];
      asked.push(cur);
      // The first time a warm-up is shown it is answered wrong now and then (it stays in play).
      if (cur.warmFor && !cur.missed && Math.random() < 0.4) cur.missed = true;
      else pool.splice(pool.indexOf(cur), 1);
      prev = cur;
    }
    warm.forEach((w) => {
      const lastWarm = asked.lastIndexOf(w);
      w.warmFor.forEach((id) => {
        const firstNew = asked.findIndex((x) => x.subject && x.subject.id === id);
        assert.ok(lastWarm < firstNew, 'a warm-up (every try of it) must come before the item it leads into');
      });
    });
  }
});

test('describeMix', () => {
  assert.equal(I.describeMix({ radical: 2, kanji: 1, vocabulary: 1 }), '2 radicals, 1 kanji, 1 vocabulary word');
  assert.equal(I.describeMix({ radical: 0, kanji: 3, vocabulary: 0 }), '3 kanji');
});

// ---------- Readings.explain ----------
const rd = (reading, type, accepted) => ({ reading, type, primary: !!accepted, accepted_answer: !!accepted });
const k = (ch, readings) => ({ id: nextId++, object: 'kanji', data: { characters: ch, readings } });
const w = (ch, reading, extra) => ({ id: nextId++, object: 'vocabulary', data: Object.assign({ characters: ch, readings: [{ reading, primary: true, accepted_answer: true }] }, extra) });
const world = {
  正: k('正', [rd('せい', 'onyomi', true), rd('しょう', 'onyomi', false), rd('ただ.しい', 'kunyomi', false)]),
  義: k('義', [rd('ぎ', 'onyomi', true)]),
  学: k('学', [rd('がく', 'onyomi', true), rd('まな.ぶ', 'kunyomi', false)]),
  校: k('校', [rd('こう', 'onyomi', true)]),
  手: k('手', [rd('しゅ', 'onyomi', true), rd('て', 'kunyomi', false)]),
  紙: k('紙', [rd('し', 'onyomi', true), rd('かみ', 'kunyomi', false)]),
  食: k('食', [rd('しょく', 'onyomi', true), rd('た.べる', 'kunyomi', false)]),
  大: k('大', [rd('だい', 'onyomi', true), rd('おお.きい', 'kunyomi', false)]),
  人: k('人', [rd('じん', 'onyomi', true), rd('ひと', 'kunyomi', false)]),
};

test('explain: a regular word splits into its kanji readings', () => {
  const e = R.explain(w('正義', 'せいぎ'), world);
  assert.equal(e.cls, 'regular');
  assert.deepEqual(plain(e.parts.map((p) => [p.text, p.kana, p.type, p.taught, p.change])), [['正', 'せい', 'onyomi', true, null], ['義', 'ぎ', 'onyomi', true, null]]);
});

test('explain: a shortened sound is marked small-tsu and still counts as regular', () => {
  const e = R.explain(w('学校', 'がっこう'), world);
  assert.equal(e.cls, 'regular');
  assert.equal(e.parts[0].change, 'small-tsu');
  assert.equal(e.parts[0].kana, 'がっ');
});

test('explain: a voiced sound is marked, and agrees with classify()', () => {
  const v = w('手紙', 'てがみ');
  const e = R.explain(v, world);
  assert.equal(e.cls, 'dakuten');
  assert.equal(e.cls, R.classify(v, world));
  assert.deepEqual(plain(e.parts.map((p) => [p.kana, p.change, p.taught])), [['て', null, false], ['がみ', 'voiced', false]]);
});

test('explain: okurigana stay as kana, and an untaught reading is flagged', () => {
  const v = w('食べる', 'たべる');
  const e = R.explain(v, world);
  assert.equal(e.cls, 'new');
  assert.equal(e.cls, R.classify(v, world));
  assert.deepEqual(plain(e.parts.map((p) => [p.text, p.kana, p.kind, p.taught])), [['食', 'た', 'kanji', false], ['べる', 'べる', 'kana', true]]);
});

test('explain: a word read as a whole has no parts', () => {
  const v = w('大人', 'おとな');
  const e = R.explain(v, world);
  assert.equal(e.cls, 'different');
  assert.equal(e.cls, R.classify(v, world));
  assert.equal(e.parts, null);
});

test('explain: gives up quietly when it cannot', () => {
  assert.equal(R.explain(w('正義', 'せいぎ'), { 正: world['正'] }), null);   // a kanji is missing
  assert.equal(R.explain(w('ありがとう', 'ありがとう'), world), null);       // no kanji
  assert.equal(R.explain(w('正', ''), world), null);                          // no reading
});

console.log(`\n${passed} passed` + (process.exitCode ? ', some FAILED' : ''));
