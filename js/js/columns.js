/*
 * columns.js — find the columns the checker needs in a Jira CSV header.
 *
 * Column names follow the exporting user's UI language, so each field has a
 * list of candidate names in several languages. "Custom field (X)" wrappers
 * are unwrapped in any language. Detection is only a first guess: the UI must
 * always let the user pick a different column.
 *
 * Rules that do NOT depend on names:
 *   - Parent columns are classified by their values: Jira keys (ABC-12) are
 *     parent keys, plain numbers are parent ids.
 *   - Work type names are never used (they are mixed-language in real exports).
 *   - Columns about people are never offered and never read.
 */
(function (EDC) {
  'use strict';

  const KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/;
  const ID_RE = /^\d+$/;

  // Candidate names, most specific first. Compared after normalize().
  const FIELDS = {
    key: {
      label: 'Work item key', required: true,
      names: ['issue key', 'work item key', 'key', '課題キー', '作業項目キー', 'キー',
        'vorgangsschlüssel', 'schlüssel', 'clé de ticket', 'clé', 'clave de incidencia', 'clave', 'chave'],
    },
    id: {
      label: 'Work item id', required: false,
      names: ['issue id', 'work item id', '課題id', '作業項目id', 'vorgangs-id', 'id du ticket', 'id de incidencia', 'id'],
    },
    summary: {
      label: 'Summary', required: false,
      names: ['summary', '要約', 'zusammenfassung', 'résumé', 'resumen', 'resumo'],
    },
    start: {
      label: 'Start date', required: true,
      names: ['start date', 'target start', '開始日', 'startdatum', 'date de début', 'fecha de inicio', 'data de início'],
    },
    due: {
      label: 'Due date', required: true,
      names: ['due date', 'due', '期限', '期日', 'fälligkeitsdatum', "date d'échéance", 'échéance',
        'fecha de vencimiento', 'data de vencimento'],
    },
    statusCategory: {
      label: 'Status category', required: false,
      names: ['status category', 'ステータスカテゴリ', 'ステータスカテゴリー', 'statuskategorie',
        'catégorie de statut', 'categoría de estado', 'categoria de status'],
    },
    resolution: {
      label: 'Resolution', required: false,
      names: ['resolution', '解決状況', 'lösung', 'résolution', 'resolución', 'resolução'],
    },
    status: {
      label: 'Status', required: false,
      names: ['status', 'ステータス', 'statut', 'estado'],
    },
  };

  // Parent columns: matched by name, then classified by value.
  const PARENT_NAMES = ['parent key', 'parent id', 'parent', 'parent link', 'epic link',
    '親キー', '親id', '親', '親リンク', 'エピックリンク',
    'übergeordneter vorgang', 'übergeordnet', 'parent du ticket', 'ticket parent', 'principal', 'padre', 'pai'];
  const PARENT_EXCLUDE = ['parent summary', 'parent status', '親の要約', '親要約'];

  // People columns: never offered, never read.
  // Matched as a prefix, so "Assignee Id", "担当者 ID", "プロジェクト リードの ID" are caught too.
  const PEOPLE = ['assignee', 'reporter', 'creator', 'watchers', 'watcher', 'account id', 'project lead',
    'approvers', 'request participants',
    '担当者', '報告者', '作成者', 'ウォッチャー', 'アカウントid', 'プロジェクトリード', '承認者',
    'bearbeiter', 'autor', 'ersteller', 'responsable', 'rapporteur', 'créateur', 'informador', 'creador',
    'responsável', 'relator', 'criador'];

  function normalize(name) {
    return String(name || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function squash(s) { return s.replace(/[\s_]/g, ''); }

  // "Custom field (Start date)" -> ["custom field (start date)", "start date"]
  function variants(name) {
    const n = normalize(name);
    const out = [n];
    const m = n.match(/^[^()]*\(([^()]+)\)\s*$/);
    if (m) out.push(m[1].trim());
    return out;
  }

  function matchRank(header, names) {
    const vs = variants(header).map(squash);
    for (let i = 0; i < names.length; i++) {
      if (vs.includes(squash(normalize(names[i])))) return i;
    }
    return -1;
  }

  // Atlassian account ids: "712020:<uuid>" or the older 24-hex form.
  const ACCOUNT_RE = /^(\d+:[0-9a-f-]{36}|[0-9a-f]{24})$/i;

  function isPeople(header) {
    const vs = variants(header).map(squash);
    return PEOPLE.some((p) => { const s = squash(normalize(p)); return vs.some((v) => v.startsWith(s)); });
  }

  function columnValues(rows, idx, limit) {
    const out = [];
    for (let r = 0; r < rows.length && out.length < (limit || Infinity); r++) {
      const v = rows[r][idx];
      if (v != null && String(v).trim() !== '') out.push(String(v).trim());
    }
    return out;
  }

  function share(values, re) {
    if (values.length === 0) return 0;
    return values.filter((v) => re.test(v)).length / values.length;
  }

  /**
   * @param {string[]} headers
   * @param {string[][]} rows  data rows (only read to classify values)
   * @returns {{ mapping: Object<string, number|null>, missing: string[], offered: number[], notes: string[] }}
   *   mapping keys: key, id, summary, start, due, statusCategory, resolution, status, parentKey, parentId
   */
  function detectColumns(headers, rows) {
    // People columns are excluded by name, and also by value (account ids) for unknown languages.
    const offered = headers.map((h, i) => i).filter((i) =>
      !isPeople(headers[i]) && !(share(columnValues(rows, i, 50), ACCOUNT_RE) >= 0.5));
    const mapping = {};
    const used = new Set();
    const notes = [];

    // 1. Parent columns by name, classified by value.
    const parentCols = offered
      .filter((i) => matchRank(headers[i], PARENT_EXCLUDE) < 0 && matchRank(headers[i], PARENT_NAMES) >= 0)
      .sort((x, y) => matchRank(headers[x], PARENT_NAMES) - matchRank(headers[y], PARENT_NAMES));
    mapping.parentKey = null;
    mapping.parentId = null;
    for (const i of parentCols) {
      const vals = columnValues(rows, i, 200);
      if (vals.length === 0) continue;
      if (mapping.parentKey == null && share(vals, KEY_RE) >= 0.9) { mapping.parentKey = i; used.add(i); }
      else if (mapping.parentId == null && share(vals, ID_RE) >= 0.9) { mapping.parentId = i; used.add(i); }
    }
    if (parentCols.length > 0 && mapping.parentKey == null && mapping.parentId == null) {
      notes.push('Parent columns were found but are empty.');
    }

    // 2. Named fields. Among several matches, prefer the better-ranked name,
    //    then the column with more values (duplicate column names happen).
    for (const field of Object.keys(FIELDS)) {
      let best = null;
      for (const i of offered) {
        if (used.has(i)) continue;
        const rank = matchRank(headers[i], FIELDS[field].names);
        if (rank < 0) continue;
        const filled = columnValues(rows, i, 500).length;
        if (!best || rank < best.rank || (rank === best.rank && filled > best.filled)) best = { i, rank, filled };
      }
      mapping[field] = best ? best.i : null;
      if (best) used.add(best.i);
    }

    // 3. Key by value if no header matched.
    if (mapping.key == null) {
      const byValue = offered.find((i) => !used.has(i) && share(columnValues(rows, i, 200), KEY_RE) >= 0.95);
      if (byValue != null) { mapping.key = byValue; used.add(byValue); notes.push('Key column was found by its values.'); }
    }
    // A key column that does not hold keys is wrong.
    if (mapping.key != null && share(columnValues(rows, mapping.key, 200), KEY_RE) < 0.9) {
      notes.push('The column chosen as key does not hold keys like ABC-12.');
      mapping.key = null;
    }

    const missing = [];
    if (mapping.key == null) missing.push('key');
    if (mapping.parentKey == null && mapping.parentId == null) missing.push('parent');
    if (mapping.parentKey == null && mapping.parentId != null && mapping.id == null) missing.push('id');
    if (mapping.start == null) missing.push('start');
    if (mapping.due == null) missing.push('due');

    return { mapping, missing, offered, notes };
  }

  EDC.columns = { FIELDS, detectColumns, isPeople, normalize, KEY_RE, ID_RE };
})(globalThis.EDC = globalThis.EDC || {});
