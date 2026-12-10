// Neue PDF-Dateien schreiben (fuer die Auswertung der Zeitnachweise):
// Objekte sammeln, Schriften (Lato, nur benutzte Glyphen) einbetten, Seiteninhalte zeichnen.
import { zlibSync, unzlibSync } from 'fflate';
import { PDict, PName, PRef, PStream, PString, ByteWriter, writeObject, ascii, formatNumber } from './core.js';
import { ttfTeilmenge } from './ttf.js';

/** Kennung im Dateikopf: so erkennt die App ihre eigenen Auswertungen wieder */
export const BERICHT_KENNUNG = '%Indirekte-Zeit-Auswertung';

/** Ist das eine Auswertung, die diese App geschrieben hat? */
export function istBericht(bytes) {
  const kopf = String.fromCharCode(...bytes.subarray(0, 64));
  return kopf.startsWith('%PDF-') && kopf.includes(BERICHT_KENNUNG);
}

/** Text als PDF-Zeichenkette (UTF-16BE mit BOM, wenn noetig) */
export function pdfText(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return new PString(ascii(s));
  const b = [0xfe, 0xff];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    b.push(c >> 8, c & 255);
  }
  return new PString(Uint8Array.from(b), true);
}

/** Datum fuer die PDF-Metadaten: D:20261204143200+01'00' */
export function pdfDatum(d) {
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const z = off === 0 ? 'Z' : `${off > 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}'${p(Math.abs(off) % 60)}'`;
  return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${z}`;
}

function base64ZuBytes(b64) {
  if (typeof atob === 'function') {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

// ---------------------------------------------------------------- Dokument

export class NeuePdf {
  constructor() {
    this.objekte = [null]; // Index = Objektnummer
  }
  reservieren() {
    this.objekte.push(undefined);
    return new PRef(this.objekte.length - 1, 0);
  }
  setzen(ref, o) { this.objekte[ref.num] = o; }
  add(o) {
    const r = this.reservieren();
    this.setzen(r, o);
    return r;
  }
  /** komprimierter Stream */
  stream(daten, eintraege = []) {
    return this.add(new PStream(new PDict([...eintraege, ['Filter', new PName('FlateDecode')]]), zlibSync(daten, { level: 9 })));
  }
  bauen(root, info) {
    const w = new ByteWriter();
    w.str('%PDF-1.7\n');
    w.bytes(Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a));
    w.str(BERICHT_KENNUNG + '\n');
    const offsets = [0];
    for (let n = 1; n < this.objekte.length; n++) {
      offsets.push(w.length);
      w.str(`${n} 0 obj\n`);
      writeObject(w, this.objekte[n]);
      w.str('\nendobj\n');
    }
    const xref = w.length;
    w.str(`xref\n0 ${this.objekte.length}\n0000000000 65535 f \n`);
    for (let n = 1; n < this.objekte.length; n++) w.str(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
    // Dokumentkennung aus dem Inhalt (gleicher Inhalt -> gleiche Kennung)
    const id = kennung(w.result());
    w.str('trailer\n');
    writeObject(w, new PDict([
      ['Size', this.objekte.length], ['Root', root], ['Info', info],
      ['ID', [new PString(id, true), new PString(id, true)]],
    ]));
    w.str(`\nstartxref\n${xref}\n%%EOF\n`);
    return w.result();
  }
}

/** 16 Bytes Pruefwert (FNV-1a, vier Durchlaeufe mit verschiedenen Startwerten) */
export function kennung(bytes) {
  const out = new Uint8Array(16);
  for (let k = 0; k < 4; k++) {
    let h = (0x811c9dc5 ^ (k * 0x9e3779b1)) >>> 0;
    for (let i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out[4 * k] = h >>> 24; out[4 * k + 1] = (h >>> 16) & 255; out[4 * k + 2] = (h >>> 8) & 255; out[4 * k + 3] = h & 255;
  }
  return out;
}

// ---------------------------------------------------------------- Schrift

const UNSICHTBAR = new Set([0x00ad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);
const ALS_LEERZEICHEN = new Set([0x09, 0x0a, 0x0d, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x202f, 0x205f, 0x3000]);
const ERSATZ = { '\u2011': '-', '\u2043': '-', '\u2215': '/', '\u2217': '*', '\u2219': '\u00b7', '\u221e': 'unendlich' };
const istEmoji = (c) => (c >= 0x1f000 && c <= 0x1faff) || (c >= 0x2600 && c <= 0x27bf) || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0x1f1e6 && c <= 0x1f1ff) || (c >= 0xe0020 && c <= 0xe007f);

export class Schrift {
  /** @param daten Eintrag aus BERICHT_SCHRIFTEN, @param kuerzel Name in den Seiten-Ressourcen (F1, F2 …) */
  constructor(daten, kuerzel) {
    this.d = daten;
    this.kuerzel = kuerzel;
    this.upm = daten.upm;
    this.gid = new Map();
    this.breiteVon = new Map();
    Array.from(daten.zeichen).forEach((c, i) => {
      this.gid.set(c, daten.gids[i]);
      this.breiteVon.set(c, daten.breiten[i]);
    });
    this.kern = new Map();
    for (const z of daten.kern.split('\n')) {
      if (!z) continue;
      const teile = Array.from(z);
      this.kern.set(teile[0] + teile[1], parseInt(teile.slice(2).join(''), 10));
    }
    this.benutzt = new Map(); // gid -> Zeichen (fuer ToUnicode)
    this.cache = new Map();
  }

  hat(c) { return this.gid.has(c); }

  /** Text so umformen, dass jedes Zeichen in der Schrift vorhanden ist */
  vorbereiten(text) {
    const s = String(text ?? '');
    const vorhanden = this.cache.get(s);
    if (vorhanden !== undefined) return vorhanden;
    let out = '';
    for (const c of s.normalize('NFC')) {
      const code = c.codePointAt(0);
      if (this.gid.has(c)) out += c;
      else if (ALS_LEERZEICHEN.has(code) || code === 0xa0) out += ' ';
      else if (UNSICHTBAR.has(code) || istEmoji(code) || code < 0x20 || (code >= 0x7f && code < 0xa0)) continue;
      else if (ERSATZ[c] && [...ERSATZ[c]].every((x) => this.gid.has(x))) out += ERSATZ[c];
      else {
        // Akzente weglassen, wenn es das Zeichen nur so gibt
        const basis = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (basis && [...basis].every((x) => this.gid.has(x))) out += basis;
        else out += '?';
      }
    }
    this.cache.set(s, out);
    return out;
  }

  /** Breite in pt (mit Kerning und Sperrung) */
  breite(text, groesse, sperrung = 0) {
    const s = this.vorbereiten(text);
    let einheiten = 0;
    let vorher = null;
    let n = 0;
    for (const c of s) {
      einheiten += this.breiteVon.get(c) || 0;
      if (vorher !== null && !sperrung) einheiten += this.kern.get(vorher + c) || 0;
      vorher = c;
      n++;
    }
    return (einheiten * groesse) / this.upm + (n > 1 ? sperrung * (n - 1) : 0);
  }

  /** Inhalt fuer den TJ-Operator: [<Glyphen> Abstand <Glyphen> …] */
  tj(text, sperrung = 0) {
    const s = this.vorbereiten(text);
    const teile = [];
    let hex = '';
    let vorher = null;
    for (const c of s) {
      const g = this.gid.get(c);
      if (vorher !== null && !sperrung) {
        const k = this.kern.get(vorher + c);
        if (k) {
          teile.push(`<${hex}>`, formatNumber((-k * 1000) / this.upm));
          hex = '';
        }
      }
      hex += g.toString(16).toUpperCase().padStart(4, '0');
      if (!this.benutzt.has(g)) this.benutzt.set(g, c);
      vorher = c;
    }
    teile.push(`<${hex}>`);
    return `[${teile.join(' ')}]`;
  }

  /** Schrift als Type0/CIDFontType2 in die PDF schreiben (nur benutzte Glyphen) */
  einbetten(pdf, ref) {
    const d = this.d;
    const glyphen = [...this.benutzt.entries()].sort((a, b) => a[0] - b[0]);
    const ttf = ttfTeilmenge(unzlibSync(base64ZuBytes(d.ttf)), glyphen.map(([g]) => g));
    const kennzeichen = 'IZ' + teilmengenKennung(glyphen.map(([g]) => g), d.name);
    const name = `${kennzeichen}+${d.name}`;
    const e = (v) => Math.round((v * 1000) / d.upm);
    const datei = pdf.stream(ttf, [['Length1', ttf.length]]);
    const beschreibung = pdf.add(new PDict([
      ['Type', new PName('FontDescriptor')], ['FontName', new PName(name)], ['Flags', 4],
      ['FontBBox', d.bbox.map(e)], ['ItalicAngle', 0], ['Ascent', e(d.ascent)], ['Descent', e(d.descent)],
      ['CapHeight', e(d.capHeight)], ['StemV', d.stemV], ['FontFile2', datei],
    ]));
    // Breiten: zusammenhaengende Glyphnummern in einer Gruppe
    const w = [];
    let gruppe = null;
    for (const [g, c] of glyphen) {
      const b = Math.round(((this.breiteVon.get(c) || 0) * 1000) / d.upm * 100) / 100;
      if (gruppe && g === gruppe.start + gruppe.breiten.length) gruppe.breiten.push(b);
      else {
        gruppe = { start: g, breiten: [b] };
        w.push(g, gruppe.breiten);
      }
    }
    const cid = pdf.add(new PDict([
      ['Type', new PName('Font')], ['Subtype', new PName('CIDFontType2')], ['BaseFont', new PName(name)],
      ['CIDSystemInfo', new PDict([['Registry', new PString(ascii('Adobe'))], ['Ordering', new PString(ascii('Identity'))], ['Supplement', 0]])],
      ['FontDescriptor', beschreibung], ['DW', 0], ['W', w], ['CIDToGIDMap', new PName('Identity')],
    ]));
    let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n'
      + '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n'
      + '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
    for (let i = 0; i < glyphen.length; i += 100) {
      const block = glyphen.slice(i, i + 100);
      cmap += `${block.length} beginbfchar\n`;
      for (const [g, c] of block) {
        let u = '';
        for (let k = 0; k < c.length; k++) u += c.charCodeAt(k).toString(16).toUpperCase().padStart(4, '0');
        cmap += `<${g.toString(16).toUpperCase().padStart(4, '0')}> <${u}>\n`;
      }
      cmap += 'endbfchar\n';
    }
    cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
    const toUnicode = pdf.stream(ascii(cmap));
    pdf.setzen(ref, new PDict([
      ['Type', new PName('Font')], ['Subtype', new PName('Type0')], ['BaseFont', new PName(name)],
      ['Encoding', new PName('Identity-H')], ['DescendantFonts', [cid]], ['ToUnicode', toUnicode],
    ]));
  }
}

/** sechs Grossbuchstaben fuer den Teilmengen-Namen (ABCDEF+Lato-Regular), abhaengig von den Glyphen */
function teilmengenKennung(gids, name) {
  let h = 0x811c9dc5;
  for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  for (const g of gids) {
    h = Math.imul(h ^ (g & 255), 0x01000193) >>> 0;
    h = Math.imul(h ^ (g >> 8), 0x01000193) >>> 0;
  }
  let s = '';
  for (let i = 0; i < 4; i++) {
    s += String.fromCharCode(65 + (h % 26));
    h = Math.floor(h / 26);
  }
  return s;
}

// ---------------------------------------------------------------- Seiteninhalt

const zahl = (v) => formatNumber(Math.round(v * 1000) / 1000);
/** Farbe als [r, g, b] (0–255) -> „r g b“ fuer rg/RG */
const farbe = (f) => f.map((x) => zahl(x / 255)).join(' ');

/**
 * Zeichenflaeche einer Seite. Koordinaten von oben links in pt (wie am Bildschirm),
 * beim Schreiben in PDF-Koordinaten (unten links) umgerechnet.
 */
export class Zeichnung {
  constructor(breite, hoehe) {
    this.breite = breite;
    this.hoehe = hoehe;
    this.ops = [];
    this.fuellung = null;
    this.linienfarbe = null;
    this.linienstaerke = null;
  }
  setzeFuellung(f) {
    const s = farbe(f);
    if (s !== this.fuellung) { this.ops.push(`${s} rg`); this.fuellung = s; }
  }
  setzeLinie(f, staerke) {
    const s = farbe(f);
    if (s !== this.linienfarbe) { this.ops.push(`${s} RG`); this.linienfarbe = s; }
    if (staerke !== this.linienstaerke) { this.ops.push(`${zahl(staerke)} w`); this.linienstaerke = staerke; }
  }
  /** Text mit Grundlinie bei y */
  text(schrift, groesse, x, y, text, f, sperrung = 0) {
    if (!schrift.vorbereiten(text)) return;
    this.setzeFuellung(f);
    const tc = sperrung ? `${zahl(sperrung)} Tc ` : '';
    const zurueck = sperrung ? ' 0 Tc' : '';
    this.ops.push(`BT /${schrift.kuerzel} ${zahl(groesse)} Tf ${tc}1 0 0 1 ${zahl(x)} ${zahl(this.hoehe - y)} Tm ${schrift.tj(text, sperrung)} TJ${zurueck} ET`);
  }
  linie(x1, y1, x2, y2, f, staerke) {
    this.setzeLinie(f, staerke);
    this.ops.push(`${zahl(x1)} ${zahl(this.hoehe - y1)} m ${zahl(x2)} ${zahl(this.hoehe - y2)} l S`);
  }
  /** gefuelltes Rechteck (oben links x/y), optional mit runden Ecken */
  flaeche(x, y, b, h, f, radius = 0) {
    this.setzeFuellung(f);
    const y0 = this.hoehe - y - h;
    if (!radius) {
      this.ops.push(`${zahl(x)} ${zahl(y0)} ${zahl(b)} ${zahl(h)} re f`);
      return;
    }
    const r = Math.min(radius, b / 2, h / 2);
    const k = r * 0.5523; // Kreisnaeherung mit Bezier-Kurven
    const x1 = x + b;
    const y1 = y0 + h;
    this.ops.push([
      `${zahl(x + r)} ${zahl(y0)} m`,
      `${zahl(x1 - r)} ${zahl(y0)} l`,
      `${zahl(x1 - r + k)} ${zahl(y0)} ${zahl(x1)} ${zahl(y0 + r - k)} ${zahl(x1)} ${zahl(y0 + r)} c`,
      `${zahl(x1)} ${zahl(y1 - r)} l`,
      `${zahl(x1)} ${zahl(y1 - r + k)} ${zahl(x1 - r + k)} ${zahl(y1)} ${zahl(x1 - r)} ${zahl(y1)} c`,
      `${zahl(x + r)} ${zahl(y1)} l`,
      `${zahl(x + r - k)} ${zahl(y1)} ${zahl(x)} ${zahl(y1 - r + k)} ${zahl(x)} ${zahl(y1 - r)} c`,
      `${zahl(x)} ${zahl(y0 + r)} l`,
      `${zahl(x)} ${zahl(y0 + r - k)} ${zahl(x + r - k)} ${zahl(y0)} ${zahl(x + r)} ${zahl(y0)} c`,
      'h f',
    ].join(' '));
  }
  inhalt() { return ascii(this.ops.join('\n') + '\n'); }
}
