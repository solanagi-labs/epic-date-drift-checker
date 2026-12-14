# Epic Date Drift Checker for Jira

Find epics whose dates don't match their child work items — in your browser, from a Jira CSV export.
Your CSV never leaves your computer.

Status: **work in progress** — CSV loading, column detection, date parsing and the checks
(parent dates vs children, children later than the parent, overdue children, missing dates) work.
A bookmarklet reads the same data from Jira Cloud without a CSV (see the page).
Results can be exported as a CSV (formula-safe, UTF-8 with BOM), a plain-text fix list, and JQL to open the flagged work items in Jira.

## Run locally
Open `index.html` in a browser. No build step, no server needed.

## Tests
`node test/run.js` (Node 18+, no install).

## Privacy
- The page's Content-Security-Policy allows only one outbound connection: the anonymous usage counter
  ([GoatCounter](https://www.goatcounter.com/help/privacy), no cookies; only path, referrer and event name are stored). It counts page views and
  `csv_checked` / `sample_checked` / `export` events (with a row-count range only). Nothing from your CSV is sent.
- `count.js` is served from this repository (`vendor/goatcounter-count.js`, ISC license), not from a third-party CDN.
- Opening the page with `?dev=1` turns counting off in that browser (until `?dev=0`). Local files are never counted.
- Only the mapped columns are read. People columns (assignee, reporter, …) are never read or shown.
- Work type names are not used; the hierarchy comes from the parent key / parent id only.

## Layout
- `js/dates.js` — date parsing (day/month order decided from the values; time discarded)
- `js/columns.js` — multilingual column detection; parent columns classified by value
- `js/csvload.js` — CSV → minimal records
- `js/checks.js` — the checks per parent
- `js/export.js` — results CSV, fix list, JQL, filter categories
- `js/bookmarklet.js` — source of the bookmarklet (read-only Jira REST calls, hands data over with postMessage)
- `js/analytics.js` — anonymous usage counts (a Jira site address is never sent as referrer)
- `js/app.js` — page wiring
- `vendor/papaparse.min.js` — Papa Parse 5.7.1 (MIT, see `vendor/papaparse.LICENSE`)

## License
MIT
