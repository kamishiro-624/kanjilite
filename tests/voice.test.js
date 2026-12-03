/* Tests for voice answers: what a speech recogniser heard, turned into candidates (js/logic/voicecheck.js) and judged by
   the same Check functions typed answers use. No dependencies. Run from the repo root:  node tests/voice.test.js */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = { console };
ctx.window = ctx;
vm.createContext(ctx);
['js/logic/kana.js', 'js/logic/check.js', 'js/logic/voicecheck.js'].forEach((f) => {
  try { vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f }); } catch (e) { console.error('could not load ' + f + ': ' + e.message); process.exit(1); }
});
const { Check, VoiceCheck: V } = ctx;
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.error('FAIL ' + name + '\n' + e.stack); process.exitCode = 1; } };

let id = 1;
const meanings = (...m) => m.map((x, i) => ({ meaning: x, primary: i === 0, accepted_answer: true }));
const rd = (reading, type, accepted) => ({ reading, type, primary: !!accepted, accepted_answer: !!accepted });
const radical = (ch, ...m) => ({ id: id++, object: 'radical', data: { characters: ch, meanings: meanings(...m) } });
const kanji = (ch, m, readings) => ({ id: id++, object: 'kanji', data: { characters: ch, meanings: meanings(...m), readings } });
const vocab = (ch, m, readings) => ({ id: id++, object: 'vocabulary', data: { characters: ch, meanings: meanings(...m), readings: readings.map((r, i) => ({ reading: r, primary: i === 0, accepted_answer: true })) } });

const plain = (x) => JSON.parse(JSON.stringify(x));

/** What quiz.js does for a spoken answer: the first candidate the normal checker accepts exactly (a close match is
    left in the box for the person to send), or null. */
function hear(subject, kind, alts) {
  for (const raw of V.candidates(subject, kind, alts)) {
    const res = kind === 'meaning' ? Check.meaning(subject, [], raw) : Check.reading(subject, raw);
    if (res.correct && !res.fuzzy) return { raw, res };
  }
  return null;
}

const three = kanji('三', ['Three'], [rd('さん', 'onyomi', true), rd('み', 'kunyomi', false)]);
const hundred = kanji('百', ['Hundred'], [rd('ひゃく', 'onyomi', true)]);
const sun = kanji('日', ['Sun', 'Day'], [rd('にち', 'onyomi', true), rd('ひ', 'kunyomi', false)]);
const school = vocab('学校', ['School'], ['がっこう']);
const today = vocab('今日', ['Today'], ['きょう', 'こんにち']);
const tree = radical('木', 'Tree');

test('numberWords / digitsToWords: speech gives digits where WaniKani writes words', () => {
  assert.deepEqual(plain(V.numberWords(3)), ['three']);
  assert.deepEqual(plain(V.numberWords(45)), ['forty five']);
  assert.deepEqual(plain(V.numberWords(100)), ['hundred', 'one hundred']);
  assert.deepEqual(plain(V.digitsToWords('3')), ['three']);
  assert.deepEqual(plain(V.digitsToWords('1,000')), ['thousand', 'one thousand']);
  assert.deepEqual(plain(V.digitsToWords('no digits')), []);
  assert.deepEqual(plain(V.digitsToWords('12345')), ['12345']); // too big to spell: left alone
});

test('meaning: plain answer, case and trailing full stop', () => {
  assert.ok(hear(tree, 'meaning', ['Tree.']));
  assert.ok(hear(sun, 'meaning', ['day']));
});

test('meaning: "3" is heard for "three", "100" for "hundred"', () => {
  assert.ok(hear(three, 'meaning', ['3']));
  assert.equal(hear(hundred, 'meaning', ['100']).raw, 'hundred');
  assert.equal(hear(hundred, 'meaning', ['one hundred']), null); // typed "one hundred" is not accepted either
});

test('meaning: a leading article is dropped as a fallback', () => {
  assert.ok(hear(tree, 'meaning', ['the tree']));
  assert.ok(hear(school, 'meaning', ['a school']));
});

