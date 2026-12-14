// Run: node test/run.js   (no dependencies; uses the vendored parser)
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

globalThis.Papa = require('../vendor/papaparse.min.js');
require('../js/dates.js');
require('../js/columns.js');
require('../js/csvload.js');
require('../js/checks.js');
require('../js/export.js');
const { dates, columns, csv } = globalThis.EDC;

let passed = 0;
function t(name, fn) {
  try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
}
const iso = (raw, order) => dates.toISO(dates.parseDate(raw, order).day);
const load = (f) => csv.parseTable(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));

// ---- dates ----
t('ja numeric with 午前 (DMY)', () => assert.strictEqual(iso('20/12/26 12:00 午前', 'DMY'), '2026-12-20'));
t('ja numeric with 午後 drops time', () => assert.strictEqual(iso('05/12/26 11:59 午後', 'DMY'), '2026-12-05'));
t('en month name', () => assert.strictEqual(iso('06/Dec/26 12:00 AM'), '2026-12-06'));
t('en month name PM', () => assert.strictEqual(iso('31/Dec/26 5:30 PM'), '2026-12-31'));
t('ISO', () => assert.strictEqual(iso('2026-12-06'), '2026-12-06'));
t('ISO with time', () => assert.strictEqual(iso('2026-12-06T10:00:00+0900'), '2026-12-06'));
t('kanji', () => assert.strictEqual(iso('2026年12月6日 0:00'), '2026-12-06'));
t('ja month token', () => assert.strictEqual(iso('20/12月/26'), '2026-12-20'));
t('fr month with dot', () => assert.strictEqual(iso('20/déc./26 00:00'), '2026-12-20'));
t('de dotted', () => assert.strictEqual(iso('20.12.26 00:00', 'DMY'), '2026-12-20'));
t('upper-case month names', () => {
  assert.strictEqual(iso('06/OCT/26 12:00 AM'), '2026-10-06');
  assert.strictEqual(iso('06/SEPT/26'), '2026-09-06');
  assert.strictEqual(iso('06/AUGUST/26'), '2026-08-06');
});
t('MDY', () => assert.strictEqual(iso('12/20/26 12:00 AM', 'MDY'), '2026-12-20'));
t('empty', () => assert.deepStrictEqual(dates.parseDate('  ', 'DMY'), { empty: true }));
t('invalid text', () => assert.ok(dates.parseDate('next week', 'DMY').invalid));
t('invalid day', () => assert.ok(dates.parseDate('31/02/26', 'DMY').invalid));
t('detect DMY from >12 day', () => {
  const r = dates.detectOrder(['01/12/26 12:00 午前', '20/12/26 12:00 午前']);
  assert.strictEqual(r.order, 'DMY');
});
t('detect MDY from >12 day', () => assert.strictEqual(dates.detectOrder(['12/20/26', '01/02/26']).order, 'MDY'));
t('ambiguous needs the user', () => {
  const r = dates.detectOrder(['01/02/26', '03/04/26']);
  assert.strictEqual(r.order, null); assert.deepStrictEqual(r.viable, ['DMY', 'MDY']);
});
t('explicit-only needs no order', () => assert.strictEqual(dates.detectOrder(['06/Dec/26', '2026-01-01']).needed, false));

// ---- columns + records: synthetic 12/7 shape (Japanese UI) ----
t('ja 12/7 shape: columns', () => {
  const tb = load('synthetic_ja_1207.csv');
  const { mapping, missing } = columns.detectColumns(tb.headers, tb.rows);
  const h = (f) => (mapping[f] == null ? null : tb.headers[mapping[f]]);
  assert.deepStrictEqual(missing, []);
  assert.strictEqual(h('key'), '課題キー');
  assert.strictEqual(h('id'), '課題 ID');
  assert.strictEqual(h('parentKey'), '親キー');
  assert.strictEqual(h('parentId'), '親');
  assert.strictEqual(h('start'), 'カスタム フィールド (開始日)');
  assert.strictEqual(h('due'), '期限');
  assert.strictEqual(h('statusCategory'), 'ステータス カテゴリ');
  assert.strictEqual(h('resolution'), '解決状況');
  assert.strictEqual(h('status'), 'ステータス');
  // people columns are never offered
  for (const i of columns.detectColumns(tb.headers, tb.rows).offered) {
    assert.ok(!['担当者', '報告者'].includes(tb.headers[i]));
  }
});
t('ja 12/7 shape: dates and records', () => {
  const tb = load('synthetic_ja_1207.csv');
  const { mapping } = columns.detectColumns(tb.headers, tb.rows);
  const ord = dates.detectOrder(csv.dateValues(tb, mapping));
  assert.strictEqual(ord.order, 'DMY');
  const { records, invalidDates } = csv.extractRecords(tb, mapping, ord.order);
  assert.strictEqual(records.length, 13);       // trailing blank line ignored
  assert.strictEqual(invalidDates.length, 0);
  const r = Object.fromEntries(records.map((x) => [x.key, x]));
  assert.strictEqual(dates.toISO(r['PORT-9'].due), '2026-12-31');
  assert.strictEqual(r['PORT-9'].parentKey, 'PORT-5');
  assert.strictEqual(r['PORT-6'].start, null);
  assert.strictEqual(r['PORT-3'].start, null);
  assert.strictEqual(dates.toISO(r['PORT-3'].due), '2026-11-19');
  // no people data in records
  assert.ok(!JSON.stringify(records).includes('user-a'));
});

