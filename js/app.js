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
      if (missing.length) notes.appendChild(el('li', 'Missing: ' + missing.join(', ')));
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
    renderChecks(records);
  }

  // ---- checks ----
  const TODAY = EDC.checks.todayFrom(location.search);
  const D = (d) => (d == null ? '—' : dates.toISO(d));

  function findingLines(r) {
    const f = r.findings;
    const out = [];
    for (const x of f.range) {
      if (x.code === '1a') out.push(`Parent ${x.side === 'start' ? 'Start date' : 'Due date'} is empty.`);
      if (x.code === '1b') out.push(`Parent starts after its earliest child (${D(r.minStart)}).`);
      if (x.code === '1c') out.push(`Parent ends before its latest child (${D(r.maxDue)}).`);
    }
    for (const x of f.late) out.push(`${x.key} is due after the parent (${D(x.due)}).`);
    for (const x of f.parentOverdue) out.push(`${x.key} is not done, but the parent's due date (${D(r.due)}) has passed.`);
    for (const x of f.overdue) out.push(`${x.key} is overdue (due ${D(x.due)}, not done).`);
    for (const x of f.missing) {
      out.push(`${x.key} has no ${x.fields.length === 2 ? 'start or due date' : x.fields[0] === 'start' ? 'start date' : 'due date'}.`);
    }
    for (const x of f.badOrder) out.push(`${x.key} starts after it is due.`);
    for (const x of f.info) {
      out.push(x.side === 'due'
        ? `Info: parent due date is ${x.days} days later than its latest child.`
        : `Info: parent start date is ${x.days} days earlier than its earliest child.`);
    }
    return out;
  }

  function fixLine(r) {
    const parts = [];
    if (r.fix.start) parts.push(`set Start date → ${D(r.fix.start.value)}`);
    if (r.fix.due) parts.push(`set Due date → ${D(r.fix.due.value)}`);
    const partial = (r.fix.start && r.fix.start.partial) || (r.fix.due && r.fix.due.partial);
    const emptyNoHint = r.findings.range.some((x) => x.code === '1a' && !r.fix[x.side]);
    if (!parts.length) return emptyNoHint ? 'Fix: no suggestion — the children have no dates for this.' : '';
    let s = 'Fix: ' + parts.join(', ');
    if (partial) s += ' (based only on children that have dates)';
    if (emptyNoHint) s += '. The other date cannot be suggested — the children have no dates for it.';
    return s;
  }

  function renderChecks(records) {
    const m = detected.mapping;
    const res = EDC.checks.runChecks(records, {
      today: TODAY.day, hasStatusCategory: m.statusCategory != null, hasResolution: m.resolution != null,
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
    if (res.orphans.length) notes.appendChild(el('li', `${res.orphans.length} work items point to a parent that is not in this CSV: ${res.orphans.slice(0, 10).join(', ')}${res.orphans.length > 10 ? ', …' : ''}`));
    if (t.parents === 0) notes.appendChild(el('li', 'No parent with children was found. Check the Parent columns.'));

    const list = $('parent-list');
    list.textContent = '';
    for (const r of res.results) {
      const box = el('details', null, 'parent ' + r.severity);
      box.open = r.severity === 'red' || r.severity === 'yellow';
      const sum = el('summary');
      sum.appendChild(el('span', r.severity === 'ok' ? 'OK' : r.severity, 'sev'));
      sum.appendChild(el('span', r.key + (r.summary ? '  ' + r.summary : ''), 'mono'));
      box.appendChild(sum);
      box.appendChild(el('p', `Parent ${D(r.start)} – ${D(r.due)}  |  Children ${D(r.minStart)} – ${D(r.maxDue)}  (${r.childCount} ${r.childCount === 1 ? "child" : "children"})`, 'mono'));
      const fx = fixLine(r);
      if (fx) box.appendChild(el('p', fx, 'fix'));
      const ul = el('ul');
      for (const line of findingLines(r)) ul.appendChild(el('li', line));
      if (ul.firstChild) box.appendChild(ul);
      list.appendChild(box);
    }
    $('step-checks').hidden = false;

    // Usage count: once per load, only when a check actually produced results.
    if (!counted && t.parents > 0) {
      counted = true;
      if (table.source === 'sample') EDC.track.sampleChecked();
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

  $('dev-banner').hidden = !EDC.track.isDev();
  EDC.track.pageView();
})(globalThis.EDC);
