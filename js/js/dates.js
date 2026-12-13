/*
 * dates.js — parse Jira CSV date values without trusting a fixed format.
 *
 * Jira writes dates in the exporting user's format, for example
 *   "20/12/26 12:00 午前"   (dd/MM/yy + Japanese AM/PM)
 *   "06/Dec/26 12:00 AM"    (dd/MMM/yy, Jira default)
 *   "2026-12-06"            (ISO)
 * Time of day is always discarded. Day/month order for all-numeric values is
 * decided from the values themselves (detectOrder); if the values cannot
 * decide it, the caller must ask the user.
 *
 * A date is represented as a UTC day number (days since 1970-01-01).
 */
(function (EDC) {
  'use strict';

  // Month names / abbreviations seen in Jira exports (lower case, no dot).
  const MONTHS = {
    // en
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8,
    sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
    january: 1, february: 2, march: 3, april: 4, june: 6, july: 7,
    august: 8, september: 9, october: 10, november: 11, december: 12,
    // de
    jän: 1, mär: 3, mai: 5, okt: 10, dez: 12,
    // fr
    janv: 1, févr: 2, fevr: 2, mars: 3, avr: 4, juin: 6, juil: 7,
    août: 8, aout: 8, déc: 12,
    // es / pt / it
    ene: 1, abr: 4, ago: 8, dic: 12, fev: 2, set: 9, out: 10,
    gen: 1, mag: 5, giu: 6, lug: 7, ott: 10,
  };

  const ORDERS = ['DMY', 'MDY', 'YMD'];

  function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
  function daysIn(y, m) { return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }

  function toDay(y, m, d) {
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (y < 100) y += 2000;              // Jira two-digit years are 20xx
    if (y < 1900 || y > 2200) return null;
    if (m < 1 || m > 12) return null;
    if (d < 1 || d > daysIn(y, m)) return null;
    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
  }

  function toISO(day) {
    if (day == null) return '';
    const dt = new Date(day * 86400000);
    return dt.toISOString().slice(0, 10);
  }

  function monthFromToken(tok) {
    const t = tok.toLowerCase().replace(/\.$/, '').replace(/[月월]$/, '');
    if (/^\d{1,2}$/.test(t)) return parseInt(t, 10);
    return Object.prototype.hasOwnProperty.call(MONTHS, t) ? MONTHS[t] : null;
  }

  /**
   * Split a raw value into date parts. Returns
   *   null                                  for empty values
   *   { kind: 'explicit', y, m, d }         when the order is unambiguous
   *   { kind: 'numeric', nums: [a, b, c] }  when day/month order is needed
   *   { kind: 'bad' }                       when it does not look like a date
   */
  function splitDate(raw) {
    if (raw == null) return null;
    let s = String(raw).normalize('NFKC').trim();
    if (!s) return null;

    // 2026年12月20日 (time after it is ignored)
    let m = s.match(/^(\d{2,4})年\s*(\d{1,2})月\s*(\d{1,2})日/);
    if (m) return { kind: 'explicit', y: +m[1], m: +m[2], d: +m[3] };

    // ISO date-time: keep only the date part ("2026-12-06T10:00" -> "2026-12-06").
    s = s.replace(/^(\d{4}-\d{1,2}-\d{1,2})T.*$/, '$1');

    // Drop a trailing dot on month names before splitting ("déc./26" -> "déc/26").
    s = s.replace(/([^\d\s/.\-])\.(?=[/.\-\s])/g, '$1');

    m = s.match(/^([^\s/.\-]+)[/.\-]\s?([^\s/.\-]+)[/.\-]\s?(\d{2,4})(?=$|[\s,])/);
    if (!m) return { kind: 'bad' };
    const [a, b, c] = [m[1], m[2], m[3]];

    const aNum = /^\d{1,4}$/.test(a);
    const bNum = /^\d{1,2}$/.test(b);

    // A month name in the middle: dd/MMM/yy (Jira default).
    if (aNum && !bNum) {
      const mon = monthFromToken(b);
      if (mon == null || a.length > 2) return { kind: 'bad' };
      return { kind: 'explicit', y: +c, m: mon, d: +a };
    }
    // A month name first: MMM/dd/yy.
    if (!aNum && bNum) {
      const mon = monthFromToken(a);
      if (mon == null) return { kind: 'bad' };
      return { kind: 'explicit', y: +c, m: mon, d: +b };
    }
    if (!aNum || !bNum) {
      // e.g. "20/12月/26": month token with a suffix
      const mon = monthFromToken(b);
      if (aNum && mon != null) return { kind: 'explicit', y: +c, m: mon, d: +a };
      return { kind: 'bad' };
    }
    // Four-digit year first: always Y-M-D.
    if (a.length === 4) return { kind: 'explicit', y: +a, m: +b, d: +c };
    if (a.length > 2) return { kind: 'bad' };
    return { kind: 'numeric', nums: [+a, +b, +c] };
  }

  function dayFromNumeric(nums, order) {
    const [a, b, c] = nums;
    if (order === 'DMY') return toDay(c, b, a);
    if (order === 'MDY') return toDay(c, a, b);
    if (order === 'YMD') return toDay(a, b, c);
    return null;
  }

  /**
   * Decide the day/month order from all date values in the file.
   * Only DMY and MDY are tried automatically (Jira's numeric formats put the
   * year last); YMD with a two-digit year is offered only as a manual choice.
   *
   * Returns { needed, order, viable, invalid }
   *   needed  — false when no value needs an order (all explicit / empty)
   *   order   — the decided order, or null when the user must choose
   *   viable  — orders under which every numeric value is a valid date
   */
  function detectOrder(values) {
    const numeric = [];
    for (const v of values) {
      const p = splitDate(v);
      if (p && p.kind === 'numeric') numeric.push(p.nums);
    }
    if (numeric.length === 0) return { needed: false, order: null, viable: [] };

    const viable = ['DMY', 'MDY'].filter((o) => numeric.every((n) => dayFromNumeric(n, o) != null));
    if (viable.length === 1) return { needed: true, order: viable[0], viable };
    if (viable.length === 0 && numeric.every((n) => dayFromNumeric(n, 'YMD') != null)) {
      return { needed: true, order: 'YMD', viable: ['YMD'] };
    }
    return { needed: true, order: null, viable };
  }

  /**
   * Parse one value with a known order.
   * Returns { empty: true } | { day } | { invalid: true }
   */
  function parseDate(raw, order) {
    const p = splitDate(raw);
    if (p == null) return { empty: true };
    if (p.kind === 'bad') return { invalid: true };
    const day = p.kind === 'explicit' ? toDay(p.y, p.m, p.d) : dayFromNumeric(p.nums, order);
    return day == null ? { invalid: true } : { day };
  }

  EDC.dates = { splitDate, detectOrder, parseDate, toISO, toDay, ORDERS };
})(globalThis.EDC = globalThis.EDC || {});