// ---- English default format, parent by id only, duplicate Sprint columns ----
t('en shape', () => {
  const tb = load('synthetic_en_default.csv');
  const { mapping, missing } = columns.detectColumns(tb.headers, tb.rows);
  assert.deepStrictEqual(missing, []);
  assert.strictEqual(mapping.parentKey, null);
  assert.strictEqual(tb.headers[mapping.parentId], 'Parent');
  assert.strictEqual(tb.headers[mapping.start], 'Custom field (Start date)');
  assert.strictEqual(dates.detectOrder(csv.dateValues(tb, mapping)).needed, false);
  const { records } = csv.extractRecords(tb, mapping, null);
  assert.strictEqual(dates.toISO(records[1].due), '2026-12-31');
});

// ---- ambiguous order ----
t('ambiguous file asks the user', () => {
  const tb = load('synthetic_ambiguous.csv');
  const { mapping } = columns.detectColumns(tb.headers, tb.rows);
  assert.strictEqual(tb.headers[mapping.parentKey], 'Parent key');
  assert.strictEqual(dates.detectOrder(csv.dateValues(tb, mapping)).order, null);
});

// ---- real 12/7 "all fields" header (ja UI), invented values: people/ID columns must not be offered ----
t('ja all-fields header hides people and their ids', () => {
  const H = '要約,課題キー,課題 ID,課題タイプ,ステータス,プロジェクト キー,プロジェクト名,プロジェクトタイプ,プロジェクト リード,プロジェクト リードの ID,プロジェクトの説明,優先度,解決状況,担当者,担当者 ID,報告者,報告者 ID,作成者,作成者 ID,作成日,更新日,最終閲覧日,解決日,期限,投票,説明,環境,ウォッチャー,ウォッチャー ID,初期見積もり,残余見積,消費時間,作業比率,Σ 初期見積もり,Σ 残余見積,Σ 消費時間,セキュリティ レベル,カスタム フィールド (Story point estimate),カスタム フィールド (Team),カスタム フィールド (ランク),カスタム フィールド (脆弱性),カスタム フィールド (課題の色),カスタム フィールド (開始日),カスタム フィールド (開発),ステータス カテゴリ,ステータス カテゴリの変更,親,親キー,Parent summary'.split(',');
  const acc = '999999:00000000-0000-0000-0000-000000000000';
  const row = (key, pid, pkey, due, start) => H.map((h) => ({
    '課題キー': key, '課題 ID': key.replace(/\D/g, ''), '親': pid, '親キー': pkey, '期限': due,
    'カスタム フィールド (開始日)': start, 'ステータス カテゴリ': 'To Do', '更新日': '07/12/26 10:05 午後',
    'プロジェクト リード': 'Someone', 'プロジェクト リードの ID': acc, '報告者': 'Someone', '報告者 ID': acc,
    '作成者': 'Someone', '作成者 ID': acc, 'ウォッチャー': 'Someone', 'ウォッチャー ID': acc,
  }[h] ?? ''));
  const rows = [row('X-1', '', '', '20/12/26 12:00 午前', '01/12/26 12:00 午前'), row('X-2', '1', 'X-1', '31/12/26 12:00 午前', '15/12/26 12:00 午前')];
  const d = columns.detectColumns(H, rows);
  const offered = d.offered.map((i) => H[i]);
  for (const bad of ['プロジェクト リード', 'プロジェクト リードの ID', '担当者', '担当者 ID', '報告者', '報告者 ID', '作成者', '作成者 ID', 'ウォッチャー', 'ウォッチャー ID']) {
    assert.ok(!offered.includes(bad), bad + ' must not be offered');
  }
  assert.ok(offered.includes('作成日'), '作成日 is a date, not a person');
  assert.deepStrictEqual(d.missing, []);
  assert.strictEqual(H[d.mapping.start], 'カスタム フィールド (開始日)');
  assert.strictEqual(H[d.mapping.status], 'ステータス');
  assert.strictEqual(dates.detectOrder(csv.dateValues({ rows }, d.mapping)).order, 'DMY');
});

