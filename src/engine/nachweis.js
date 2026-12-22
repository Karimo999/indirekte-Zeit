// Erkennung der Leistungsnachweise, Berechnung der indirekten Zeit und Eintragen per
// inkrementellem Update. Alle Stundenwerte als ganze Hundertstel (centi) – exakt gerundet.
import {
  PDFError, PDict, PName, PRef, PStream, PString, ByteWriter, writeObject, formatNumber, toHex, ascii, intOf,
} from './core.js';
import { zlibSync } from 'fflate';
import { rhu, DE, Tag } from './werte.js';
import { PDFFile } from './file.js';
import { TextExtractor, layoutLines, FontInfo, standardWidths, entfernbar, ohneText } from './text.js';
import { bundledFont } from './fonts.js';
import { istRechnungsSeite, nurSeiten } from './seiten.js';
import { unterschriftsFeld, unterschriftsBereich, hatUnterschrift, unterschriftPlatz } from './unterschrift.js';
import { unterschriftSuchen, anzeigeName } from './namen.js';
import { namenTrennen, gemerkteFachkraft } from './fachkraft.js';
import { istAbwesenheitsSeite, abwesenheitslisten, krankheitFuer, sgbAus, stundenVon } from './abwesenheit.js';

export { rhu, DE, Tag };

// ---------------------------------------------------------------- Analyse

const isDirektLabel = (n) => {
  if (n.includes('indirekt')) return false;
  return n.startsWith('direkte stunden') || n.startsWith('direkte zeit') || n === 'summe' || n === 'summe stunden'
    || n.startsWith('summe direkt') || n === 'direkt' || n === 'stunden direkt' || n.startsWith('direkte fachleistungsstunden');
};
const isIndirektLabel = (n) => n.startsWith('indirekt') || n.startsWith('summe indirekt') || n.startsWith('stunden indirekt')
  || n.startsWith('davon indirekt') || n.startsWith('zzgl. indirekt') || n.startsWith('zzgl indirekt');
const isGesamtLabel = (n) => {
  if (n.includes('direkt')) return false;
  return n.startsWith('gesamtstunden') || n.startsWith('gesamtzeit') || n === 'gesamt' || n === 'stunden gesamt'
    || n.startsWith('gesamtsumme') || n.startsWith('summe gesamt') || n.startsWith('gesamt stunden')
    || n.startsWith('gesamte stunden') || n.startsWith('gesamtanzahl');
};
const isStundenKopf = (n) => ['stunden', 'std', 'std.', 'anzahl', 'dauer', 'stunden (dezimal)', 'anzahl stunden', 'fachleistungsstunden'].includes(n);
export const ohneUnterstriche = (s) => (s.includes('_') ? s.replace(/_/g, '').replace(/ /g, '') : s);
const isWert = (s) => {
  const t = ohneUnterstriche(s);
  return DE.parseCenti(t) !== null || DE.parseHourMinute(t) !== null;
};
const isPlatzhalter = (s) => {
  const t = s.trim();
  return t.length > 0 && [...t].every((c) => c === '_' || c === '.' || c === '…');
};

export const wertText = (feld) => (feld && feld.wert ? ohneUnterstriche(feld.wert.text) : null);

function neuerNachweis() {
  return {
    name: null, fachkraefte: [], zeitraum: null, bewilligt: null, stundenSpalte: null, stundenKopf: null, textSpalten: [], eintraege: [],
    direkt: null, indirekt: null, gesamt: null, ersteSeite: 0, letzteSeite: 0,
  };
}
const hatInhalt = (n) => n.eintraege.length > 0 || !!n.direkt || !!n.indirekt || !!n.gesamt;
const hatSummen = (n) => !!n.indirekt || !!n.gesamt;

/** Spalten rechts von den Stunden: Taetigkeit und Bemerkung */
function textSpalten(runs) {
  return runs.map((r, i) => ({
    feld: /^(inhalt|tatigkeit)/.test(r.normalized) ? 'inhalt' : /^(bemerkung|kommentar)/.test(r.normalized) ? 'bemerkung' : null,
    minX: r.minX - 4, maxX: i + 1 < runs.length ? runs[i + 1].minX - 4 : Infinity,
  })).filter((x) => x.feld);
}

/** Taetigkeit und Bemerkung einer Tabellenzeile (auch deren Fortsetzung) uebernehmen */
function texteErgaenzen(e, runs, spalten) {
  for (const { feld, minX, maxX } of spalten) {
    const t = runs.filter((r) => { const m = (r.minX + r.maxX) / 2; return m > minX && m < maxX; }).map((r) => r.text).join(' ');
    if (t) e[feld] = `${e[feld]} ${t}`.trim();
  }
}

export function anwesenheitstage(n) {
  const map = new Map();
  for (const e of n.eintraege) {
    const h = e.stunden !== null ? e.stunden : e.minuten !== null ? DE.centiFromMinutes(e.minuten) : 0;
    if (h > 0) map.set(e.tag.key, e.tag);
  }
  return [...map.values()].sort((a, b) => a.key - b.key);
}

export function mehrfachTage(n) {
  const count = new Map();
  for (const e of n.eintraege) {
    if ((e.stunden || 0) > 0 || (e.minuten || 0) > 0) {
      const c = count.get(e.tag.key) || { tag: e.tag, n: 0 };
      c.n++;
      count.set(e.tag.key, c);
    }
  }
  return [...count.values()].filter((c) => c.n > 1).map((c) => c.tag).sort((a, b) => a.key - b.key);
}

function fuelle(e, runs, spalte) {
  for (const r of runs) {
    if (e.minuten === null) {
      const m = DE.parseTimeRange(r.text);
      if (m !== null) e.minuten = m;
    }
  }
  if (spalte) {
    for (const r of runs) {
      if (!(r.minX >= spalte.minX - 1 && r.maxX <= spalte.maxX + 30 && r.minX <= spalte.maxX)) continue;
      const v = DE.parseCenti(r.text);
      if (v !== null) { e.stunden = v; e.stundenText = r.text; return; }
      const hm = DE.parseHourMinute(r.text);
      if (hm !== null) { e.stunden = DE.centiFromMinutes(hm); e.stundenText = r.text; return; }
    }
    return;
  }
  for (const r of runs) {
    if (!r.text.includes(',')) continue;
    const v = DE.parseCenti(r.text);
    if (v !== null) { e.stunden = v; e.stundenText = r.text; return; }
  }
}

/** Beschriftungen fuer die betreuende Person im Kopf des Nachweises */
const FACHKRAFT_LABELS = ['betreuende fachkraft', 'fachkraft', 'betreuende person', 'betreuer', 'betreuerin', 'mitarbeiter', 'mitarbeiterin', 'mitarbeitende'];

/**
 * Gehoert die Zeile noch zum Feld „Betreuende Fachkraft“ (mehrere Namen, langer Name)? Dann steht ihr Text in derselben
 * Spalte wie der erste Name und links daneben keine neue Beschriftung.
 * @returns {string|null|undefined} Text der Zeile, null am Ende des Feldes, undefined bei Zeilen nur links vom Feld
 */
function weitereZeile(feld, line, runs) {
  if (line.page !== feld.page || feld.y - line.y > 2.2 * feld.wert.size) return null;
  const rechts = runs.filter((r) => r.maxX > feld.label.minX - 3);
  if (!rechts.length) return undefined;
  return Math.abs(rechts[0].minX - feld.wert.minX) <= 3 ? rechts[0].text : null;
}

