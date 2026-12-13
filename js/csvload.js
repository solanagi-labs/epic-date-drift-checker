/*
 * csvload.js — read a Jira CSV into minimal records.
 *
 * Only the mapped columns are copied into records. The raw table is meant to
 * be dropped by the caller after extractRecords(); people columns are never
 * copied. Nothing here sends data anywhere.
 */
(function (EDC) {
  'use strict';

  /** Parse CSV text into { headers, rows }. Handles BOM and blank lines. */
  function parseTable(text) {
    const Papa = globalThis.Papa;
    if (!Papa) throw new Error('CSV parser not loaded');
    const clean = String(text).replace(/^﻿/, '');
    const res = Papa.parse(clean, { header: false, skipEmptyLines: 'greedy' });
    const all = res.data;
    if (all.length === 0) return { headers: [], rows: [], errors: res.errors.length };
    const headers = all[0].map((h) => String(h).trim());
    const rows = all.slice(1);
    return { headers, rows, errors: res.errors.length };
  }

  /** All date values in the mapped start/due columns (for order detection). */
  function dateValues(table, mapping) {
    const out = [];
    for (const f of ['start', 'due']) {
      const i = mapping[f];
      if (i == null) continue;
      for (const row of table.rows) if (row[i] != null && row[i] !== '') out.push(row[i]);
    }
    return out;
  }

  /**
   * Build records from the table.
   * @returns {{ records: Array, invalidDates: Array<{field: string, value: string}> }}
   * record: { key, id, summary, parentKey, parentId, start, due, statusCategory, resolution, status }
   *         start/due are UTC day numbers or null.
   */
  function extractRecords(table, mapping, order) {
    const { parseDate } = EDC.dates;
    const get = (row, f) => {
      const i = mapping[f];
      if (i == null) return '';
      const v = row[i];
      return v == null ? '' : String(v).trim();
    };
    const records = [];
    const invalidDates = [];
    for (const row of table.rows) {
      const key = get(row, 'key');
      if (!key) continue;
      const rec = {
        key,
        id: get(row, 'id'),
        summary: get(row, 'summary'),
        parentKey: get(row, 'parentKey'),
        parentId: get(row, 'parentId'),
        statusCategory: get(row, 'statusCategory'),
        resolution: get(row, 'resolution'),
        status: get(row, 'status'),
        start: null,
        due: null,
        invalid: [],
      };
      for (const f of ['start', 'due']) {
        const raw = get(row, f);
        const p = parseDate(raw, order);
        if (p.day != null) rec[f] = p.day;
        else if (p.invalid) { rec.invalid.push(f); invalidDates.push({ field: f, value: raw }); }
      }
      records.push(rec);
    }
    return { records, invalidDates };
  }

  EDC.csv = { parseTable, dateValues, extractRecords };
})(globalThis.EDC = globalThis.EDC || {});