// ---- checks: expected results of coaching/22 (12/7 shape, today 2026-12-15) ----
function runOn(file, todayISO) {
  const tb = load(file);
  const { mapping } = columns.detectColumns(tb.headers, tb.rows);
  const ord = dates.detectOrder(csv.dateValues(tb, mapping)).order;
  const { records } = csv.extractRecords(tb, mapping, ord);
  const today = checks.todayFrom('?today=' + todayISO).day;
  return checks.runChecks(records, { today, hasStatusCategory: mapping.statusCategory != null, hasResolution: mapping.resolution != null });
}
const { checks } = globalThis.EDC;
t('checks 12/15: totals', () => {
  const r = runOn('synthetic_ja_1207.csv', '2026-12-15');
  assert.deepStrictEqual(r.totals, { parents: 5, outOfRange: 4, lateVsParent: 1, overdue: 4, missingDates: 4, info: 1, ok: 0 });
  assert.deepStrictEqual(r.results.map((x) => [x.key, x.severity]),
    [['PORT-5', 'red'], ['PORT-1', 'yellow'], ['PORT-2', 'yellow'], ['PORT-6', 'yellow'], ['PORT-7', 'yellow']]);
  assert.deepStrictEqual(r.orphans, []);
});
t('checks 12/15: per parent', () => {
  const by = Object.fromEntries(runOn('synthetic_ja_1207.csv', '2026-12-15').results.map((x) => [x.key, x]));
  const iso = (d) => dates.toISO(d);
  // PORT-5: due -> 12/31, PORT-9 late vs parent, PORT-8 overdue
  assert.deepStrictEqual(by['PORT-5'].findings.range.map((x) => x.code), ['1c']);
  assert.strictEqual(iso(by['PORT-5'].fix.due.value), '2026-12-31');
  assert.strictEqual(by['PORT-5'].fix.start, undefined);
  assert.deepStrictEqual(by['PORT-5'].findings.late.map((x) => x.key), ['PORT-9']);
  assert.deepStrictEqual(by['PORT-5'].findings.overdue.map((x) => x.key), ['PORT-8']);
  // PORT-6: empty -> 12/05..12/18, PORT-10 overdue
  assert.strictEqual(iso(by['PORT-6'].fix.start.value), '2026-12-05');
  assert.strictEqual(iso(by['PORT-6'].fix.due.value), '2026-12-18');
  assert.deepStrictEqual(by['PORT-6'].findings.overdue.map((x) => x.key), ['PORT-10']);
  // PORT-7: PORT-13 missing both, PORT-12 overdue, info due wider by 21 days
  assert.deepStrictEqual(by['PORT-7'].findings.missing, [{ key: 'PORT-13', fields: ['start', 'due'] }]);
  assert.deepStrictEqual(by['PORT-7'].findings.overdue.map((x) => x.key), ['PORT-12']);
  assert.deepStrictEqual(by['PORT-7'].findings.info, [{ code: '1d', side: 'due', days: 21 }]);
  assert.deepStrictEqual(by['PORT-7'].findings.range, []);
  // PORT-2: due -> 11/19 (partial), no start proposal; PORT-3/4 missing; PORT-3 overdue
  assert.strictEqual(iso(by['PORT-2'].fix.due.value), '2026-11-19');
  assert.strictEqual(by['PORT-2'].fix.due.partial, true);
  assert.strictEqual(by['PORT-2'].fix.start, undefined);
  assert.deepStrictEqual(by['PORT-2'].findings.missing.map((x) => x.key), ['PORT-3', 'PORT-4']);
  assert.deepStrictEqual(by['PORT-2'].findings.overdue.map((x) => x.key), ['PORT-3']);
  // PORT-1: no proposal, PORT-2 missing both
  assert.deepStrictEqual(by['PORT-1'].fix, {});
  assert.deepStrictEqual(by['PORT-1'].findings.missing, [{ key: 'PORT-2', fields: ['start', 'due'] }]);
});
t('checks 12/08: only PORT-3 is overdue', () => {
  const r = runOn('synthetic_ja_1207.csv', '2026-12-08');
  assert.strictEqual(r.totals.overdue, 1);
  assert.strictEqual(r.totals.outOfRange, 4);
});
t('done children are not overdue; parent id path works', () => {
  const r = runOn('synthetic_en_default.csv', '2027-02-01');
  // ABC-2 is Done -> not overdue; ABC-3 has no dates -> missing
  assert.strictEqual(r.totals.overdue, 0);
  assert.strictEqual(r.results[0].key, 'ABC-1');
  assert.deepStrictEqual(r.results[0].findings.late.map((x) => x.key), ['ABC-2']);
  assert.strictEqual(r.results[0].findings.parentOverdue.length, 1); // ABC-3 open after parent due
});
t('todayFrom ignores bad values', () => {
  assert.strictEqual(checks.todayFrom('?today=2026-02-30').fixed, false);
  assert.strictEqual(checks.todayFrom('?dev=1&today=2026-12-15').fixed, true);
});

