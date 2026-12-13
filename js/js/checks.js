/*
 * checks.js — date checks per parent work item.
 *
 * The hierarchy comes only from parent key / parent id (never work type names).
 * A "parent" is any work item that has at least one child in the CSV.
 *
 * Checks (coaching spec 3.1, plus 2c):
 *   1a parent start/due is empty            -> suggest child min start / max due
 *   1b parent starts after a child starts    -> suggest min start
 *   1c parent ends before a child ends       -> suggest max due
 *   1d (info) parent is WIDE_DAYS+ wider than its children
 *   2a child due is after the parent due
 *   2b parent due has passed but a child is not done
 *   2c child's own due has passed and it is not done
 *   3  child start or due is empty, or start is after due
 * Severity: red = 1b, 1c, 2b / yellow = 1a, 2a, 2c, 3 / grey = only 1d.
 */
(function (EDC) {
  'use strict';

  const WIDE_DAYS = 7;
  const DONE = ['done', '完了', 'erledigt', 'terminé', 'terminado', 'concluído', 'fatto', 'hecho'];

  /** true / false, or null when there is no column to tell. */
  function isDone(rec, hasStatusCategory, hasResolution) {
    if (hasStatusCategory && rec.statusCategory) return DONE.includes(rec.statusCategory.trim().toLowerCase());
    if (hasResolution) return rec.resolution !== '';
    return null;
  }

  // Natural key order: ABC-2 before ABC-10.
  function keyCompare(a, b) {
    const [pa, na] = [a.replace(/-\d+$/, ''), +a.replace(/^.*-/, '')];
    const [pb, nb] = [b.replace(/-\d+$/, ''), +b.replace(/^.*-/, '')];
    return pa === pb ? na - nb : (pa < pb ? -1 : 1);
  }

  /**
   * @param {Array} records  from csv.extractRecords
   * @param {Object} opts { today: dayNumber, hasStatusCategory, hasResolution }
   */
  function runChecks(records, opts) {
    const today = opts.today;
    const byKey = new Map(records.map((r) => [r.key, r]));
    const idToKey = new Map(records.filter((r) => r.id).map((r) => [r.id, r.key]));
    const doneKnown = !!(opts.hasStatusCategory || opts.hasResolution);
    const done = (r) => isDone(r, opts.hasStatusCategory, opts.hasResolution);

    const children = new Map();
    const orphans = [];
    for (const r of records) {
      const pk = r.parentKey || (r.parentId ? idToKey.get(r.parentId) : '');
      if (!r.parentKey && !r.parentId) continue;
      if (!pk || !byKey.has(pk)) { orphans.push(r.key); continue; }
      if (!children.has(pk)) children.set(pk, []);
      children.get(pk).push(r);
    }

    const results = [];
    for (const [pk, kids] of children) {
      const p = byKey.get(pk);
      const f = { range: [], late: [], parentOverdue: [], overdue: [], missing: [], badOrder: [], info: [] };
      const fix = {};

      const starts = kids.filter((c) => c.start != null).map((c) => c.start);
      const dues = kids.filter((c) => c.due != null).map((c) => c.due);
      const minStart = starts.length ? Math.min(...starts) : null;
      const maxDue = dues.length ? Math.max(...dues) : null;
      const startPartial = starts.length < kids.length;
      const duePartial = dues.length < kids.length;

      // 1: parent range vs children
      if (p.start == null) {
        f.range.push({ code: '1a', side: 'start' });
        if (minStart != null) fix.start = { value: minStart, partial: startPartial };
      } else if (minStart != null && p.start > minStart) {
        f.range.push({ code: '1b', side: 'start' });
        fix.start = { value: minStart, partial: startPartial };
      } else if (minStart != null && minStart - p.start >= WIDE_DAYS) {
        f.info.push({ code: '1d', side: 'start', days: minStart - p.start });
      }
      if (p.due == null) {
        f.range.push({ code: '1a', side: 'due' });
        if (maxDue != null) fix.due = { value: maxDue, partial: duePartial };
      } else if (maxDue != null && p.due < maxDue) {
        f.range.push({ code: '1c', side: 'due' });
        fix.due = { value: maxDue, partial: duePartial };
      } else if (maxDue != null && p.due - maxDue >= WIDE_DAYS) {
        f.info.push({ code: '1d', side: 'due', days: p.due - maxDue });
      }

      // 2 and 3: per child
      for (const c of kids) {
        const d = done(c);
        if (p.due != null && c.due != null && c.due > p.due) f.late.push({ key: c.key, due: c.due });
        if (p.due != null && p.due < today && d === false) f.parentOverdue.push({ key: c.key });
        if (c.due != null && c.due < today && d === false) f.overdue.push({ key: c.key, due: c.due });
        const miss = [];
        if (c.start == null) miss.push('start');
        if (c.due == null) miss.push('due');
        if (miss.length) f.missing.push({ key: c.key, fields: miss });
        if (c.start != null && c.due != null && c.start > c.due) f.badOrder.push({ key: c.key });
      }

      const red = f.range.some((x) => x.code !== '1a') || f.parentOverdue.length > 0;
      const yellow = f.range.length > 0 || f.late.length || f.overdue.length || f.missing.length || f.badOrder.length;
      const severity = red ? 'red' : yellow ? 'yellow' : f.info.length ? 'grey' : 'ok';

      results.push({
        key: pk, summary: p.summary, start: p.start, due: p.due,
        childCount: kids.length, minStart, maxDue, startPartial, duePartial,
        findings: f, fix, severity,
      });
    }

    const rank = { red: 0, yellow: 1, grey: 2, ok: 3 };
    results.sort((a, b) => rank[a.severity] - rank[b.severity] || keyCompare(a.key, b.key));

    const sum = (fn) => results.reduce((n, r) => n + fn(r), 0);
    const totals = {
      parents: results.length,
      outOfRange: sum((r) => (r.findings.range.length ? 1 : 0)),
      lateVsParent: sum((r) => r.findings.late.length + r.findings.parentOverdue.length),
      overdue: sum((r) => r.findings.overdue.length),
      missingDates: sum((r) => r.findings.missing.length + r.findings.badOrder.length),
      info: sum((r) => (r.findings.info.length ? 1 : 0)),
      ok: sum((r) => (r.severity === 'ok' ? 1 : 0)),
    };
    return { results, totals, orphans: orphans.sort(keyCompare), doneKnown };
  }

  /** "?today=2026-12-15" -> day number; otherwise the local date today. */
  function todayFrom(search, now) {
    const m = /[?&]today=(\d{4})-(\d{2})-(\d{2})(?:&|$)/.exec(search || '');
    if (m) {
      const d = EDC.dates.toDay(+m[1], +m[2], +m[3]);
      if (d != null) return { day: d, fixed: true };
    }
    const n = now || new Date();
    return { day: EDC.dates.toDay(n.getFullYear(), n.getMonth() + 1, n.getDate()), fixed: false };
  }

  EDC.checks = { runChecks, todayFrom, isDone, keyCompare, WIDE_DAYS };
})(globalThis.EDC = globalThis.EDC || {});