export function analyze(lines) {
  const result = [];
  let cur = neuerNachweis();
  let tabelleAktiv = false;
  let feld = null; // Feld „Betreuende Fachkraft“, solange weitere Zeilen dazukommen koennen
  let namensZeilen = [];
  const abschliessen = () => {
    cur.fachkraefte = namenTrennen(namensZeilen);
    if (hatInhalt(cur)) result.push(cur);
    cur = neuerNachweis();
    tabelleAktiv = false;
    feld = null;
    namensZeilen = [];
  };

  for (const line of lines) {
    const runs = line.runs.slice().sort((a, b) => a.minX - b.minX);
    const norms = runs.map((r) => r.normalized);
    if (!cur.eintraege.length && !hatSummen(cur) && cur.name === null) cur.ersteSeite = line.page;

    // Kopfbereich
    let i = norms.findIndex((n) => n === 'junger mensch' || n === 'klient' || n === 'klientin' || n === 'name des jungen menschen');
    if (i >= 0) {
      if (hatSummen(cur) || cur.eintraege.length) { abschliessen(); cur.ersteSeite = line.page; }
      if (i + 1 < runs.length) cur.name = runs[i + 1].text;
    }
    i = norms.findIndex((n) => n === 'leistungszeitraum' || n === 'zeitraum' || n === 'abrechnungszeitraum');
    if (i >= 0 && i + 1 < runs.length && Tag.parseAtStart(runs[i + 1].text) && cur.zeitraum === null) {
      cur.zeitraum = runs[i + 1].text;
    }
    if (feld) {
      const text = weitereZeile(feld, line, runs);
      if (text) { namensZeilen.push(text); feld.y = line.y; }
      if (text === null) feld = null;
    }
    i = norms.findIndex((n) => FACHKRAFT_LABELS.includes(n));
    if (i >= 0 && i + 1 < runs.length && !namensZeilen.length && !FACHKRAFT_LABELS.includes(norms[i + 1])) {
      feld = { label: runs[i], wert: runs[i + 1], y: line.y, page: line.page };
      namensZeilen = [runs[i + 1].text];
    }
    i = norms.findIndex((n) => n.startsWith('bewilligte std') || n.startsWith('bewilligte stunden') || n.startsWith('bewilligte fachleistungsstunden'));
    if (i >= 0 && i + 1 < runs.length) {
      const v = DE.parseCenti(runs[i + 1].text, true);
      if (v !== null) cur.bewilligt = v;
    }

    // Tabellenkopf
    const si = norms.findIndex(isStundenKopf);
    if (si >= 0 && norms.some((n) => n === 'tag' || n === 'datum' || n.startsWith('zeitbereich') || n === 'uhrzeit' || n === 'zeit')) {
      // Wiederholter Kopf nach Seitenumbruch gehoert noch zum selben Nachweis
      if (cur.indirekt && cur.gesamt) { abschliessen(); cur.ersteSeite = line.page; }
      const kopf = runs[si];
      const rechts = runs.filter((r) => r.minX > kopf.maxX + 1).map((r) => r.minX);
      cur.stundenKopf = kopf;
      cur.stundenSpalte = { minX: kopf.minX - 4, maxX: (rechts.length ? Math.min(...rechts) : kopf.maxX + 60) - 2 };
      cur.textSpalten = textSpalten(runs);
      tabelleAktiv = true;
      cur.letzteSeite = line.page;
      continue;
    }

    if (!runs.length) continue;
    const first = runs[0];

    // Leistungszeilen (beginnen mit einem Datum)
    const tag = Tag.parseAtStart(first.text);
    if (tag) {
      const e = { tag, stunden: null, stundenText: null, minuten: null, inhalt: '', bemerkung: '', page: line.page, y: line.y };
      fuelle(e, runs.slice(1), cur.stundenSpalte);
      texteErgaenzen(e, runs.slice(1), cur.textSpalten);
      const istDatenzeile = tabelleAktiv || e.minuten !== null || e.stunden !== null;
      if (istDatenzeile && !hatSummen(cur)) {
        cur.eintraege.push(e);
        cur.letzteSeite = line.page;
      }
      continue;
    }

    // Summenzeilen
    let summenZeile = false;
    norms.forEach((n, idx) => {
      if (n.length > 48) return;
      let typ = 0;
      if (isIndirektLabel(n)) typ = 2;
      else if (isGesamtLabel(n)) typ = 3;
      else if (isDirektLabel(n)) typ = 1;
      if (!typ) return;
      const label = runs[idx];
      let wert = null, platzhalter = null, belegt = null;
      for (const r of runs.slice(idx + 1)) {
        if (!(r.minX > label.maxX)) continue;
        if (cur.stundenSpalte) {
          if (r.minX >= cur.stundenSpalte.maxX) break;
        } else if (r.minX > label.maxX + 140) break;
        if (isWert(r.text)) wert = r;
        else if (isPlatzhalter(r.text)) platzhalter = r;
        else belegt = r;
        break;
      }
      const feld = { label, wert, platzhalter, belegt };
      if (typ === 1) cur.direkt = feld;
      else if (typ === 2) cur.indirekt = feld;
      else cur.gesamt = feld;
      summenZeile = true;
      cur.letzteSeite = line.page;
      tabelleAktiv = false;
    });
    if (summenZeile) continue;

    // weitere Zeit am selben Tag ohne eigenes Datum, sonst laeuft Text in einer Zelle weiter
    const letzter = cur.eintraege[cur.eintraege.length - 1];
    if (tabelleAktiv && letzter && !hatSummen(cur)) {
      if (runs.some((r) => DE.parseTimeRange(r.text) !== null)) {
        const e = { tag: letzter.tag, stunden: null, stundenText: null, minuten: null, inhalt: '', bemerkung: '', page: line.page, y: line.y };
        fuelle(e, runs, cur.stundenSpalte);
        texteErgaenzen(e, runs, cur.textSpalten);
        if (e.stunden !== null || e.minuten !== null) cur.eintraege.push(e);
      } else if (line.page === letzter.page && letzter.y - line.y <= 2.2 * first.size) {
        texteErgaenzen(letzter, runs, cur.textSpalten);
        letzter.y = line.y;
      }
    }
  }
  abschliessen();
  return result;
}

// ---------------------------------------------------------------- Regeln

export const STANDORTE = [
  {
    id: 'segeberg',
    name: 'Segeberg',
    kurz: '12 Minuten pro Anwesenheitstag',
    krankTage: { VIII: 0, IX: 0 }, // Kind krank: so viele Tage im Monat duerfen trotzdem abgerechnet werden
    berechne(n) {
      const tage = anwesenheitstage(n).length;
      return { centi: tage * 20, minuten: tage * 12, formel: `${tage} ${tage === 1 ? 'Anwesenheitstag' : 'Anwesenheitstage'} × 12 Min.` };
    },
  },
  {
    id: 'pinneberg',
    name: 'Pinneberg',
    kurz: '20 % der direkten Stunden, höchstens 3 Std. pro Woche und 13,02 Std. im Monat',
    krankTage: { VIII: 2, IX: 1 },
    berechne(n, direktCenti) {
      const anteil = rhu(direktCenti, 5); // 20 %
      const { grenze, text } = pinnebergGrenze(n);
      if (anteil > grenze) {
        return { centi: grenze, formel: `20 % von ${DE.format(direktCenti)} Std. = ${DE.format(anteil)} → max. ${DE.format(grenze)} (${text})` };
      }
      return { centi: anteil, formel: `20 % von ${DE.format(direktCenti)} Std.` };
    },
  },
];

export const standortById = (id) => STANDORTE.find((s) => s.id === id) || STANDORTE[0];

/** SGB und Kreis (Standort) aus den Rechnungsseiten vor einem Nachweis; null, wenn nichts oder Widersprüchliches dasteht */
function rechnungsAngaben(seiten) {
  const zeilen = seiten.flatMap((s) => s.lines.map((l) => l.runs.map((r) => r.text).join(' ').replace(/\s+/g, ' ')));
  const eindeutig = (liste) => { const x = [...new Set(liste.filter(Boolean))]; return x.length === 1 ? x[0] : null; };
  return {
    sgb: eindeutig(zeilen.map(sgbAus)),
    kreis: eindeutig(zeilen.flatMap((z) => STANDORTE.filter((s) => new RegExp(`\\bKreis ${s.name}\\b`, 'i').test(z)).map((s) => s.id))),
  };
}

/** Volle Monate: 13,02 Std. je Monat. Teilzeitraeume: 3 Std. pro Woche, anteilig (hoechstens 13,02 je Monat). */
/** Obergrenze Pinneberg fuer einen Zeitraum: 13,02 Std. je vollem Monat, sonst 3 Std. pro Woche anteilig */
export function pinnebergGrenze(n) {
  const r = n.zeitraum ? Tag.parseRange(n.zeitraum) : null;
  if (!r || r[0].ordinal > r[1].ordinal) return { grenze: 1302, text: 'Monatsgrenze' };
  const [von, bis] = r;
  const m = Tag.fullMonths(von, bis);
  if (m) return { grenze: 1302 * m, text: m === 1 ? 'Monatsgrenze' : `${m} Monate` };
  const tage = bis.ordinal - von.ordinal + 1;
  let g = rhu(300 * tage, 7);
  if (tage <= 31 && g > 1302) g = 1302;
  return { grenze: g, text: `3 Std./Woche bei ${tage} Tagen` };
}

