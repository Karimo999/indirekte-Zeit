// Rechnungsseiten erkennen und eine neue PDF nur mit den übrigen Seiten schreiben.
// Kilanka gibt beim „Bericht“ die Rechnung vor dem Leistungsnachweis aus; gespeichert werden soll nur der Nachweis.
import { PDFError, PDict, PName, PRef, PStream, PString, ByteWriter, writeObject, nameOf } from './core.js';
import { PDFFile } from './file.js';
import { TextExtractor, layoutLines } from './text.js';
import { kennung } from './pdfneu.js';

const NACHWEIS_KOPF = ['junger mensch', 'klient', 'klientin', 'name des jungen menschen', 'betreuende fachkraft'];

/**
 * Ist das eine Rechnungsseite? Merkmale: Rechnungsnummer/-datum im Kopf und eine Positionstabelle
 * (Pos., Bezeichnung) oder der Titel „Rechnung“ bzw. „Rechnungsbetrag“. Seiten mit Merkmalen eines
 * Leistungsnachweises (Kopf mit „Junger Mensch“, Tabelle mit Tag und Stunden) sind nie Rechnungsseiten.
 */
export function istRechnungsSeite(seite) {
  const zeilen = seite.lines.map((l) => l.runs.map((r) => r.normalized));
  const alle = zeilen.flat();
  if (alle.some((n) => NACHWEIS_KOPF.includes(n))) return false;
  if (zeilen.some((z) => z.some((n) => n === 'tag' || n === 'datum') && z.some((n) => n === 'stunden' || n.startsWith('zeitbereich')))) return false;
  const kopf = alle.some((n) => /^rechnungs-?(nummer|datum|nr)/.test(n));
  const positionen = zeilen.some((z) => z.some((n) => n === 'pos.' || n === 'pos' || n === 'position') && z.includes('bezeichnung'));
  const titel = alle.some((n) => /^rechnung( |$)/.test(n) || n.includes('rechnungsbetrag'));
  return kopf && (positionen || titel);
}

/** Text und Grafik aller Seiten (wie seitenDaten in nachweis.js) */
function seitenLesen(file) {
  const ex = new TextExtractor(file);
  return file.pageRefs().map((ref, i) => {
    const s = ex.seite(ref);
    return { ...s, lines: layoutLines(s.glyphs, i) };
  });
}

const textVon = (seite) => seite.lines.map((l) => l.runs.map((r) => r.text).join(' ')).join('\n');

/** Verweist das Objekt (auch ueber weitere Objekte) auf eine der Seiten in `nummern`? */
function verweistAuf(file, o, nummern, gesehen = new Set(), tiefe = 0) {
  if (tiefe > 12) return false;
  if (o instanceof PRef) {
    if (nummern.has(o.num)) return true;
    if (gesehen.has(o.num)) return false;
    gesehen.add(o.num);
    const ziel = file.object(o);
    if (ziel instanceof PDict && nameOf(ziel.get('Type')) === 'Page') return false;
    return verweistAuf(file, ziel, nummern, gesehen, tiefe + 1);
  }
  if (Array.isArray(o)) return o.some((x) => verweistAuf(file, x, nummern, gesehen, tiefe + 1));
  if (o instanceof PStream) return verweistAuf(file, o.dict, nummern, gesehen, tiefe + 1);
  if (o instanceof PDict) {
    for (const [k, v] of o.entries()) {
      if (k === 'Parent' || k === 'P') continue;
      if (verweistAuf(file, v, nummern, gesehen, tiefe + 1)) return true;
    }
  }
  return false;
}

/**
 * Neue PDF nur mit den Seiten `behalten` (Indizes, in dieser Reihenfolge). Inhalte, Schriften und Bilder dieser
 * Seiten werden unverändert übernommen, Katalog und Seitenbaum neu angelegt. Nichts von den übrigen Seiten bleibt
 * in der Datei (kein inkrementelles Update). Das Ergebnis wird gegengelesen: gleiche Seiteninhalte, gleicher Text.
 * @param {PDFFile} file
 * @param {number[]} behalten
 * @param {object[]} [seitenAlt] Text und Grafik der alten Seiten (sonst neu gelesen)
 * @returns {Uint8Array}
 */