test('meaning: a wrong answer is not accepted, and a blacklisted one stays wrong', () => {
  assert.equal(hear(tree, 'meaning', ['three']), null);
  assert.equal(hear(three, 'meaning', ['4']), null);
  const t = Object.assign({}, tree, { data: Object.assign({}, tree.data, { auxiliary_meanings: [{ type: 'blacklist', meaning: 'Wood' }] }) });
  assert.equal(hear(t, 'meaning', ['wood']), null);
});

test('meaning: only the recogniser\'s best guess counts; a reading looks at all of them', () => {
  assert.equal(hear(tree, 'meaning', ['three', 'tree']), null);
  assert.ok(hear(tree, 'meaning', ['tree', 'three']));
  assert.equal(hear(three, 'reading', ['三', 'さん']).raw, 'さん');
});

test('meaning: a close match is never sent on its own ("three" is one letter from "tree")', () => {
  assert.equal(hear(tree, 'meaning', ['three']), null);
  assert.equal(hear(school, 'meaning', ['schoool']), null);
  // ...but the typed checker would take them, so tapping Check on what was heard still counts them
  assert.ok(Check.meaning(tree, [], 'three').fuzzy);
  assert.ok(hear(school, 'meaning', ['school']));
});

test('meaning: Japanese heard where English was expected is no answer', () => {
  assert.equal(hear(tree, 'meaning', ['木']), null);
});

test('reading: kana, katakana, and kana with spaces and punctuation', () => {
  assert.equal(hear(three, 'reading', ['さん']).raw, 'さん');
  assert.equal(hear(three, 'reading', ['サン']).raw, 'さん');
  assert.equal(hear(school, 'reading', ['がっ こう。']).raw, 'がっこう');
  assert.equal(hear(school, 'reading', ['ガッコウ']).raw, 'がっこう');
});

test('reading: a wrong reading is not accepted', () => {
  assert.equal(hear(three, 'reading', ['さ']), null);
  assert.equal(hear(school, 'reading', ['がくこう']), null);
});

test('reading: the wrong kind of reading is still reported by the checker, not accepted', () => {
  const [raw] = V.candidates(sun, 'reading', ['ひ']);
  assert.equal(raw, 'ひ');
  const res = Check.reading(sun, raw);
  assert.ok(res.invalid && /on’yomi/.test(res.invalid));
  assert.equal(hear(sun, 'reading', ['ひ']), null);
});

test('reading: a vocabulary word written out in kanji counts as saying the word', () => {
  assert.equal(hear(school, 'reading', ['学校']).raw, 'がっこう');
  assert.equal(hear(school, 'reading', ['学校。']).raw, 'がっこう');
  // every accepted reading is a candidate, so either of today's readings is accepted
  assert.deepEqual(plain(V.candidates(today, 'reading', ['今日'])), ['きょう', 'こんにち']);
  assert.equal(hear(today, 'reading', ['今日']).raw, 'きょう');
});

test('reading: kanji is no answer for a kanji item or for a different word', () => {
  assert.equal(hear(three, 'reading', ['三']), null); // 三 could be さん or み: nothing was said that tells which
  assert.equal(hear(three, 'reading', ['山']), null);
  assert.equal(hear(school, 'reading', ['学生']), null);
  assert.deepEqual(plain(V.candidates(three, 'reading', ['三'])), []);
});

test('reading: digits and English are no answer', () => {
  assert.equal(hear(three, 'reading', ['3']), null);
  assert.equal(hear(three, 'reading', ['san']), null);
});

test('display: what is shown in the answer box when nothing matched', () => {
  assert.equal(V.display('meaning', ' Three. '), 'Three');
  assert.equal(V.display('reading', 'サン'), 'さん');
  assert.equal(V.display('reading', '三'), '三');
  assert.equal(V.display('reading', ''), '');
});

console.log(`\n${passed} passed`);
