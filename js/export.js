/*
 * export.js — turn check results into a results CSV, a fix list and JQL.
 * Pure functions (no DOM), so they can be tested in Node.
 * Summaries are included only when the user asks (withSummary), because the
 * fix list is often pasted into chats and meetings.
 */
(function (EDC) {
  'use strict';

  const D = (d) => (d == null ? '' : EDC.dates.toISO(d));

  // Values starting with these characters run as formulas in Excel / Sheets.
  function safeCell(v) {
    const s = v == null ? '' : String(v);
    return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  }
  function csvField(v) {
    const s = safeCell(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /**
   * One row per finding.
   * columns: parent_key, parent_summary, check, item_key, item_summary, field, current, suggested, note
   */
  function buildRows(res, records, opts) {
    const withSummary = !!(opts && opts.withSummary);
    const byKey = new Map(records.map((r) => [r.key, r]));
    const sum = (key) => (withSummary && byKey.has(key) ? byKey.get(key).summary : '');
    const rows = [];
    for (const r of res.results) {
      const f = r.findings;
      const base = { parent_key: r.key, parent_summary: sum(r.key) };
      const add = (o) => rows.push(Object.assign({ item_key: '', item_summary: '', field: '', current: '', suggested: '', note: '' }, base, o));
      for (const x of f.range) {
        const side = x.side;
        const fix = r.fix[side];
        const check = x.code === '1a' ? `parent_${side}_empty` : x.code === '1b' ? 'parent_starts_after_child' : 'parent_ends_before_child';
        add({
          check, item_key: r.key, item_summary: sum(r.key), field: side === 'start' ? 'start_date' : 'due_date',
          current: D(side === 'start' ? r.start : r.due), suggested: fix ? D(fix.value) : '',
          note: fix ? (fix.partial ? 'based only on children that have dates' : '') : 'no suggestion: children have no dates',
        });
      }
      for (const x of f.info) {
        add({
          check: 'parent_wider_than_children', item_key: r.key, item_summary: sum(r.key),
          field: x.side === 'start' ? 'start_date' : 'due_date', current: D(x.side === 'start' ? r.start : r.due),
          note: `info: ${x.days} days wider than the children`,
        });
      }
      for (const x of f.late) {
        add({ check: 'child_due_after_parent', item_key: x.key, item_summary: sum(x.key), field: 'due_date', current: D(x.due), suggested: D(r.due), note: 'or move the parent due date' });
      }
      for (const x of f.parentOverdue) {
        add({ check: 'parent_due_passed_child_open', item_key: x.key, item_summary: sum(x.key), field: 'due_date', current: D(byKey.get(x.key) && byKey.get(x.key).due), note: `parent due ${D(r.due)} has passed` });
      }
      for (const x of f.overdue) {
        add({ check: 'child_overdue', item_key: x.key, item_summary: sum(x.key), field: 'due_date', current: D(x.due), note: 'not done; finish it or set a new due date' });
      }
      for (const x of f.missing) {
        add({ check: 'child_missing_dates', item_key: x.key, item_summary: sum(x.key), field: x.fields.map((s) => (s === 'start' ? 'start_date' : 'due_date')).join('+'), note: 'add the missing dates' });
      }
      for (const x of f.badOrder) {
        add({ check: 'child_starts_after_due', item_key: x.key, item_summary: sum(x.key), field: 'start_date+due_date', note: 'start is after due' });
      }
    }
    return rows;
  }

  const COLUMNS = ['parent_key', 'parent_summary', 'check', 'item_key', 'item_summary', 'field', 'current', 'suggested', 'note'];

  /** CSV text with a BOM so Excel opens UTF-8 (Japanese summaries) correctly. */
  function buildCsv(rows) {
    const lines = [COLUMNS.join(',')];
    for (const r of rows) lines.push(COLUMNS.map((c) => csvField(r[c])).join(','));
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  /** Keys of a parent and of every child named in its findings. */
  function flaggedKeys(r) {
    const f = r.findings;
    const keys = new Set([r.key]);
    for (const list of [f.late, f.parentOverdue, f.overdue, f.missing, f.badOrder]) for (const x of list) keys.add(x.key);
    return [...keys];
  }

  function jqlFor(keys) {
    const sorted = [...new Set(keys)].sort(EDC.checks.keyCompare);
    return sorted.length ? `key in (${sorted.join(', ')}) ORDER BY key` : '';
  }

  /** JQL for one parent result, or for all results that have findings. */
  function buildJql(results) {
    const keys = [];
    for (const r of results) if (r.severity !== 'ok') keys.push(...flaggedKeys(r));
    return jqlFor(keys);
  }

  /** Plain-text fix list for chats and meetings. */
  function buildFixText(res, records, opts) {
    const withSummary = !!(opts && opts.withSummary);
    const byKey = new Map(records.map((r) => [r.key, r]));
    const name = (key) => (withSummary && byKey.has(key) && byKey.get(key).summary ? `${key} ${byKey.get(key).summary}` : key);
    const out = [];
    for (const r of res.results) {
      if (r.severity === 'ok') continue;
      const f = r.findings;
      const fixes = [];
      if (r.fix.start) fixes.push(`set Start date → ${D(r.fix.start.value)}`);
      if (r.fix.due) fixes.push(`set Due date → ${D(r.fix.due.value)}`);
      out.push(`${name(r.key)}: ${fixes.length ? fixes.join(', ') : (f.range.length ? 'no date suggestion (children have no dates)' : 'parent dates OK')}`);
      for (const x of f.late) out.push(`  - ${name(x.key)}: due ${D(x.due)} is after the parent`);
      for (const x of f.parentOverdue) out.push(`  - ${name(x.key)}: open after the parent due date`);
      for (const x of f.overdue) out.push(`  - ${name(x.key)}: overdue (due ${D(x.due)})`);
      for (const x of f.missing) out.push(`  - ${name(x.key)}: no ${x.fields.length === 2 ? 'start or due date' : x.fields[0] === 'start' ? 'start date' : 'due date'}`);
      for (const x of f.badOrder) out.push(`  - ${name(x.key)}: starts after it is due`);
      for (const x of f.info) out.push(`  - info: parent is ${x.days} days wider than its children (${x.side === 'start' ? 'start' : 'due'})`);
    }
    return out.join('\n');
  }

  /** Which filter tabs a result belongs to. */
  function categories(r) {
    const f = r.findings;
    const c = [];
    if (f.range.length) c.push('range');
    if (f.late.length || f.parentOverdue.length) c.push('late');
    if (f.overdue.length) c.push('overdue');
    if (f.missing.length || f.badOrder.length) c.push('missing');
    if (f.info.length) c.push('info');
    if (r.severity === 'ok') c.push('ok');
    return c;
  }

  EDC.exporter = { buildRows, buildCsv, buildJql, buildFixText, flaggedKeys, categories, safeCell, COLUMNS };
})(globalThis.EDC = globalThis.EDC || {});