// ---- P1 outputs: results CSV, JQL, fix list ----
function recordsOf(file) {
  const tb = load(file);
  const { mapping } = columns.detectColumns(tb.headers, tb.rows);
  return csv.extractRecords(tb, mapping, dates.detectOrder(csv.dateValues(tb, mapping)).order).records;
}
const { exporter } = globalThis.EDC;
t('export: rows and CSV', () => {
  const res = runOn('synthetic_ja_1207.csv', '2026-12-15');
  const recs = recordsOf('synthetic_ja_1207.csv');
  const rows = exporter.buildRows(res, recs, { withSummary: false });
  assert.strictEqual(rows.length, 17);
  const p5 = rows.filter((r) => r.parent_key === 'PORT-5').map((r) => [r.check, r.item_key, r.current, r.suggested]);
  assert.deepStrictEqual(p5, [
    ['parent_ends_before_child', 'PORT-5', '2026-12-20', '2026-12-31'],
    ['child_due_after_parent', 'PORT-9', '2026-12-31', '2026-12-20'],
    ['child_overdue', 'PORT-8', '2026-12-10', ''],
  ]);
  assert.ok(rows.every((r) => r.parent_summary === '' && r.item_summary === ''));
  const text = exporter.buildCsv(rows);
  assert.ok(text.startsWith('﻿parent_key,parent_summary,check,'));
  assert.strictEqual(text.trim().split('\r\n').length, 18);
  const withSum = exporter.buildRows(res, recs, { withSummary: true });
  assert.strictEqual(withSum.find((r) => r.item_key === 'PORT-5').item_summary, 'E1 drift');
});
t('export: formula-like values are neutralised', () => {
  assert.strictEqual(exporter.safeCell('=HYPERLINK("x")'), "'=HYPERLINK(\"x\")");
  assert.strictEqual(exporter.safeCell('+1'), "'+1");
  assert.strictEqual(exporter.safeCell('2026-12-31'), '2026-12-31');
  const csvText = exporter.buildCsv([{ parent_key: 'A-1', parent_summary: '=1+1', check: 'x' }]);
  assert.ok(csvText.includes(",'=1+1,"));
});
t('export: JQL', () => {
  const res = runOn('synthetic_ja_1207.csv', '2026-12-15');
  const p5 = res.results.find((r) => r.key === 'PORT-5');
  assert.strictEqual(exporter.buildJql([p5]), 'key in (PORT-5, PORT-8, PORT-9) ORDER BY key');
  assert.strictEqual(exporter.buildJql(res.results),
    'key in (PORT-1, PORT-2, PORT-3, PORT-4, PORT-5, PORT-6, PORT-7, PORT-8, PORT-9, PORT-10, PORT-12, PORT-13) ORDER BY key');
});
t('export: fix list', () => {
  const res = runOn('synthetic_ja_1207.csv', '2026-12-15');
  const txt = exporter.buildFixText(res, recordsOf('synthetic_ja_1207.csv'), { withSummary: false });
  const lines = txt.split('\n');
  assert.strictEqual(lines[0], 'PORT-5: set Due date → 2026-12-31');
  assert.ok(lines.includes('  - PORT-9: due 2026-12-31 is after the parent'));
  assert.ok(lines.includes('PORT-1: no date suggestion (children have no dates)'));
  assert.ok(lines.includes('PORT-7: parent dates OK'));
  assert.ok(!txt.includes('E1 drift'));
});
t('export: filter categories', () => {
  const res = runOn('synthetic_ja_1207.csv', '2026-12-15');
  const cat = Object.fromEntries(res.results.map((r) => [r.key, exporter.categories(r)]));
  assert.deepStrictEqual(cat['PORT-5'], ['range', 'late', 'overdue']);
  assert.deepStrictEqual(cat['PORT-7'], ['overdue', 'missing', 'info']);
});

// ---- missing columns are reported, not guessed ----
t('missing due column', () => {
  const { missing } = columns.detectColumns(['Issue key', 'Parent key', 'Start date'], [['A-1', '', ''], ['A-2', 'A-1', '']]);
  assert.deepStrictEqual(missing, ['due']);
});

console.log(`${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