// ---------------------------------------------------------------- Inkrementelles Update

class IncrementalUpdate {
  constructor(file) {
    this.file = file;
    this.nextNum = file.nextObjectNumber;
    this.objects = [];
  }
  add(o) {
    const r = new PRef(this.nextNum++, 0);
    this.objects.push([r, o]);
    return r;
  }
  replace(r, o) {
    const i = this.objects.findIndex(([x]) => x.num === r.num);
    if (i >= 0) this.objects[i] = [this.objects[i][0], o];
    else this.objects.push([r, o]);
  }
  build() {
    const file = this.file;
    const w = new ByteWriter(file.data);
    const last = file.data[file.data.length - 1];
    if (last !== 0x0a && last !== 0x0d) w.str('\n');
    const offsets = new Map();
    for (const [r, o] of this.objects.slice().sort((a, b) => a[0].num - b[0].num)) {
      offsets.set(r.num, { offset: w.length, gen: r.gen });
      w.str(`${r.num} ${r.gen} obj\n`);
      writeObject(w, o);
      w.str('\nendobj\n');
    }
    const trailer = new PDict();
    for (const [k, v] of file.trailer.entries()) {
      if (!['Prev', 'XRefStm', 'Size', 'Type', 'W', 'Index', 'Length', 'Filter', 'DecodeParms', 'DL'].includes(k)) trailer.set(k, v);
    }
    const compressed = new Map();
    if (file.wasReconstructed) {
      for (const [num, e] of file.allEntries()) {
        if (offsets.has(num)) continue;
        if (e.type === 1) offsets.set(num, { offset: e.a, gen: e.b });
        else if (e.type === 2) compressed.set(num, { stream: e.a, index: e.b });
      }
    } else trailer.set('Prev', file.startXref);

    if (file.lastXrefIsStream || compressed.size) {
      const xrefNum = this.nextNum++;
      const xrefOffset = w.length;
      offsets.set(xrefNum, { offset: xrefOffset, gen: 0 });
      let nums = [...new Set([...offsets.keys(), ...compressed.keys()])].sort((a, b) => a - b);
      if (file.wasReconstructed && !nums.includes(0)) nums = [0, ...nums];
      let maxOff = 0;
      for (const o of offsets.values()) maxOff = Math.max(maxOff, o.offset);
      for (const c of compressed.values()) maxOff = Math.max(maxOff, c.stream);
      let w1 = 1;
      while (2 ** (8 * w1) <= maxOff) w1++;
      w1 = Math.max(w1, 4);
      const bin = [];
      const put = (v, width) => { for (let k = width - 1; k >= 0; k--) bin.push(Math.floor(v / 2 ** (8 * k)) & 255); };
      const index = [];
      for (let i = 0; i < nums.length;) {
        let j = i;
        while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
        index.push(nums[i], j - i + 1);
        for (let k = i; k <= j; k++) {
          const n = nums[k];
          if (offsets.has(n)) { const o = offsets.get(n); put(1, 1); put(o.offset, w1); put(o.gen, 2); }
          else if (compressed.has(n)) { const c = compressed.get(n); put(2, 1); put(c.stream, w1); put(c.index, 2); }
          else { put(0, 1); put(0, w1); put(n === 0 ? 0xffff : 0, 2); }
        }
        i = j + 1;
      }
      const d = trailer.clone();
      d.set('Type', new PName('XRef'));
      d.set('Size', this.nextNum);
      d.set('Index', index);
      d.set('W', [1, w1, 2]);
      w.str(`${xrefNum} 0 obj\n`);
      writeObject(w, new PStream(d, Uint8Array.from(bin)));
      w.str(`\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`);
    } else {
      const xrefOffset = w.length;
      w.str('xref\n');
      let nums = [...offsets.keys()].sort((a, b) => a - b);
      if (file.wasReconstructed) nums = [0, ...nums];
      for (let i = 0; i < nums.length;) {
        let j = i;
        while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
        w.str(`${nums[i]} ${j - i + 1}\n`);
        for (let k = i; k <= j; k++) {
          const o = offsets.get(nums[k]);
          if (o) w.str(`${String(o.offset).padStart(10, '0')} ${String(o.gen).padStart(5, '0')} n\r\n`);
          else w.str('0000000000 65535 f\r\n');
        }
        i = j + 1;
      }
      trailer.set('Size', this.nextNum);
      w.str('trailer\n');
      writeObject(w, trailer);
      w.str(`\nstartxref\n${xrefOffset}\n%%EOF\n`);
    }
    return w.result();
  }
}

// ---------------------------------------------------------------- Eintragen (Stamper)