export function nurSeiten(file, behalten, seitenAlt) {
  if (file.isEncrypted) throw new PDFError('encrypted', 'Die PDF ist verschlüsselt');
  const alle = file.pageRefs();
  const keep = behalten.map((i) => alle[i]);
  if (!keep.length || keep.some((r) => !r)) throw new PDFError('notFound', 'Seiten');
  const keepNums = new Set(keep.map((r) => r.num));
  const wegNums = new Set(alle.filter((r) => !keepNums.has(r.num)).map((r) => r.num));

  // Knoten des alten Seitenbaums: Verweise darauf zeigen kuenftig auf den neuen Seitenbaum
  const root = file.dictionary(file.trailer.get('Root'));
  const baum = new Set();
  const sammle = (o, tiefe) => {
    if (!(o instanceof PRef) || tiefe > 64 || baum.has(o.num) || keepNums.has(o.num) || wegNums.has(o.num)) return;
    const d = file.dictionary(o);
    if (!d || nameOf(d.get('Type')) === 'Page') return;
    baum.add(o.num);
    const kids = file.resolve(d.get('Kids'));
    if (Array.isArray(kids)) for (const k of kids) sammle(k, tiefe + 1);
  };
  sammle(root && root.get('Pages'), 0);

  let naechste = 1;
  const katalogRef = new PRef(naechste++, 0);
  const baumRef = new PRef(naechste++, 0);
  const nummer = new Map(); // alte Objektnummer -> neue
  const offen = [];
  const neuerVerweis = (alt) => {
    if (!nummer.has(alt.num)) { nummer.set(alt.num, naechste++); offen.push(alt); }
    return new PRef(nummer.get(alt.num), 0);
  };
  const umschreiben = (o) => {
    if (o instanceof PRef) {
      if (wegNums.has(o.num)) return null;
      if (baum.has(o.num)) return baumRef;
      const ziel = file.object(o);
      if (ziel === null || ziel === undefined) return null;
      return neuerVerweis(o);
    }
    if (Array.isArray(o)) return o.map(umschreiben);
    if (o instanceof PDict) {
      const d = new PDict();
      for (const [k, v] of o.entries()) d.set(k, umschreiben(v));
      return d;
    }
    if (o instanceof PStream) {
      const d = o.dict.clone();
      d.delete('Length'); // wird beim Schreiben aus den Daten gesetzt
      return new PStream(umschreiben(d), o.data);
    }
    return o;
  };

  // Seiten vorbereiten: geerbte Angaben uebernehmen, Verweise auf entfernte Seiten weglassen
  const seitenVorlage = new Map();
  const kids = [];
  for (const alt of keep) {
    const orig = file.dictionary(alt);
    const d = orig.clone();
    for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
      if (!d.has(k)) {
        const v = file.inherited(orig, k);
        if (v !== undefined) d.set(k, v);
      }
    }
    for (const k of ['Parent', 'B', 'AA']) d.delete(k);
    const annots = file.resolve(d.get('Annots'));
    if (Array.isArray(annots)) {
      const bleiben = annots.filter((a) => !verweistAuf(file, a, wegNums));
      if (bleiben.length) d.set('Annots', bleiben);
      else d.delete('Annots');
    }
    seitenVorlage.set(alt.num, d);
    kids.push(neuerVerweis(alt));
  }

  const katalog = new PDict([['Type', new PName('Catalog')], ['Pages', baumRef]]);
  if (root) {
    for (const k of ['Lang', 'ViewerPreferences']) {
      const v = root.get(k);
      if (v !== undefined && !verweistAuf(file, v, wegNums)) katalog.set(k, umschreiben(v));
    }
  }
  const infoAlt = file.trailer.get('Info');
  const info = infoAlt instanceof PRef && file.dictionary(infoAlt) ? umschreiben(infoAlt) : null;

  // alle erreichbaren Objekte uebernehmen (die Liste waechst, solange neue Verweise auftauchen)
  const objekte = new Map(); // neue Nummer -> Objekt
  for (let i = 0; i < offen.length; i++) {
    const alt = offen[i];
    const neu = nummer.get(alt.num);
    if (seitenVorlage.has(alt.num)) {
      const d = umschreiben(seitenVorlage.get(alt.num));
      d.set('Parent', baumRef);
      objekte.set(neu, d);
    } else {
      objekte.set(neu, umschreiben(file.object(alt)));
    }
  }
  objekte.set(katalogRef.num, katalog);
  objekte.set(baumRef.num, new PDict([['Type', new PName('Pages')], ['Kids', kids], ['Count', kids.length]]));

  // schreiben
  const kopf = /^%PDF-(\d\.\d)/.exec(String.fromCharCode(...file.data.subarray(0, 16)));
  const w = new ByteWriter();
  w.str(`%PDF-${kopf ? kopf[1] : '1.7'}\n`);
  w.bytes(Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const anzahl = naechste;
  const offsets = new Array(anzahl).fill(0);
  for (let n = 1; n < anzahl; n++) {
    offsets[n] = w.length;
    w.str(`${n} 0 obj\n`);
    writeObject(w, objekte.has(n) ? objekte.get(n) : null);
    w.str('\nendobj\n');
  }
  const xref = w.length;
  w.str(`xref\n0 ${anzahl}\n0000000000 65535 f \n`);
  for (let n = 1; n < anzahl; n++) w.str(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  const neueKennung = kennung(w.result());
  const idAlt = file.resolve(file.trailer.get('ID'));
  const ersteKennung = Array.isArray(idAlt) && idAlt[0] instanceof PString ? idAlt[0] : new PString(neueKennung, true);
  const trailer = new PDict([['Size', anzahl], ['Root', katalogRef]]);
  if (info) trailer.set('Info', info);
  trailer.set('ID', [ersteKennung, new PString(neueKennung, true)]);
  w.str('trailer\n');
  writeObject(w, trailer);
  w.str(`\nstartxref\n${xref}\n%%EOF\n`);
  const ausgabe = w.result();

  // gegenlesen
  const neu = new PDFFile(ausgabe);
  if (neu.wasReconstructed) throw new PDFError('verification', 'neue Datei nicht sauber lesbar');
  const neueSeiten = neu.pageRefs();
  if (neueSeiten.length !== keep.length) throw new PDFError('verification', 'Seitenzahl');
  const alt = seitenAlt || seitenLesen(file);
  const gelesen = seitenLesen(neu);
  keep.forEach((ref, i) => {
    const a = file.contentData(file.dictionary(ref));
    const b = neu.contentData(neu.dictionary(neueSeiten[i]));
    if (a.length !== b.length || a.some((x, k) => x !== b[k])) throw new PDFError('verification', `Inhalt von Seite ${behalten[i] + 1}`);
    const ta = textVon(alt[behalten[i]]);
    const tb = textVon(gelesen[i]);
    if (ta !== tb) throw new PDFError('verification', `Text von Seite ${behalten[i] + 1}`);
  });
  return ausgabe;
}
