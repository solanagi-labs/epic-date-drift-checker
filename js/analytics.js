/*
 * analytics.js — anonymous usage counts with GoatCounter (no cookies).
 *
 * Counted: page_view, csv_checked / bookmarklet_checked (with a row-count range), sample_checked, export.
 * Never sent: anything from the CSV (keys, summaries, column names, values, file name).
 * Your own visits: open the page once with ?dev=1 and this browser stops counting
 * (remembered in localStorage); ?dev=0 turns counting back on.
 * count.js itself never counts pages opened from file:// or localhost.
 */
(function (EDC) {
  'use strict';

  let dev = false;
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('dev') === '1') localStorage.setItem('edc-dev', '1');
    if (q.get('dev') === '0') localStorage.removeItem('edc-dev');
    dev = localStorage.getItem('edc-dev') === '1';
  } catch (e) {
    dev = /[?&]dev=1(&|$)/.test(location.search);
  }

  // Never send a Jira site address (it names the user's company). Other referrers
  // (for example community.atlassian.com or reddit.com) are kept: they show which channel worked.
  function safeReferrer() {
    try {
      if (!document.referrer) return '';
      const host = new URL(document.referrer).hostname;
      if (/(^|\.)(atlassian\.net|jira\.com)$/.test(host)) return 'jira-site';
      return document.referrer;
    } catch (e) { return ''; }
  }

  function send(vars) {
    if (dev) return;
    vars.referrer = safeReferrer();
    const gc = globalThis.goatcounter;
    if (!gc || typeof gc.count !== 'function') return;   // blocked or not loaded: fine
    try { gc.count(vars); } catch (e) { /* never break the page */ }
  }

  function rowBucket(n) { return n < 100 ? '1-99' : n < 1000 ? '100-999' : '1000+'; }

  EDC.track = {
    isDev: () => dev,
    pageView() { send({ path: location.pathname || '/', title: 'Epic Date Drift Checker' }); },
    csvChecked(rows) { send({ path: 'csv_checked', title: 'rows ' + rowBucket(rows), event: true }); },
    bookmarkletChecked(rows) { send({ path: 'bookmarklet_checked', title: 'rows ' + rowBucket(rows), event: true }); },
    sampleChecked() { send({ path: 'sample_checked', title: 'sample', event: true }); },
    exported(kind) { send({ path: 'export', title: String(kind || ''), event: true }); },
    rowBucket,
  };
})(globalThis.EDC = globalThis.EDC || {});