function base64ToBytes(b64) {
  if (typeof atob === 'function') {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

function embedBundled(f, upd) {
  const ttf = base64ToBytes(f.base64);
  const tagged = 'KZDIGT+' + f.postScriptName;
  const fontFile = upd.add(new PStream(new PDict([['Length1', ttf.length]]), ttf));
  const descriptor = upd.add(new PDict([
    ['Type', new PName('FontDescriptor')], ['FontName', new PName(tagged)], ['Flags', 4], ['FontBBox', f.bbox],
    ['ItalicAngle', 0], ['Ascent', f.ascent], ['Descent', f.descent], ['CapHeight', f.capHeight], ['StemV', f.stemV],
    ['FontFile2', fontFile],
  ]));
  const glyphs = Object.entries(f.glyphs).sort((a, b) => a[1][0] - b[1][0]);
  const w = [];
  for (const [, [gid, width]] of glyphs) { w.push(gid, [width]); }
  const cid = upd.add(new PDict([
    ['Type', new PName('Font')], ['Subtype', new PName('CIDFontType2')], ['BaseFont', new PName(tagged)],
    ['CIDSystemInfo', new PDict([['Registry', new PString(ascii('Adobe'))], ['Ordering', new PString(ascii('Identity'))], ['Supplement', 0]])],
    ['FontDescriptor', descriptor], ['DW', 0], ['CIDToGIDMap', new PName('Identity')], ['W', w],
  ]));
  let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n'
    + '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n'
    + '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
  cmap += `${glyphs.length} beginbfchar\n`;
  for (const [ch, [gid]] of glyphs) {
    const u = [...ch].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')).join('');
    cmap += `<${gid.toString(16).toUpperCase().padStart(4, '0')}> <${u}>\n`;
  }
  cmap += 'endbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
  const toUnicode = upd.add(new PStream(new PDict(), ascii(cmap)));
  return upd.add(new PDict([
    ['Type', new PName('Font')], ['Subtype', new PName('Type0')], ['BaseFont', new PName(tagged)],
    ['Encoding', new PName('Identity-H')], ['DescendantFonts', [cid]], ['ToUnicode', toUnicode],
  ]));
}

/**
 * Bild mit Transparenz (Unterschrift): Farbe einheitlich, Deckkraft je Pixel als weiche Maske (SMask).
 * @param {{breite:number, hoehe:number, farbe:number[], alpha:Uint8Array}} bild
 */
function bildObjekt(bild, upd) {
  const { breite, hoehe } = bild;
  const maske = upd.add(new PStream(new PDict([
    ['Type', new PName('XObject')], ['Subtype', new PName('Image')], ['Width', breite], ['Height', hoehe],
    ['ColorSpace', new PName('DeviceGray')], ['BitsPerComponent', 8], ['Filter', new PName('FlateDecode')],
  ]), zlibSync(bild.alpha, { level: 9 })));
  const farbe = new Uint8Array(breite * hoehe * 3);
  const [r, g, b] = bild.farbe || [0, 0, 0];
  for (let i = 0; i < farbe.length; i += 3) { farbe[i] = r; farbe[i + 1] = g; farbe[i + 2] = b; }
  return upd.add(new PStream(new PDict([
    ['Type', new PName('XObject')], ['Subtype', new PName('Image')], ['Width', breite], ['Height', hoehe],
    ['ColorSpace', new PName('DeviceRGB')], ['BitsPerComponent', 8], ['Interpolate', true], ['SMask', maske],
    ['Filter', new PName('FlateDecode')],
  ]), zlibSync(farbe, { level: 9 })));
}

/**
 * Traegt Texte, Linien und Bilder (Unterschriften) per inkrementellem Update ein.
 * @param {object[]} items Texte
 * @param {PDFFile} file
 * @param {object[]} [linien] Tabellenlinien
 * @param {{seite:number, x:number, y:number, breite:number, hoehe:number, bild:object}[]} [bilder]
 * @param {object[]} [weg] Texte der Seiten, die ersetzt werden (sie kommen aus dem Seiteninhalt heraus)
 */
export function stamp(items, file, linien = [], bilder = [], weg = []) {
  if (file.isEncrypted) throw new PDFError('encrypted', 'Die PDF ist verschlüsselt bzw. geschützt');
  const pages = file.pageRefs();
  const upd = new IncrementalUpdate(file);
  const placed = [];
  const bundledRefs = new Map();
  const helvRefs = new Map();
  const bildRefs = new Map();
  const fontInfos = new Map();
  const fontInfo = (fr) => {
    if (fontInfos.has(fr.num)) return fontInfos.get(fr.num);
    const fd = file.dictionary(fr);
    const f = fd ? new FontInfo(file, fd, fr) : null;
    fontInfos.set(fr.num, f);
    return f;
  };
  const f = formatNumber;

  const seiten = [...new Set([...items.map((i) => i.seite), ...linien.map((l) => l.seite), ...bilder.map((b) => b.seite)])]
    .sort((a, b) => a - b);
  for (const seite of seiten) {
    if (seite < 0 || seite >= pages.length) throw new PDFError('notFound', 'Seite ' + (seite + 1));
    const pageRef = pages[seite];
    const pageDict = file.dictionary(pageRef);
    if (!pageDict) throw new PDFError('notFound', 'Seite ' + (seite + 1));
    const newPage = pageDict.clone();
    const resources = file.pageResources(pageDict).clone();
    const fonts = (file.dictionary(resources.get('Font')) || new PDict()).clone();
    const xobjekte = (file.dictionary(resources.get('XObject')) || new PDict()).clone();
    let resourcesChanged = false;
    let xobjekteChanged = false;
    const nameFor = (ref, prefix) => {
      for (const [k, v] of fonts.entries()) if (v instanceof PRef && v.num === ref.num) return k;
      let i = 1;
      while (fonts.has(prefix + i)) i++;
      fonts.set(prefix + i, ref);
      resourcesChanged = true;
      return prefix + i;
    };
    const bildName = (ref) => {
      for (const [k, v] of xobjekte.entries()) if (v instanceof PRef && v.num === ref.num) return k;
      let i = 1;
      while (xobjekte.has('KZU' + i)) i++;
      xobjekte.set('KZU' + i, ref);
      xobjekteChanged = true;
      return 'KZU' + i;
    };

    let ops = '\nQ\nq\n';
    // Tabellenlinien (beim Einfuegen neuer Zeilen)
    const seitenLinien = linien.filter((l) => l.seite === seite);
    if (seitenLinien.length) {
      ops += 'q\n0 G\n0 J\n0 j\n[] 0 d\n';
      for (const l of seitenLinien) ops += `${f(l.lw)} w\n${f(l.x1)} ${f(l.y1)} m\n${f(l.x2)} ${f(l.y2)} l\nS\n`;
      ops += 'Q\n';
    }
    // Unterschriften
    for (const b of bilder.filter((x) => x.seite === seite)) {
      let ref = bildRefs.get(b.bild);
      if (!ref) { ref = bildObjekt(b.bild, upd); bildRefs.set(b.bild, ref); }
      ops += `q\n${f(b.breite)} 0 0 ${f(b.hoehe)} ${f(b.x)} ${f(b.y)} cm\n/${bildName(ref)} Do\nQ\n`;
    }
    for (const item of items.filter((x) => x.seite === seite)) {
      let choice = null;
      // 1) gleiche Schrift aus dem Dokument, wenn alle Zeichen vorhanden sind
      if (item.vorbildFontRef) {
        const info = fontInfo(item.vorbildFontRef);
        const codes = info ? info.codesForText(item.text) : null;
        if (codes) {
          const width = (codes.reduce((s, c) => s + info.width(c), 0) / 1000) * item.groesse;
          const bytes = info.codeBytes === 2 ? codes.flatMap((c) => [(c >> 8) & 255, c & 255]) : codes.map((c) => c & 255);
          choice = { resName: nameFor(item.vorbildFontRef, 'KZF'), hex: toHex(Uint8Array.from(bytes)), width, label: info.baseFont };
        }
      }
      // 2) mitgelieferte Schrift gleichen Namens (Lato), als kleine Teilmenge eingebettet
      if (!choice) {
        const b = bundledFont(item.vorbildFontName);
        if (b && [...item.text].every((ch) => b.glyphs[ch])) {
          let ref = bundledRefs.get(b.postScriptName);
          if (!ref) { ref = embedBundled(b, upd); bundledRefs.set(b.postScriptName, ref); }
          const bytes = [];
          let width = 0;
          for (const ch of item.text) {
            const [gid, w] = b.glyphs[ch];
            bytes.push((gid >> 8) & 255, gid & 255);
            width += w;
          }
          choice = { resName: nameFor(ref, 'KZL'), hex: toHex(Uint8Array.from(bytes)), width: (width / 1000) * item.groesse, label: b.postScriptName };
        }
      }
      // 3) Helvetica als Rueckfallebene
      if (!choice) {
        const base = item.vorbildFett ? 'Helvetica-Bold' : 'Helvetica';
        let ref = helvRefs.get(base);
        if (!ref) {
          ref = upd.add(new PDict([['Type', new PName('Font')], ['Subtype', new PName('Type1')], ['BaseFont', new PName(base)], ['Encoding', new PName('WinAnsiEncoding')]]));
          helvRefs.set(base, ref);
        }
        const widths = standardWidths(base);
        const bytes = [];
        let width = 0;
        for (const ch of item.text) {
          const c = ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 63;
          bytes.push(c);
          width += widths.get(c) || 556;
        }
        choice = { resName: nameFor(ref, 'KZH'), hex: toHex(Uint8Array.from(bytes)), width: (width / 1000) * item.groesse, label: base };
      }
      const x = item.rechtsbuendig ? item.x - choice.width : item.x;
      ops += `BT\n/${choice.resName} ${f(item.groesse)} Tf\n0 g\n1 0 0 1 ${f(x)} ${f(item.y)} Tm\n<${choice.hex}> Tj\nET\n`;
      placed.push({ seite, text: item.text, x, y: item.y, breite: choice.width, groesse: item.groesse, schrift: choice.label });
    }
    ops += 'Q\n';

    const prefix = upd.add(new PStream(new PDict(), ascii('q\n')));
    const suffix = upd.add(new PStream(new PDict(), ascii(ops)));
    let contents = [prefix];
    const c = pageDict.get('Contents');
    const wegHier = weg.filter((r) => r.page === seite);
    if (wegHier.length) {
      const rest = ohneText(file.contentData(pageDict, true), wegHier);
      if (!rest) throw new PDFError('verification', 'Text nicht ersetzbar');
      contents.push(upd.add(new PStream(new PDict([['Filter', new PName('FlateDecode')]]), zlibSync(rest, { level: 9 }))));
    } else if (c !== undefined) {
      const rc = file.resolve(c);
      if (Array.isArray(rc)) contents = contents.concat(rc);
      else contents.push(c);
    }
    contents.push(suffix);
    newPage.set('Contents', contents);
    if (resourcesChanged) resources.set('Font', fonts);
    if (xobjekteChanged) resources.set('XObject', xobjekte);
    if (resourcesChanged || xobjekteChanged) newPage.set('Resources', resources);
    upd.replace(pageRef, newPage);
  }
  return { data: upd.build(), placed };
}

// ---------------------------------------------------------------- Ablauf

/** Text und Grafik aller Seiten */
export function seitenDaten(file) {
  const ex = new TextExtractor(file);
  return file.pageRefs().map((ref, i) => {
    const s = ex.seite(ref);
    return { ...s, lines: layoutLines(s.glyphs, i) };
  });
}

export function linesOf(file, seiten) {
  return (seiten || seitenDaten(file)).flatMap((s) => s.lines);
}

function platzierung(feld, text, vorbild, direktLabel, kopf, spalte) {
  const label = feld.label;
  const ref = vorbild || label;
  let y = label.y;
  if (vorbild && direktLabel) y = label.y + (vorbild.y - direktLabel.y);
  let x;
  let rechts = false;
  if (feld.platzhalter) {
    x = feld.platzhalter.minX + 1;
    y = feld.platzhalter.y + 0.15 * ref.size;
  } else if (vorbild) {
    if (spalte) {
      const links = vorbild.minX - spalte.minX;
      const rechtsAbstand = spalte.maxX - vorbild.maxX;
      if (links <= rechtsAbstand + 0.5) x = vorbild.minX;
      else { x = vorbild.maxX; rechts = true; }
    } else x = vorbild.minX;
  } else if (kopf) x = kopf.minX;
  else x = label.maxX + 0.6 * label.size;
  return {
    seite: label.page, text, x, y, rechtsbuendig: rechts, groesse: ref.size,
    vorbildFontRef: ref.fontRef, vorbildFontName: ref.fontBaseName, vorbildFett: ref.fontIsBold,
  };
}

// ---------------------------------------------------------------- Zeilen einfuegen

export const NEUE_ZEILEN = ['Indirekte Stunden gesamt', 'Gesamtstunden'];

const zusammenfassen = (werte, tol) => {
  const out = [];
  for (const v of werte.slice().sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1] > tol) out.push(v);
  return out;
};

/**
 * Ist der Bereich (ohne Raender) frei von Text, Linien, Flaechen und Bildern?
 * @param {{x1:number, x2:number, y1:number, y2:number}[]} [reserviert] Bereiche, die frei bleiben sollen (Unterschrift)
 */
function bereichFrei(seite, x1, x2, y1, y2, reserviert = []) {
  const ueberlappt = (a1, a2, b1, b2, c1, c2, d1, d2) => a1 < b2 && a2 > b1 && c1 < d2 && c2 > d1;
  for (const r of reserviert) if (ueberlappt(r.x1, r.x2, x1, x2, r.y1, r.y2, y1, y2)) return false;
  for (const g of seite.glyphs) {
    if (!g.text || !g.text.trim()) continue;
    if (ueberlappt(Math.min(g.x, g.x2), Math.max(g.x, g.x2), x1, x2, g.y - 0.22 * g.size, g.y + 0.78 * g.size, y1, y2)) return false;
  }
  const [mx1, my1, mx2, my2] = seite.mediaBox;
  const seitenFlaeche = Math.abs((mx2 - mx1) * (my2 - my1));
  for (const g of seite.grafik) {
    const lw = g.lw ? g.lw / 2 : 0;
    const gx1 = Math.min(g.x1, g.x2) - lw, gx2 = Math.max(g.x1, g.x2) + lw;
    const gy1 = Math.min(g.y1, g.y2) - lw, gy2 = Math.max(g.y1, g.y2) + lw;
    // Seitenhintergruende ignorieren
    if (g.art === 'flaeche' && (gx2 - gx1) * (gy2 - gy1) > 0.25 * seitenFlaeche) continue;
    if (ueberlappt(gx1, gx2, x1, x2, gy1, gy2, y1, y2)) return false;
  }
  return true;
}

/**
 * Plant neue Tabellenzeilen unter der Summenzeile – im Stil der vorhandenen Zeile.
 * Volle Tabellenbreite, wenn darunter Platz ist, sonst nur bis zur Stundenspalte.
 * `reserviert`: Bereiche dieser Seite, die frei bleiben (Platz fuer die Unterschrift)
 */
function einfuegePlan(n, seite, werte, reserviert = []) {
  const d = n.direkt;
  if (!d || !d.wert) return { fehler: 'Die Zeile „Summe“ mit den direkten Stunden wurde nicht gefunden.' };
  const L = d.label, V = d.wert;
  const s = V.size || 9;
  const yb = L.y;
  const linien = seite.grafik.filter((g) => g.art === 'linie' && !g.kurve);
  const waagrecht = linien.filter((g) => Math.abs(g.y1 - g.y2) < 0.05
    && Math.min(g.x1, g.x2) <= V.minX + 0.5 && Math.max(g.x1, g.x2) >= V.maxX - 0.5);
  const oben = waagrecht.filter((g) => g.y1 > yb && g.y1 - yb < 2.5 * s).map((g) => g.y1);
  const unten = waagrecht.filter((g) => g.y1 < yb && yb - g.y1 < 1.5 * s).map((g) => g.y1);
  if (!oben.length || !unten.length) return { fehler: 'Die Tabellenlinien um die Zeile „Summe“ wurden nicht erkannt – die Zeilen können nicht sauber eingefügt werden.' };
  const top = Math.min(...oben);
  const bottom = Math.max(...unten);
  const h = top - bottom;
  if (h < s || h > 4 * s) return { fehler: 'Die Zeilenhöhe der Tabelle ist ungewöhnlich – die Zeilen werden nicht eingefügt.' };
  const ym = (top + bottom) / 2;
  // senkrechte Linien, die durch die Summenzeile laufen und an ihrer Unterkante enden
  const senkrecht = linien.filter((g) => Math.abs(g.x1 - g.x2) < 0.05 && Math.min(g.y1, g.y2) <= ym && Math.max(g.y1, g.y2) >= ym
    && Math.min(g.y1, g.y2) >= bottom - 2);
  const xs = zusammenfassen(senkrecht.map((g) => g.x1), 0.5);
  if (xs.length < 3) return { fehler: 'Die Spalten der Tabelle wurden nicht erkannt – die Zeilen werden nicht eingefügt.' };
  const lwListe = [...senkrecht, ...waagrecht].map((g) => g.lw).filter((x) => x > 0).sort((a, b) => a - b);
  const lw = lwListe.length ? lwListe[Math.floor(lwListe.length / 2)] : 0.5;
  const xLinks = xs[0];
  const xRechts = xs[xs.length - 1];
  const links = xs.filter((x) => x <= V.minX + 0.1);
  const rechts = xs.filter((x) => x >= V.maxX - 0.1);
  if (!links.length || !rechts.length) return { fehler: 'Die Stundenspalte wurde nicht erkannt – die Zeilen werden nicht eingefügt.' };
  const xWertL = Math.max(...links);
  const xWertR = Math.min(...rechts);
  if (xWertL <= xLinks + 1 || L.minX < xLinks || L.maxX > xWertL + 0.5) return { fehler: 'Der Aufbau der Summenzeile ist unerwartet – die Zeilen werden nicht eingefügt.' };

  const unterkante = bottom - 2 * h;
  if (unterkante - lw < seite.mediaBox[1] + 12) return { fehler: 'Unter der Tabelle ist kein Platz für die zwei Zeilen – bitte von Hand eintragen.' };
  const y1 = unterkante + 0.3, y2 = bottom - 0.8;
  let xEnde = null;
  if (bereichFrei(seite, xLinks + lw, xRechts - lw, y1, y2, reserviert)) xEnde = xRechts;
  else if (bereichFrei(seite, xLinks + lw, xWertR - lw, y1, y2, reserviert)) xEnde = xWertR;
  if (xEnde === null) return { fehler: 'Unter der Tabelle ist kein Platz für die zwei Zeilen – bitte von Hand eintragen.' };

  const seiteNr = L.page;
  const neueLinien = [];
  for (let k = 1; k <= 2; k++) {
    const y = bottom - k * h;
    neueLinien.push({ seite: seiteNr, x1: xLinks - lw / 2, y1: y, x2: xEnde + lw / 2, y2: y, lw });
  }
  const spalten = xEnde === xRechts ? zusammenfassen([xLinks, xWertL, xWertR, xRechts], 0.5) : zusammenfassen([xLinks, xWertL, xWertR], 0.5);
  for (const x of spalten) neueLinien.push({ seite: seiteNr, x1: x, y1: unterkante - lw / 2, x2: x, y2: bottom + lw / 2, lw });

  // Wert wie in der Summenzeile ausrichten (links oder rechts in der Zelle)
  const wertRechts = (V.minX - xWertL) > (xWertR - V.maxX) + 0.5;
  const texte = [];
  NEUE_ZEILEN.forEach((label, i) => {
    const y = yb - (i + 1) * h;
    texte.push({
      seite: seiteNr, text: label, x: L.maxX, y, rechtsbuendig: true, groesse: L.size,
      vorbildFontRef: L.fontRef, vorbildFontName: L.fontBaseName, vorbildFett: L.fontIsBold,
    });
    texte.push({
      seite: seiteNr, text: werte[i], x: wertRechts ? V.maxX : V.minX, y: V.y - (i + 1) * h, rechtsbuendig: wertRechts, groesse: V.size,
      vorbildFontRef: V.fontRef, vorbildFontName: V.fontBaseName, vorbildFett: V.fontIsBold,
    });
  });
  return { texte, linien: neueLinien, breit: xEnde === xRechts };
}

/**
 * Liest die fertige PDF noch einmal: Original vorne unveraendert, Werte lesbar, Unterschriften da. Wurde Text ersetzt
 * (`weg`), muss der uebrige Text dieser Seiten (`seiten`: vorher) unveraendert am selben Platz stehen.
 */
function pruefe(original, ausgabe, erwartet, { bilder, ohne, weg, seiten }) {
  if (ausgabe.length <= original.length) throw new PDFError('verification', 'Ausgabe zu kurz');
  for (let i = 0; i < original.length; i++) if (ausgabe[i] !== original[i]) throw new PDFError('verification', 'Originalinhalt verändert');
  const neu = new PDFFile(ausgabe);
  const alt = new PDFFile(original);
  if (neu.pageRefs().length !== alt.pageRefs().length) throw new PDFError('verification', 'Seitenzahl');
  const seitenNeu = seitenDaten(neu);
  const nachweise = analyze(linesOf(neu, seitenNeu).filter((l) => !ohne || !ohne.has(l.page)));
  if (nachweise.length !== erwartet.length) throw new PDFError('verification', 'Anzahl Nachweise');
  nachweise.forEach((n, i) => {
    const e = erwartet[i];
    if (e.status !== 'bereit') return;
    if (wertText(n.indirekt) !== e.indirektText) throw new PDFError('verification', `indirekte Stunden nicht lesbar (${wertText(n.indirekt) || 'leer'})`);
    if (wertText(n.gesamt) !== e.gesamtText) throw new PDFError('verification', `Gesamtstunden nicht lesbar (${wertText(n.gesamt) || 'leer'})`);
    if (e.summeNeu && wertText(n.direkt) !== e.direktText) throw new PDFError('verification', `Summe nicht lesbar (${wertText(n.direkt) || 'leer'})`);
  });
  const nah = (a, b) => Math.abs(a - b) < 0.5;
  const texte = (s) => s.lines.flatMap((l) => l.runs);
  for (const seite of new Set(weg.map((r) => r.page))) {
    const neue = texte(seitenNeu[seite]);
    const fehlt = texte(seiten[seite]).find((r) => !weg.includes(r) && !isPlatzhalter(r.text)
      && !neue.some((x) => x.text === r.text && nah(x.minX, r.minX) && nah(x.y, r.y)));
    if (fehlt) throw new PDFError('verification', `Text verändert (${fehlt.text})`);
    const gleich = (a, b) => !!b && a.art === b.art && ['x1', 'y1', 'x2', 'y2'].every((k) => nah(a[k], b[k]));
    if (!seiten[seite].grafik.every((g, k) => gleich(g, seitenNeu[seite].grafik[k]))) throw new PDFError('verification', 'Linien oder Bilder verändert');
  }
  // Unterschriften: Bild an der geplanten Stelle
  for (const b of bilder) {
    const s = seitenNeu[b.seite];
    const da = s && s.grafik.some((g) => g.art === 'bild' && nah(g.x1, b.x) && nah(g.y1, b.y) && nah(g.x2, b.x + b.breite) && nah(g.y2, b.y + b.hoehe));
    if (!da) throw new PDFError('verification', 'Unterschrift nicht gefunden');
  }
}

/** Unterschriftsfeld eines Nachweises: unter der Summenzeile oder oben auf der folgenden Seite */
function feldFuer(n, seiten, nachweise) {
  const summe = n.direkt ? n.direkt.label : null;
  const seite = summe ? summe.page : n.letzteSeite;
  if (!seiten[seite]) return null;
  const feld = unterschriftsFeld(seiten[seite], summe ? summe.y : Infinity);
  if (feld) return feld;
  const naechste = seite + 1;
  if (naechste < seiten.length && !nachweise.some((x) => x !== n && x.ersteSeite === naechste)) {
    return unterschriftsFeld(seiten[naechste]);
  }
  return null;
}

/** Angaben zum Nachweis, unter denen die Auswahl der Fachkraft gemerkt wird (siehe fachkraft.js) */
export function auswahlFuer(n) {
  const r = n.zeitraum ? Tag.parseRange(n.zeitraum) : null;
  return {
    kind: n.name || `ohne Namen ${n.zeitraum} ${n.tage.join(' ')}`,
    monat: r ? `${r[1].year}-${String(r[1].month).padStart(2, '0')}` : '',
    namen: n.fachkraefte,
  };
}

/**
 * Verarbeitet eine PDF.
 * Rechnungsseiten (Kilanka „Bericht“) werden entfernt. Sind die Felder vorhanden, werden nur die Werte eingetragen.
 * Fehlen sie (Kilanka-Vorlage nur mit „Summe“), fuegt die App die zwei Zeilen unter der Summenzeile im Stil der
 * Tabelle ein. Ist eine Unterschrift der Fachkraft hinterlegt, kommt sie ueber die Linie „die Richtigkeit bestätigt“.
 * @param {Uint8Array} data
 * @param {string} standortId
 * @param {{unterschriften?: {name:string, breite:number, hoehe:number, farbe:number[], alpha:Uint8Array}[], merkliste?: object[],
 *   abwesenheiten?: object[], vergleich?: object[], krankStunden?: object[]}} [optionen]
 *   merkliste: wer bei mehreren Fachkraeften im Nachweis betreut hat (siehe fachkraft.js)
 *   abwesenheiten, vergleich, krankStunden: Krankheitstage des Kindes (siehe krankheitFuer in abwesenheit.js)
 * @returns {{nachweise: object[], ausgabe: Uint8Array|null, fehler: string|null, eintragungen: object[], entfernt: number[],
 *   entfernteListen: number[], abwesenheiten?: object[]}}
 *   entfernt: weggelassene Seiten (Rechnung, Abwesenheitsliste), entfernteListen: davon Abwesenheitslisten,
 *   abwesenheiten: die Datei ist eine Abwesenheitsliste
 */
export function verarbeite(data, standortId, optionen = {}) {
  const standort = standortById(standortId);
  const unterschriften = optionen.unterschriften || [];
  const merkliste = optionen.merkliste || [];
  const ergebnis = { nachweise: [], ausgabe: null, fehler: null, eintragungen: [], entfernt: [], entfernteListen: [] };
  let file;
  try {
    file = new PDFFile(data);
  } catch (_) {
    ergebnis.fehler = 'Die Datei konnte nicht gelesen werden. Ist es eine PDF?';
    return ergebnis;
  }
  if (file.isEncrypted) {
    ergebnis.fehler = 'Die PDF ist geschützt (verschlüsselt). Bitte ohne Schutz aus Kilanka exportieren.';
    return ergebnis;
  }
  let seiten, nachweise;
  let ohne = null; // Rechnungsseiten, die nicht entfernt werden konnten: bei der Analyse ueberspringen
  let rechnung = [];
  try {
    seiten = seitenDaten(file);
    rechnung = seiten.map((s, i) => (istRechnungsSeite(s) ? i : -1)).filter((i) => i >= 0);
  } catch (_) {
    ergebnis.fehler = 'Der Inhalt der PDF konnte nicht gelesen werden.';
    return ergebnis;
  }
  // Auswertung oder Liste aus Zeitnachweisen (von dieser App erstellt, evtl. neu gespeichert): nichts eintragen
  const ersteZeile = seiten[0] && seiten[0].lines[0] ? seiten[0].lines[0].runs.map((r) => r.text).join(' ').toLowerCase() : '';
  if (/^indirekte zeit · (auswertung zeitnachweis|liste aller mitarbeiter)/.test(ersteZeile)) {
    ergebnis.fehler = 'Das ist eine Auswertung eines Zeitnachweises (von Indirekte Zeit erstellt), kein Leistungsnachweis.';
    return ergebnis;
  }
  // Abwesenheitsliste: eigene Datei oder Seiten im Bericht
  const eigeneListen = abwesenheitslisten(seiten);
  const listenSeiten = seiten.map((s, i) => (istAbwesenheitsSeite(s) ? i : -1)).filter((i) => i >= 0);
  if (listenSeiten.length === seiten.length) {
    if (eigeneListen.length) ergebnis.abwesenheiten = eigeneListen;
    else ergebnis.fehler = 'Die Abwesenheitsliste konnte nicht gelesen werden (Name oder Zeitraum fehlt).';
    return ergebnis;
  }
  const abwesenheiten = [...(optionen.abwesenheiten || []), ...eigeneListen];
  // SGB und Kreis stehen auf der Rechnung direkt vor dem Nachweis
  let ausRechnung = seiten.map((_, i) => {
    let k = i;
    while (k > 0 && rechnung.includes(k - 1)) k--;
    return rechnung.includes(i) || k === i ? null : rechnungsAngaben(seiten.slice(k, i));
  });
  // Rechnung und Abwesenheitsliste entfernen: neue Datei nur mit den uebrigen Seiten
  const wegSeiten = [...rechnung, ...listenSeiten].sort((a, b) => a - b);
  if (wegSeiten.length && wegSeiten.length < seiten.length) {
    const behalten = seiten.map((_, i) => i).filter((i) => !wegSeiten.includes(i));
    try {
      const rest = nurSeiten(file, behalten, seiten);
      file = new PDFFile(rest);
      seiten = seitenDaten(file);
      ausRechnung = behalten.map((i) => ausRechnung[i]);
      ergebnis.entfernt = wegSeiten.map((i) => i + 1);
      ergebnis.entfernteListen = listenSeiten.map((i) => i + 1);
    } catch (_) {
      ohne = new Set(wegSeiten);
    }
  } else if (wegSeiten.length) ohne = new Set(wegSeiten);
  try {
    nachweise = analyze(linesOf(file, seiten).filter((l) => !ohne || !ohne.has(l.page)));
  } catch (_) {
    ergebnis.fehler = 'Der Inhalt der PDF konnte nicht gelesen werden.';
    return ergebnis;
  }
  if (!nachweise.length || !nachweise.some((n) => n.eintraege.length || n.direkt)) {
    ergebnis.fehler = rechnung.length === seiten.length && rechnung.length
      ? 'Das ist eine Rechnung, kein Leistungsnachweis.'
      : 'In dieser PDF wurde kein Leistungsnachweis erkannt.';
    ergebnis.entfernt = [];
    return ergebnis;
  }

  const eintragungen = [];
  const linien = [];
  const bilder = [];
  const weg = []; // Texte, die ersetzt werden (Summe)

  // Unterschrift der Fachkraft (nur wenn Unterschriften hinterlegt sind)
  const unterschreiben = (n, r, feld, hindernisse = []) => {
    if (!unterschriften.length) return;
    const fk = r.fachkraft;
    if (!n.fachkraefte.length) { r.unterschrift = { status: 'ohneFachkraft', text: 'keine, im Nachweis steht keine betreuende Fachkraft' }; return; }
    if (!feld) { r.unterschrift = { status: 'keinFeld', text: 'keine, im Nachweis ist kein Feld dafür' }; return; }
    const seite = seiten[feld.seite];
    if (hatUnterschrift(seite, feld)) { r.unterschrift = { status: 'vorhanden', text: 'steht schon im Nachweis' }; return; }
    if (!fk) { r.unterschrift = { status: 'auswahl', text: 'kommt nach der Auswahl der Fachkraft' }; return; }
    const { treffer: u, mehrdeutig } = unterschriftSuchen(fk, unterschriften);
    if (mehrdeutig.length) {
      const namen = mehrdeutig.map((x) => `„${anzeigeName(x.name)}“`).join(' und ');
      r.unterschrift = { status: 'mehrdeutig', text: `keine, zu ${fk} passen mehrere (${namen}). Bitte die falsche entfernen.` };
      return;
    }
    if (!u) { r.unterschrift = { status: 'fehlt', text: `keine für ${fk} hinterlegt` }; return; }
    const platz = unterschriftPlatz(seite, feld, u, hindernisse);
    if (!platz) { r.unterschrift = { status: 'keinPlatz', name: u.name, text: 'keine, über der Linie ist kein Platz' }; return; }
    bilder.push({ ...platz, bild: u });
    r.unterschrift = { status: 'eingefuegt', name: u.name, text: `eingefügt (${anzeigeName(u.name)})` };
  };

  nachweise.forEach((n, i) => {
    const tage = anwesenheitstage(n);
    const zeitraum = (n.zeitraum && Tag.parseRange(n.zeitraum)) || (tage.length ? [tage[0], tage[tage.length - 1]] : [null, null]);
    const r = {
      nummer: i + 1, name: n.name, zeitraum: n.zeitraum, von: zeitraum[0], bis: zeitraum[1], bewilligt: n.bewilligt, tage: tage.map(String), zeiten: n.eintraege,
      kreis: null, liste: null, krankheit: null, krankText: null, summeVorher: null, summeNeu: false, zeilen: 0,
      fachkraefte: n.fachkraefte, fachkraft: n.fachkraefte.length === 1 ? n.fachkraefte[0] : null, fachkraftAus: null,
      anzahlTage: tage.length, mehrfachTage: mehrfachTage(n).map((t) => t.kurz), eintraege: n.eintraege.length,
      direkt: null, direktText: null, indirekt: null, indirektText: null, gesamt: null, gesamtText: null,
      formel: null, status: 'bereit', fehlertext: null, hinweise: [], eingefuegt: false, unterschrift: null,
      seite: n.indirekt ? n.indirekt.label.page : n.direkt ? n.direkt.label.page : n.letzteSeite,
    };
    // mehrere Fachkraefte im Nachweis: nicht raten, wer betreut hat, sondern die Auswahl nehmen
    if (n.fachkraefte.length > 1) {
      const auswahl = gemerkteFachkraft(merkliste, auswahlFuer(r));
      if (auswahl) { r.fachkraft = auswahl.name; r.fachkraftAus = auswahl.aus; }
    }
    const fehler = (text) => { r.status = 'fehler'; r.fehlertext = text; ergebnis.nachweise.push(r); };

    // Direkte Stunden: Wert aus der PDF, sonst Summe der Zeilen
    const alleMitZeit = n.eintraege.length > 0 && n.eintraege.every((e) => e.minuten !== null);
    const zeilenSumme = n.eintraege.reduce((s, e) => s + (e.stunden || 0), 0);
    r.zeilen = alleMitZeit ? DE.centiFromMinutes(n.eintraege.reduce((s, e) => s + e.minuten, 0)) : zeilenSumme;
    const dWert = wertText(n.direkt);
    const dMinuten = dWert !== null ? DE.parseHourMinute(dWert) : null;
    let direkt = r.zeilen;
    if (dWert !== null) direkt = dMinuten !== null ? DE.centiFromMinutes(dMinuten) : DE.parseCenti(dWert) || 0;
    else if (n.direkt) r.hinweise.push('Kein Wert bei den direkten Stunden gefunden – Summe der Zeilen verwendet.');
    r.direkt = direkt;
    r.direktText = dWert !== null ? dWert : DE.format(direkt);

    if (!tage.length) return fehler('Keine Einträge mit Stunden gefunden.');
    if (!!n.indirekt !== !!n.gesamt) {
      return fehler(`In der PDF gibt es nur das Feld ${n.indirekt ? '„Indirekte Stunden gesamt“' : '„Gesamtstunden“'} – das andere fehlt. Bitte die Vorlage prüfen.`);
    }

    // Kind krank: abrechenbare Tage kommen zur Summe dazu, nicht abrechenbare mit Stunden zaehlen fuer die indirekte Zeit nicht
    const { kreis, sgb } = ausRechnung[n.ersteSeite] || {};
    r.kreis = kreis || null;
    Object.assign(r, krankheitFuer({ name: n.name, von: r.von, bis: r.bis, eintraege: n.eintraege }, abwesenheiten, standort.krankTage,
      { sgbRechnung: sgb, vergleich: optionen.vergleich, krankStunden: optionen.krankStunden }));
    const zusatz = r.krankheit ? r.krankheit.zusatz.reduce((s, k) => s + k.centi, 0) : 0;
    const konflikt = new Set(r.krankheit ? r.krankheit.konflikt.map((k) => k.tag.key) : []);
    const zaehlend = n.eintraege.filter((e) => !konflikt.has(e.tag.key));
    const nichtErlaubt = n.eintraege.filter((e) => konflikt.has(e.tag.key)).reduce((s, e) => s + stundenVon(e), 0);

    // In einer Datei, die die App schon ergaenzt hat, stecken die Krankheitstage bereits in der Summe
    const toleranz = 0.5 * Math.max(1, n.eintraege.length) + 0.1;
    const ausgefuellt = wertText(n.indirekt) !== null && wertText(n.gesamt) !== null;
    const schonDrin = zusatz > 0 && ausgefuellt && Math.abs(direkt - r.zeilen - zusatz) <= toleranz;
    if (dWert !== null && alleMitZeit && !ausgefuellt && Math.abs(r.zeilen - direkt) > 1.1 && Math.abs(zeilenSumme - direkt) > toleranz) {
      r.hinweise.push(`Die Zeilen ergeben ${DE.format(r.zeilen)} Std., in der PDF stehen ${dWert} Std. als direkte Stunden. Verwendet wird der Wert aus der PDF.`);
    }
    r.direkt = direkt + (schonDrin ? 0 : zusatz);
    r.summeNeu = r.direkt !== direkt;

    const ind = standort.berechne({ ...n, eintraege: zaehlend }, r.direkt - nichtErlaubt);
    r.formel = ind.formel;
    r.indirekt = ind.centi;
    r.gesamt = r.direkt + ind.centi;
    const inMinuten = (centi) => rhu(centi * 60, 100);
    const stundenText = (centi) => (dMinuten !== null ? DE.formatHourMinute(inMinuten(centi)) : DE.format(centi));
    if (zusatz) {
      r.krankText = stundenText(zusatz);
      r.summeVorher = stundenText(r.direkt - zusatz);
    }
    if (dMinuten !== null) {
      const dm = dMinuten + (r.summeNeu ? inMinuten(zusatz) : 0);
      const im = ind.minuten !== undefined ? ind.minuten : inMinuten(ind.centi);
      if (r.summeNeu) r.direktText = DE.formatHourMinute(dm);
      r.indirektText = DE.formatHourMinute(im);
      r.gesamtText = DE.formatHourMinute(dm + im);
    } else {
      if (r.summeNeu) r.direktText = dWert !== null ? dWert.replace(/^[\d.,]+/, DE.format(r.direkt)) : DE.format(r.direkt);
      r.indirektText = DE.format(ind.centi);
      r.gesamtText = DE.format(r.gesamt);
    }
    if (n.bewilligt !== null && r.gesamt > n.bewilligt) {
      r.hinweise.push(`Die Gesamtstunden (${r.gesamtText}) liegen über den bewilligten ${DE.format(n.bewilligt)} Std.`);
    }

    // neue Summe: ersetzt die alte an derselben Stelle
    const summeEintragen = () => {
      if (!r.summeNeu) return;
      weg.push(n.direkt.wert);
      eintragungen.push(platzierung(n.direkt, r.direktText, n.direkt.wert, n.direkt.label, n.stundenKopf, n.stundenSpalte));
    };
    if (r.summeNeu && !(n.direkt && n.direkt.wert && entfernbar(n.direkt.wert))) {
      return fehler(`Die Summe lässt sich in dieser PDF nicht anpassen (mit den Krankheitstagen ${r.direktText} Std.) – bitte von Hand eintragen.`);
    }

    // Feld fuer die Unterschrift: der Platz darueber bleibt frei
    const feld = feldFuer(n, seiten, nachweise);
    const reserviert = feld ? [unterschriftsBereich(feld)] : [];

    // Felder fehlen: Zeilen einfuegen
    if (!n.indirekt && !n.gesamt) {
      const seiteNr = n.direkt ? n.direkt.label.page : 0;
      const plan = einfuegePlan(n, seiten[seiteNr], [r.indirektText, r.gesamtText], reserviert.filter((x) => x.seite === seiteNr));
      if (plan.fehler) return fehler(plan.fehler);
      r.eingefuegt = true;
      r.seite = n.direkt.label.page;
      summeEintragen();
      eintragungen.push(...plan.texte);
      linien.push(...plan.linien);
      ergebnis.nachweise.push(r);
      // neue Zeilen als Hindernis fuer die Unterschrift
      const xs = plan.linien.flatMap((l) => [l.x1, l.x2]), ys = plan.linien.flatMap((l) => [l.y1, l.y2]);
      const zeilen = feld && feld.seite === seiteNr && xs.length
        ? [{ x1: Math.min(...xs), x2: Math.max(...xs), y1: Math.min(...ys), y2: Math.max(...ys) }] : [];
      unterschreiben(n, r, feld, zeilen);
      return;
    }

    const belegt = n.indirekt.belegt || n.gesamt.belegt;
    if (belegt) {
      const welches = n.indirekt.belegt ? '„Indirekte Stunden gesamt“' : '„Gesamtstunden“';
      return fehler(`Im Feld ${welches} steht bereits „${belegt.text}“ – nichts eingetragen.`);
    }
    const vi = wertText(n.indirekt), vg = wertText(n.gesamt);
    if (vi !== null || vg !== null) {
      if (vi === r.indirektText && vg === r.gesamtText) {
        r.status = 'bereitsErgaenzt';
        ergebnis.nachweise.push(r);
        unterschreiben(n, r, feld);
        return;
      }
      return fehler(`Die Felder sind schon ausgefüllt (indirekt ${vi || 'leer'}, gesamt ${vg || 'leer'}) – nichts überschrieben. Zum Neuberechnen bitte die Datei aus Kilanka laden.`);
    }

    summeEintragen();
    const vorbild = n.direkt ? n.direkt.wert : null;
    eintragungen.push(platzierung(n.indirekt, r.indirektText, vorbild, n.direkt ? n.direkt.label : null, n.stundenKopf, n.stundenSpalte));
    eintragungen.push(platzierung(n.gesamt, r.gesamtText, vorbild, n.direkt ? n.direkt.label : null, n.stundenKopf, n.stundenSpalte));
    ergebnis.nachweise.push(r);
    unterschreiben(n, r, feld);
  });

  // nur die Rechnungsseite entfernt (z. B. Nachweis schon ergaenzt): die neue Datei ist das Ergebnis
  if (!eintragungen.length && !bilder.length) {
    if (ergebnis.entfernt.length) ergebnis.ausgabe = file.data;
    return ergebnis;
  }
  try {
    const { data: out, placed } = stamp(eintragungen, file, linien, bilder, weg);
    pruefe(file.data, out, ergebnis.nachweise, { bilder, ohne, weg, seiten });
    ergebnis.ausgabe = out;
    ergebnis.eintragungen = placed.filter((p) => !NEUE_ZEILEN.includes(p.text));
  } catch (e) {
    ergebnis.fehler = `Die Werte konnten nicht sicher eingetragen werden (${e.message}). Die Datei wurde nicht verändert.`;
    for (const r of ergebnis.nachweise) {
      if (r.status === 'bereit') { r.status = 'fehler'; r.fehlertext = 'Nicht eingetragen.'; }
      if (r.unterschrift && r.unterschrift.status === 'eingefuegt') r.unterschrift = { status: 'fehler', text: 'wurde nicht eingefügt' };
    }
    if (ergebnis.entfernt.length) {
      ergebnis.ausgabe = file.data;
      ergebnis.fehler = `Die Werte konnten nicht sicher eingetragen werden (${e.message}). Gespeichert wird nur der Nachweis ohne Rechnungsseite.`;
    }
  }
  return ergebnis;
}
