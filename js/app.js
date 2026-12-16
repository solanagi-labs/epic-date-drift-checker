/*
 * app.js — page wiring for P0 (load, column detection, date order).
 * All text from the file is inserted with textContent (never innerHTML).
 * The file name is never read or shown.
 */
(function (EDC) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { dates, columns, csv } = EDC;

  // Fields shown in the column table, in order. parentKey/parentId are separate rows.
  const ROWS = [
    ['key', 'Work item key', true],
    ['parentKey', 'Parent key', false],
    ['parentId', 'Parent id', false],
    ['id', 'Work item id', false],
    ['start', 'Start date', true],
    ['due', 'Due date', true],
    ['statusCategory', 'Status category', false],
    ['resolution', 'Resolution', false],
    ['summary', 'Summary', false],
    ['status', 'Status', false],
  ];

  // The table lives only in this closure and is replaced on every load.
  let table = null;
  let detected = null;
  let order = null;
  let counted = false;   // usage event sent for the current load

  function el(tag, text, cls) {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }

  function showError(msg) {
    const p = $('load-error');
    p.textContent = msg;
    p.hidden = !msg;
  }

  function loadText(text, source) {
    showError('');
    let t;
    try { t = csv.parseTable(text); } catch (e) { showError('Could not read the file as CSV.'); return; }
    if (t.headers.length === 0 || t.rows.length === 0) { showError('The file has no rows.'); return; }
    table = t;
    table.source = source;
    counted = false;
    if (t.errors) showError(`The CSV has ${t.errors} format problems (for example a broken quote). Some rows or columns may be read wrongly.`);
    detected = columns.detectColumns(table.headers, table.rows);
    // Drop the values of columns that are never offered (people), so they are not kept in memory.
    const keep = new Set(detected.offered);
    for (const row of table.rows) for (let i = 0; i < row.length; i++) if (!keep.has(i)) row[i] = '';
    order = null;
    renderColumns();
    refresh();
  }

  function renderColumns() {
    const tbody = $('column-table').querySelector('tbody');
    tbody.textContent = '';
    for (const [field, label] of ROWS) {
      const tr = el('tr');
      tr.appendChild(el('td', label));
      const td = el('td');
      const sel = el('select');
      sel.dataset.field = field;
      sel.appendChild(new Option('— none —', ''));
      for (const i of detected.offered) sel.appendChild(new Option(table.headers[i] || `(column ${i + 1})`, String(i)));
      sel.value = detected.mapping[field] == null ? '' : String(detected.mapping[field]);
      sel.addEventListener('change', () => {
        detected.mapping[field] = sel.value === '' ? null : Number(sel.value);
        order = null;
        refresh();
      });
      td.appendChild(sel);
      tr.appendChild(td);
      tr.appendChild(el('td', '', 'state'));
      tbody.appendChild(tr);
    }
    $('step-columns').hidden = false;
  }

  function missingFields(m) {
    const out = [];
    if (m.key == null) out.push('Work item key');
    if (m.parentKey == null && m.parentId == null) out.push('Parent key or Parent id');
    if (m.parentKey == null && m.parentId != null && m.id == null) out.push('Work item id (needed with Parent id)');
    if (m.start == null) out.push('Start date');
    if (m.due == null) out.push('Due date');
    return out;
  }

  function refresh() {
    const m = detected.mapping;
    // column states
    for (const tr of $('column-table').querySelectorAll('tr')) {
      const field = tr.querySelector('select').dataset.field;
      const row = ROWS.find((r) => r[0] === field);
      const st = tr.querySelector('td.state, td.ok, td.missing');
      const required = row[2] || (field === 'parentKey' && m.parentId == null) || (field === 'parentId' && m.parentKey == null);
      if (m[field] != null) { st.textContent = '✓'; st.className = 'ok'; }
      else if (required) { st.textContent = 'required'; st.className = 'missing'; }
      else { st.textContent = ''; st.className = 'state'; }
    }
    const notes = $('column-notes');
    notes.textContent = '';
    for (const n of detected.notes) notes.appendChild(el('li', n));
    if (m.statusCategory == null && m.resolution == null) {
      notes.appendChild(el('li', 'No Status category or Resolution column: "not done" cannot be judged.'));
    }

    // date order
    const det = dates.detectOrder(csv.dateValues(table, m));
    const select = $('order-select');
    const note = $('order-note');
    if (!det.needed) {
      order = null; select.disabled = true; select.value = ''; note.textContent = 'Not needed (month names or ISO dates).';
    } else if (order == null && det.order) {
      order = det.order; select.disabled = false; select.value = order; note.textContent = 'Detected from your dates.';
    } else if (order == null) {
      select.disabled = false; select.value = '';
      note.textContent = det.viable.length ? 'Your dates fit more than one order. Please choose.' : 'Dates do not fit a known order. Please choose.';
    }

    const missing = missingFields(m);
    if (missing.length || (det.needed && order == null)) {
      $('step-result').hidden = true;
      $('step-checks').hidden = true;
      $('step-export').hidden = true;
      if (missing.length) notes.appendChild(el('li', 'Required columns missing: ' + missing.join(', ')));
      return;
    }
    renderResult(det);
  }

  $('order-select').addEventListener('change', (e) => {
    order = e.target.value || null;
    refresh();
  });

  function renderResult(det) {
    const { records, invalidDates } = csv.extractRecords(table, detected.mapping, order);
    const withParent = records.filter((r) => r.parentKey || r.parentId).length;
    const datesRead = records.reduce((n, r) => n + (r.start != null) + (r.due != null), 0);
    const emptyDates = records.reduce((n, r) => n + (r.start == null && !r.invalid.includes('start')) + (r.due == null && !r.invalid.includes('due')), 0);

    const dl = $('read-summary');
    dl.textContent = '';
    const add = (k, v) => { dl.appendChild(el('dt', k)); dl.appendChild(el('dd', String(v))); };
    add('Rows', table.rows.length);
    add('Work items', records.length);
    add('With a parent', withParent);
    add('Dates read', datesRead);
    add('Empty dates', emptyDates);
    add('Unreadable dates', invalidDates.length);

    // Date range: a wrong year (e.g. a yy/MM/dd file read as dd/MM/yy) shows up here.
    const days = records.flatMap((r) => [r.start, r.due]).filter((d) => d != null);
    const range = days.length ? `${dates.toISO(Math.min(...days))} – ${dates.toISO(Math.max(...days))}` : '-';
    add('Date range', range);
    const thisYear = new Date().getUTCFullYear();
    const farOff = days.filter((d) => Math.abs(new Date(d * 86400000).getUTCFullYear() - thisYear) > 5).length;
    const warn = $('read-warnings');
    warn.textContent = '';
    if (farOff) warn.appendChild(el('li', `${farOff} dates are more than 5 years from today. If the years look wrong, change the date order.`));    warn.hidden = !warn.firstChild;

    const box = $('invalid-box');
    const list = $('invalid-list');
    list.textContent = '';
    box.hidden = invalidDates.length === 0;
    for (const x of invalidDates.slice(0, 5)) list.appendChild(el('li', `${x.field}: "${x.value}"`));

    // Diagnostics: structure only (column names, counts, order). No keys, summaries, values or file name.
    const m = detected.mapping;
    const lines = [
      'source: ' + table.source,
      'columns in file: ' + table.headers.length,
      'mapping:',
      ...ROWS.map(([f]) => `  ${f}: ${m[f] == null ? '-' : JSON.stringify(table.headers[m[f]])}`),
      'date order: ' + (det.needed ? `${order} (auto: ${det.order || 'undecided'}, viable: ${det.viable.join('/') || 'none'})` : 'not needed'),
      `rows: ${table.rows.length}, items: ${records.length}, with parent: ${withParent}`,
      `dates read: ${datesRead}, empty: ${emptyDates}, unreadable: ${invalidDates.length}`,
      `date range: ${range}, far from today: ${farOff}, csv format problems: ${table.errors}`,
      'notes: ' + (detected.notes.join(' | ') || '-'),
    ];
    $('diagnostics').textContent = lines.join('\n');
    $('step-result').hidden = false;
    const mm = detected.mapping;
    renderChecks(records, {
      source: table.source, hasStatusCategory: mm.statusCategory != null, hasResolution: mm.resolution != null,
    });
  }

  // ---- checks ----
  const TODAY = EDC.checks.todayFrom(location.search);
  const D = (d) => (d == null ? '—' : dates.toISO(d));

  function findingLines(r) {
    const f = r.findings;
    const out = [];
    for (const x of f.range) {
      if (x.code === '1a') out.push(`The parent has no ${x.side === 'start' ? 'start date' : 'due date'}.`);
      if (x.code === '1b') out.push(`The parent starts after its earliest child (start ${D(r.minStart)}).`);
      if (x.code === '1c') out.push(`The parent ends before its latest child (due ${D(r.maxDue)}).`);
    }
    for (const x of f.late) out.push(`${x.key} is due ${D(x.due)}, after the parent's due date.`);
    for (const x of f.parentOverdue) out.push(`${x.key} is not done, but the parent's due date (${D(r.due)}) has passed.`);
    for (const x of f.overdue) out.push(`${x.key} is overdue (due ${D(x.due)}, not done).`);
    for (const x of f.missing) {
      out.push(`${x.key} has no ${x.fields.length === 2 ? 'start or due date' : x.fields[0] === 'start' ? 'start date' : 'due date'}.`);
    }
    for (const x of f.badOrder) out.push(`${x.key} starts after it is due.`);
    for (const x of f.info) {
      out.push(x.side === 'due'
        ? `Info: the parent's due date is ${x.days} days later than its latest child's.`
        : `Info: the parent's start date is ${x.days} days earlier than its earliest child's.`);
    }
    return out;
  }

  function fixLine(r) {
    const parts = [];
    if (r.fix.start) parts.push(`set Start date → ${D(r.fix.start.value)}`);
    if (r.fix.due) parts.push(`set Due date → ${D(r.fix.due.value)}`);
    const partial = (r.fix.start && r.fix.start.partial) || (r.fix.due && r.fix.due.partial);
    const emptyNoHint = r.findings.range.some((x) => x.code === '1a' && !r.fix[x.side]);
    if (!parts.length) return emptyNoHint ? 'No date to suggest — the children have no dates.' : '';
    let s = 'Suggested fix: ' + parts.join(', ');
    if (partial) s += ' (from the children that have dates)';
    if (emptyNoHint) s += '. The other date cannot be suggested — the children have none.';
    return s;
  }

  // ---- filters and exports (P1) ----
  let lastRes = null, lastRecords = [], exportedKinds = new Set(), activeFilter = 'all';
  const FILTERS = [['all', 'All'], ['range', 'Out of range'], ['late', 'Late vs parent'], ['overdue', 'Overdue'],
    ['missing', 'Missing dates'], ['info', 'Info'], ['ok', 'OK']];

  function applyFilter() {
    for (const box of $('parent-list').children) {
      box.hidden = activeFilter !== 'all' && !box.dataset.cats.split(' ').includes(activeFilter);
    }
    for (const b of $('filters').children) b.setAttribute('aria-pressed', String(b.dataset.f === activeFilter));
  }

  function renderFilters(res) {
    const bar = $('filters');
    bar.textContent = '';
    const count = (f) => (f === 'all' ? res.results.length : res.results.filter((r) => EDC.exporter.categories(r).includes(f)).length);
    for (const [f, label] of FILTERS) {
      const n = count(f);
      if (f !== 'all' && n === 0) continue;
      const b = el('button', label, 'tab');   // no count here: the tiles above count items, the tabs filter parents
      b.type = 'button';
      b.dataset.f = f;
      b.addEventListener('click', () => { activeFilter = f; applyFilter(); });
      bar.appendChild(b);
    }
    activeFilter = 'all';
    applyFilter();
  }

  function noteExport(kind, msg) {
    $('export-status').textContent = msg;
    if (!exportedKinds.has(kind)) { exportedKinds.add(kind); EDC.track.exported(kind); }
  }

  function copyText(text, kind, msg) {
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      if (ok) noteExport(kind, msg); else $('export-status').textContent = 'Could not copy. Your browser blocked the clipboard.';
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => noteExport(kind, msg), fallback);
    } else fallback();
  }

  $('dl-csv').addEventListener('click', () => {
    if (!lastRes) return;
    const rows = EDC.exporter.buildRows(lastRes, lastRecords, { withSummary: $('with-summary').checked });
    const blob = new Blob([EDC.exporter.buildCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `epic-date-drift-${D(TODAY.day)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    noteExport('csv', `Downloaded ${rows.length} rows.`);
  });
  $('copy-fix').addEventListener('click', () => {
    if (!lastRes) return;
    copyText(EDC.exporter.buildFixText(lastRes, lastRecords, { withSummary: $('with-summary').checked }), 'fixlist', 'Fix list copied.');
  });
  $('copy-jql').addEventListener('click', () => {
    if (!lastRes) return;
    copyText(EDC.exporter.buildJql(lastRes.results), 'jql', 'JQL for all flagged work items copied. Paste it into the Jira search.');
  });

  // opts: { source: 'file' | 'sample' | 'jira', hasStatusCategory, hasResolution }
  function renderChecks(records, opts) {
    const res = EDC.checks.runChecks(records, {
      today: TODAY.day, hasStatusCategory: opts.hasStatusCategory, hasResolution: opts.hasResolution,
    });
    $('today-line').textContent = `Today: ${D(TODAY.day)}${TODAY.fixed ? ' (set by ?today=)' : ''}. Done children are included in the date range.`;

    const tot = $('totals');
    tot.textContent = '';
    const t = res.totals;
    for (const [k, v] of [['Parents', t.parents], ['Out of range', t.outOfRange], ['Late vs parent', t.lateVsParent],
      ['Overdue', t.overdue], ['Missing dates', t.missingDates], ['Info', t.info], ['OK', t.ok]]) {
      const div = el('div'); div.appendChild(el('dt', k)); div.appendChild(el('dd', String(v))); tot.appendChild(div);
    }

    const notes = $('check-notes');
    notes.textContent = '';
    if (!res.doneKnown) notes.appendChild(el('li', 'No Status category or Resolution column, so "not done" checks were skipped.'));
    if (res.orphans.length) notes.appendChild(el('li', `${res.orphans.length} work items point to a parent that is not in this ${opts.source === 'jira' ? 'search' : 'CSV'}: ${res.orphans.slice(0, 10).join(', ')}${res.orphans.length > 10 ? ', …' : ''}`));
    if (t.parents === 0) notes.appendChild(el('li', opts.source === 'jira' ? 'No parent with children was found. Make sure the JQL includes both parents and their children.' : 'No parent with children was found. Check the Parent columns.'));

    const list = $('parent-list');
    list.textContent = '';
    for (const r of res.results) {
      const box = el('details', null, 'parent ' + r.severity);
      box.dataset.cats = EDC.exporter.categories(r).join(' ');
      box.open = r.severity === 'red' || r.severity === 'yellow';
      const sum = el('summary');
      sum.appendChild(el('span', { red: 'Fix', yellow: 'Check', grey: 'Info', ok: 'OK' }[r.severity], 'sev'));
      sum.appendChild(el('span', r.key + (r.summary ? '  ' + r.summary : ''), 'mono'));
      box.appendChild(sum);
      box.appendChild(el('p', `Parent ${D(r.start)} – ${D(r.due)}  |  Children ${D(r.minStart)} – ${D(r.maxDue)}  (${r.childCount} ${r.childCount === 1 ? "child" : "children"})`, 'mono'));
      const fx = fixLine(r);
      if (fx) box.appendChild(el('p', fx, 'fix'));
      const ul = el('ul');
      for (const line of findingLines(r)) ul.appendChild(el('li', line));
      if (ul.firstChild) box.appendChild(ul);
      if (r.severity !== 'ok') {
        const b = el('button', 'Copy JQL', 'small');
        b.type = 'button';
        b.addEventListener('click', () => copyText(EDC.exporter.buildJql([r]), 'jql', `JQL for ${r.key} copied.`));
        box.appendChild(b);
      }
      list.appendChild(box);
    }
    lastRes = res; lastRecords = records; exportedKinds = new Set();
    renderFilters(res);
    $('export-status').textContent = '';
    $('step-checks').hidden = false;
    $('step-export').hidden = t.parents === 0;

    // Usage count: once per load, only when a check actually produced results.
    if (!counted && t.parents > 0) {
      counted = true;
      if (opts.source === 'sample') EDC.track.sampleChecked();
      else if (opts.source === 'jira') EDC.track.bookmarkletChecked(records.length);
      else EDC.track.csvChecked(records.length);
    }
  }

  // ---- inputs ----
  function readFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadText(reader.result, 'file');
    reader.onerror = () => showError('Could not read the file.');
    reader.readAsText(file, 'utf-8');
  }
  $('file').addEventListener('change', (e) => { readFile(e.target.files[0]); e.target.value = ''; });
  const drop = $('drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('over');
    readFile(e.dataTransfer.files[0]);
  });
  $('sample').addEventListener('click', () => loadText(EDC.SAMPLE_CSV, 'sample'));

  // ---- data from the bookmarklet (opened from a Jira page) ----
  // Only messages from a Jira Cloud origin that is our opener are accepted.
  const JIRA_ORIGIN = /^https:\/\/[a-z0-9][a-z0-9-]*\.(atlassian\.net|jira\.com)$/;

  function jiraStatus(msg, isError) {
    const p = $('jira-status');
    p.textContent = msg;
    p.className = isError ? 'error' : 'hint';
    $('step-jira').hidden = false;
  }

  function toDay(v) {
    if (typeof v !== 'string' || !v) return null;
    const p = dates.parseDate(v.slice(0, 10), null);
    return p.day != null ? p.day : null;
  }

  function loadFromJira(data) {
    const items = Array.isArray(data.items) ? data.items.slice(0, 20000) : [];
    const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
    const records = items
      .filter((x) => x && columns.KEY_RE.test(str(x.key)))
      .map((x) => ({
        key: str(x.key), id: str(x.id), summary: str(x.summary),
        parentKey: columns.KEY_RE.test(str(x.parentKey)) ? str(x.parentKey) : '',
        parentId: /^\d+$/.test(str(x.parentId)) ? str(x.parentId) : '',
        statusCategory: str(x.statusCategory), resolution: str(x.resolution), status: '',
        start: toDay(x.start), due: toDay(x.due), invalid: [],
      }));
    // A new source replaces any CSV on screen.
    table = null; detected = null; counted = false;
    $('step-columns').hidden = true;
    $('step-result').hidden = true;
    const notes = [`Read ${records.length} work items from Jira.`];
    notes.push(data.startField ? `Start date field: "${str(data.startField)}".` : 'No start date field was found, so start dates are treated as empty.');
    if (data.truncated) notes.push(`Only the first ${Number(data.max) || records.length} work items were read. Narrow the JQL to check the rest.`);
    jiraStatus(notes.join(' '), false);
    renderChecks(records, { source: 'jira', hasStatusCategory: true, hasResolution: true });
  }

  function jiraError(data) {
    const s = Number(data.status) || 0;
    const msg = s === 400 ? 'Jira rejected the JQL. Fix the query and press "Check" again.'
      : s === 401 || s === 403 ? 'Jira refused the request. Make sure you are logged in and can see these work items.'
        : s === 429 ? 'Jira is limiting requests right now. Wait a minute and try again.'
          : `Could not read from Jira${s ? ` (HTTP ${s})` : ''}. Try again, or use the CSV export.`;
    jiraStatus(msg, true);
  }

  let jiraOrigin = null;   // set once the bookmarklet on a Jira page says hello

  function setRunEnabled(on) { $('jql-run').disabled = !on; }

  window.addEventListener('message', (e) => {
    if (!JIRA_ORIGIN.test(e.origin) || e.source !== window.opener) return;
    if (jiraOrigin && e.origin !== jiraOrigin) return;
    const d = e.data;
    if (!d || d.v !== 1) return;
    if (d.type === 'edc-ping') {
      window.opener.postMessage({ type: 'edc-ready', v: 1 }, e.origin);   // carries no data
    } else if (d.type === 'edc-hello') {
      jiraOrigin = e.origin;
      const key = typeof d.project === 'string' && /^[A-Z][A-Z0-9_]*$/.test(d.project) ? d.project : '';
      if (!$('jql').value) $('jql').value = key ? `project = "${key}" ORDER BY key` : '';
      jiraStatus('Connected to your Jira site. Check the JQL and press "Check".', false);
      setRunEnabled(true);
    } else if (d.type === 'edc-data') {
      setRunEnabled(true);
      loadFromJira(d);
    } else if (d.type === 'edc-error') {
      setRunEnabled(true);
      jiraError(d);
    }
  });

  $('jql-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const jql = $('jql').value.trim();
    if (!jiraOrigin || !window.opener) { jiraStatus('The Jira tab was closed. Click the bookmark on a Jira page again.', true); return; }
    if (!jql) { jiraStatus('Please enter a JQL query.', true); return; }
    setRunEnabled(false);
    jiraStatus('Reading work items from Jira…', false);
    window.opener.postMessage({ type: 'edc-run', v: 1, jql }, jiraOrigin);
  });

  if (location.hash === '#from-jira') {
    $('step-jira').hidden = false;
    setRunEnabled(false);
    if (window.opener) {
      jiraStatus('Connecting to Jira…', false);
      window.opener.postMessage({ type: 'edc-ready', v: 1 }, '*');   // carries no data
    } else {
      jiraStatus('This window lost its connection to Jira (some Jira sites block it). Please use the CSV export instead.', true);
    }
  }

  // Bookmarklet install link (dragged to the bookmarks bar; clicking it here does nothing).
  const bm = $('bookmarklet');
  // The link gets an href only when the source loaded, so an empty link cannot be dragged by mistake.
  if (bm && EDC.bookmarkletSource) bm.href = 'javascript:' + encodeURIComponent('(' + EDC.bookmarkletSource + ')()');
  else if (bm) $('bm-hint').textContent = 'The bookmarklet did not load. Reload this page with Ctrl+Shift+R (Cmd+Shift+R on a Mac).';
  if (bm && !EDC.bookmarkletSource) $('bm-hint').hidden = false;
  if (bm) bm.addEventListener('click', (e) => { e.preventDefault(); $('bm-hint').hidden = false; });

  $('dev-banner').hidden = !EDC.track.isDev();
  EDC.track.pageView();
})(globalThis.EDC);
