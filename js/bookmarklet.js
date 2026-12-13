/*
 * bookmarklet.js — the source of the "Check dates in Jira" bookmarklet.
 *
 * The function below is NOT run on this page. app.js turns its source text into
 * a javascript: link that the user drags to the bookmarks bar. When clicked on a
 * Jira Cloud page it:
 *   1. opens the checker page in a new window at once (browsers block pop-ups
 *      opened later, for example after a prompt),
 *   2. tells the checker the project key from the current URL (for a default JQL),
 *   3. when the checker sends a JQL query, reads work items with the user's own
 *      Jira login (read only; Jira is never changed),
 *   4. hands them back with postMessage, addressed only to the checker's origin.
 * Nothing goes through any server other than Jira itself.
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
    var w = window.open(TOOL + '#from-jira', 'edc-checker');
    if (!w) { alert('Epic Date Drift Checker: the checker window was blocked. Allow pop-ups for this Jira site and try again.'); return; }

    var m = location.pathname.match(/\/projects\/([A-Z][A-Z0-9_]*)/) ||
      location.pathname.match(/\/browse\/([A-Z][A-Z0-9_]*)-\d+/) ||
      location.search.match(/[?&](?:project|projectKey)=([A-Z][A-Z0-9_]*)/);
    var project = m ? m[1] : '';
    var connected = false, busy = false;

    function reply(msg) { try { w.postMessage(msg, TOOL_ORIGIN); } catch (e) { /* window closed */ } }

    function getJSON(url) {
      return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) {
        if (!r.ok) { var err = new Error('HTTP ' + r.status); err.status = r.status; throw err; }
        return r.json();
      });
    }
    function norm(s) { return String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }

    function run(jql) {
      busy = true;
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
          reply({ type: 'edc-data', v: 1, items: items, startField: start ? start.name : null, truncated: truncated, max: MAX });
        });
      }).catch(function (err) {
        reply({ type: 'edc-error', v: 1, status: (err && err.status) || 0 });
      }).then(function () { busy = false; });
    }

    // Clicking the bookmark again re-opens the same window; drop the previous listener first.
    if (typeof window.__edcStop === 'function') window.__edcStop();
    function onMessage(e) {
      if (e.origin !== TOOL_ORIGIN || e.source !== w || !e.data || e.data.v !== 1) return;
      if (e.data.type === 'edc-ready') {
        if (connected) return;
        connected = true;
        clearInterval(ping);
        reply({ type: 'edc-hello', v: 1, project: project });
      } else if (e.data.type === 'edc-run' && typeof e.data.jql === 'string' && !busy) {
        run(e.data.jql.trim());
      }
    }
    window.addEventListener('message', onMessage);
    // Ask the checker window to answer. It is repeated because the window may still be loading,
    // and because a window that was already open is not reloaded by a second click.
    var ping = setInterval(function () { reply({ type: 'edc-ping', v: 1 }); }, 500);
    window.__edcStop = function () { clearInterval(ping); window.removeEventListener('message', onMessage); };
    setTimeout(function () {
      if (!connected) {
        clearInterval(ping);
        alert('Epic Date Drift Checker: could not connect to the checker window. ' +
          'Your Jira site may block this. Please use the CSV export instead.');
      }
    }, WAIT_MS);
  }

  EDC.bookmarkletSource = edcBookmarklet.toString();
})(globalThis.EDC = globalThis.EDC || {});
