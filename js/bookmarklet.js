/*
 * bookmarklet.js — the source of the "Check dates in Jira" bookmarklet.
 *
 * The function below is NOT run on this page. app.js turns its source text into
 * a javascript: link that the user drags to the bookmarks bar. When clicked on a
 * Jira Cloud page it:
 *   1. asks for a JQL query (default: the project in the current URL),
 *   2. opens the checker page in a new window,
 *   3. reads work items with the user's own Jira login (read only; Jira is never changed),
 *   4. hands them to the checker window with postMessage, addressed only to the
 *      checker's origin. Nothing goes through any server other than Jira itself.
 * Only these fields are requested: summary, parent, due date, status (category),
 * resolution and the start date field. No people fields.
 * It must stay self-contained (no outside variables), because only its text is used.
 */
(function (EDC) {
  'use strict';

  function edcBookmarklet() {
    var TOOL = 'https://solanagi-labs.github.io/epic-date-drift-checker/';
    var TOOL_ORIGIN = 'https://solanagi-labs.github.io';
    var MAX = 5000;
    var PAGE = 100;
    var WAIT_MS = 20000;
    var START_NAMES = ['start date', 'target start', '開始日', 'startdatum', 'date de début', 'fecha de inicio', 'data de início'];

    if (!/\.(atlassian\.net|jira\.com)$/.test(location.hostname)) {
      alert('Epic Date Drift Checker: open a Jira Cloud page (…atlassian.net) and click the bookmark there.');
      return;
    }
    var m = location.pathname.match(/\/projects\/([A-Z][A-Z0-9_]*)/) ||
      location.pathname.match(/\/browse\/([A-Z][A-Z0-9_]*)-\d+/) ||
      location.search.match(/[?&](?:project|projectKey)=([A-Z][A-Z0-9_]*)/);
    var jql = prompt('Epic Date Drift Checker\n\nWhich work items should be checked? (JQL)\n' +
      'Include both the parents and their children.', m ? 'project = "' + m[1] + '" ORDER BY key' : '');
    if (jql === null) return;
    jql = jql.trim();
    if (!jql) { alert('Epic Date Drift Checker: please enter a JQL query.'); return; }

    var w = window.open(TOOL + '#from-jira', 'edc-checker');
    if (!w) { alert('Epic Date Drift Checker: the checker window was blocked. Allow pop-ups for this Jira site and try again.'); return; }

    var ready = false, payload = null, sent = false;
    function send() {
      if (ready && payload && !sent) { sent = true; w.postMessage(payload, TOOL_ORIGIN); }
    }
    function onMessage(e) {
      if (e.origin === TOOL_ORIGIN && e.source === w && e.data && e.data.type === 'edc-ready') {
        ready = true;
        window.removeEventListener('message', onMessage);
        send();
      }
    }
    window.addEventListener('message', onMessage);
    setTimeout(function () {
      if (!ready) {
        window.removeEventListener('message', onMessage);
        alert('Epic Date Drift Checker: could not connect to the checker window. ' +
          'Your Jira site may block this. Please use the CSV export instead.');
      }
    }, WAIT_MS);

    function getJSON(url) {
      return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) {
        if (!r.ok) { var err = new Error('HTTP ' + r.status); err.status = r.status; throw err; }
        return r.json();
      });
    }
    function norm(s) { return String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }

    getJSON('/rest/api/3/field').then(function (fields) {
      var dateFields = (fields || []).filter(function (f) { return f && f.custom && f.schema && f.schema.type === 'date'; });
      var start = null;
      for (var i = 0; i < START_NAMES.length && !start; i++) {
        for (var j = 0; j < dateFields.length && !start; j++) {
          if (norm(dateFields[j].name) === norm(START_NAMES[i])) start = dateFields[j];
        }
      }
      if (!start) {
        for (var k = 0; k < dateFields.length && !start; k++) if (/start|開始/i.test(dateFields[k].name)) start = dateFields[k];
      }
      var fieldList = ['summary', 'parent', 'duedate', 'status', 'resolution'].concat(start ? [start.id] : []);
      var items = [], seen = {}, token = null, truncated = false;

      function page() {
        var url = '/rest/api/3/search/jql?jql=' + encodeURIComponent(jql) + '&maxResults=' + PAGE +
          '&fields=' + encodeURIComponent(fieldList.join(',')) + (token ? '&nextPageToken=' + encodeURIComponent(token) : '');
        return getJSON(url).then(function (res) {
          var added = 0;
          (res.issues || []).forEach(function (it) {
            if (!it || seen[it.key]) return;
            seen[it.key] = true; added++;
            var f = it.fields || {};
            items.push({
              key: it.key, id: String(it.id || ''), summary: f.summary || '',
              parentKey: (f.parent && f.parent.key) || '', parentId: f.parent && f.parent.id ? String(f.parent.id) : '',
              start: (start && f[start.id]) || '', due: f.duedate || '',
              statusCategory: (f.status && f.status.statusCategory && f.status.statusCategory.key) || '',
              resolution: (f.resolution && f.resolution.name) || '',
            });
          });
          if (items.length >= MAX) { truncated = !res.isLast || items.length > MAX; items = items.slice(0, MAX); return; }
          // Stop on the last page, and also if Jira repeats a token or returns nothing new.
          if (res.isLast || !res.nextPageToken || res.nextPageToken === token || added === 0) return;
          token = res.nextPageToken;
          return page();
        });
      }
      return page().then(function () {
        payload = { type: 'edc-data', v: 1, items: items, startField: start ? start.name : null, truncated: truncated, max: MAX };
        send();
      });
    }).catch(function (err) {
      payload = { type: 'edc-error', v: 1, status: (err && err.status) || 0 };
      send();
    });
  }

  EDC.bookmarkletSource = edcBookmarklet.toString();
})(globalThis.EDC = globalThis.EDC || {});
