// Zahlen (Stunden als ganze Hundertstel, „centi“) und Datumsangaben, exakt und ohne Zeitzone.

// ---------------------------------------------------------------- Zahlen

/** a/b kaufmaennisch gerundet (a >= 0, b > 0) */
export const rhu = (a, b) => Math.floor((2 * a + b) / (2 * b));

export const DE = {
  /** "117,83" -> 11783 ; "3,8" -> 380 ; "12" -> 1200 ; "265,71 Stunden" -> 26571 (prefixOnly) */
  parseCenti(raw, prefixOnly = false) {
    let s = String(raw).trim();
    if (prefixOnly) {
      const m = /^[0-9.,-]*/.exec(s);
      s = m ? m[0] : '';
    } else {
      for (const suffix of [' Stunden', ' Std.', ' Std', ' h', 'h']) {
        if (s.endsWith(suffix)) s = s.slice(0, -suffix.length).trim();
      }
    }
    if (!s) return null;
    let neg = false;
    if (s.startsWith('-')) { neg = true; s = s.slice(1); }
    if (!/^[0-9][0-9.,]*$/.test(s)) return null;
    if ((s.match(/,/g) || []).length > 1) return null;
    let intPart = s;
    let frac = '';
    const c = s.indexOf(',');
    if (c >= 0) {
      intPart = s.slice(0, c);
      frac = s.slice(c + 1);
      if (!frac || !/^[0-9]+$/.test(frac)) return null;
    } else if ((s.match(/\./g) || []).length === 1 && s.length - s.indexOf('.') - 1 !== 3) {
      const d = s.indexOf('.');
      intPart = s.slice(0, d);
      frac = s.slice(d + 1);
    }
    const groups = intPart.split('.');
    if (groups.length > 1 && !groups.slice(1).every((g) => g.length === 3)) return null;
    intPart = groups.join('');
    if (!intPart || !/^[0-9]+$/.test(intPart)) return null;
    let centi = parseInt(intPart, 10) * 100 + parseInt((frac + '00').slice(0, 2), 10);
    if (frac.length > 2 && parseInt(frac[2], 10) >= 5) centi += 1;
    return neg ? -centi : centi;
  },

  /** "3:50" -> 230 Minuten */
  parseHourMinute(raw) {
    const m = /^\s*(\d{1,4}):(\d{2})\s*$/.exec(raw);
    if (!m) return null;
    const mm = parseInt(m[2], 10);
    if (mm >= 60) return null;
    return parseInt(m[1], 10) * 60 + mm;
  },

  /** "08:15 - 13:10" -> 295 Minuten */
  parseTimeRange(raw) {
    let s = String(raw).replace(/[–—]/g, '-').replace(/ bis /g, '-').replace(/Uhr/g, '');
    const parts = s.split('-').map((x) => x.trim());
    if (parts.length !== 2) return null;
    const a = clock(parts[0]), b = clock(parts[1]);
    if (a === null || b === null) return null;
    let d = b - a;
    if (d < 0) d += 24 * 60;
    return d;
  },

  /** 380 -> "3,80" */
  format(centi) {
    const neg = centi < 0;
    const v = Math.abs(centi);
    return (neg ? '-' : '') + Math.floor(v / 100) + ',' + String(v % 100).padStart(2, '0');
  },

  /** 300 -> "3", 1302 -> "13,02" */
  formatKurz(centi) {
    let s = DE.format(centi);
    while (s.includes(',') && s.endsWith('0')) s = s.slice(0, -1);
    if (s.endsWith(',')) s = s.slice(0, -1);
    return s;
  },

  formatHourMinute(minutes) {
    const m = Math.abs(minutes);
    return (minutes < 0 ? '-' : '') + Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
  },

  centiFromMinutes: (min) => rhu(min * 100, 60),
};

function clock(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = parseInt(m[1], 10), mm = parseInt(m[2], 10);
  if (h > 24 || mm >= 60) return null;
  return h * 60 + mm;
}

// ---------------------------------------------------------------- Datum

export class Tag {
  constructor(year, month, day) { this.year = year; this.month = month; this.day = day; }
  get key() { return this.year * 10000 + this.month * 100 + this.day; }
  /** „2026-11-05“ */
  get iso() { return `${this.year}-${String(this.month).padStart(2, '0')}-${String(this.day).padStart(2, '0')}`; }
  toString() { return `${String(this.day).padStart(2, '0')}.${String(this.month).padStart(2, '0')}.${this.year}`; }
  get kurz() { return `${String(this.day).padStart(2, '0')}.${String(this.month).padStart(2, '0')}.`; }

  get ordinal() {
    const y = this.month <= 2 ? this.year - 1 : this.year;
    const era = Math.floor((y >= 0 ? y : y - 399) / 400);
    const yoe = y - era * 400;
    const mp = (this.month + 9) % 12;
    const doy = Math.floor((153 * mp + 2) / 5) + this.day - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }

  /** 0 = Montag bis 6 = Sonntag */
  get wochentag() { return (((this.ordinal + 3) % 7) + 7) % 7; }
  /** „Do 05.11.“ */
  get mitWochentag() { return `${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'][this.wochentag]} ${this.kurz}`; }
  get naechster() {
    if (this.day < Tag.daysInMonth(this.year, this.month)) return new Tag(this.year, this.month, this.day + 1);
    return this.month < 12 ? new Tag(this.year, this.month + 1, 1) : new Tag(this.year + 1, 1, 1);
  }

  static daysInMonth(y, m) {
    if ([1, 3, 5, 7, 8, 10, 12].includes(m)) return 31;
    if ([4, 6, 9, 11].includes(m)) return 30;
    return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  }

  /** "01.09.2026 Di", "Di, 01.09.2026", "01.09.26" am Anfang eines Textes */
  static parseAtStart(raw) {
    let s = String(raw).trim();
    const lm = /^[A-Za-zÄÖÜäöü]{1,3}[,. ]+/.exec(s);
    if (lm) s = s.slice(lm[0].length);
    else if (/^[A-Za-zÄÖÜäöü]/.test(s)) return null;
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?!\d)/.exec(s);
    if (!m) return null;
    const d = parseInt(m[1], 10), mo = parseInt(m[2], 10);
    let y = parseInt(m[3], 10);
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
    if (y < 100) y += 2000;
    return new Tag(y, mo, d);
  }

  static parseRange(s) {
    const n = String(s).replace(/–/g, '-').replace(/ bis /g, ' - ');
    const parts = n.split(' - ');
    if (parts.length !== 2) return null;
    const a = Tag.parseAtStart(parts[0]), b = Tag.parseAtStart(parts[1]);
    return a && b ? [a, b] : null;
  }

  static fullMonths(von, bis) {
    if (von.day !== 1 || bis.day !== Tag.daysInMonth(bis.year, bis.month)) return null;
    const m = (bis.year - von.year) * 12 + (bis.month - von.month) + 1;
    return m >= 1 ? m : null;
  }
}
