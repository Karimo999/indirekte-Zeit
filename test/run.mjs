// Prueft die Rechen- und PDF-Logik an allen Testfaellen (beide Standorte).
// Aufruf: npm test
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verarbeite, seitenDaten } from '../src/engine/nachweis.js';
import { PDFFile } from '../src/engine/file.js';
import { PRef, PStream } from '../src/engine/core.js';
import { leseZeitnachweis, berechneZeitnachweis } from '../src/engine/zeitnachweis.js';
import { erstelleBericht, berichtDateiname } from '../src/engine/bericht.js';
import { istBericht } from '../src/engine/pdfneu.js';
import { entpacken } from '../src/app/ui.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'faelle');
const erwartet = JSON.parse(readFileSync(join(DIR, 'erwartet.json'), 'utf8'));
const ERWARTETER_STATUS = {
  muster: 'bereit', summe: 'bereit', labels2: 'bereit', frei: 'bereit',
  alt: 'bereit', // heutiger Kilanka-Stand: Zeilen werden eingefuegt
  gefuellt: 'bereitsErgaenzt', strich: 'fehler', kein_platz: 'fehler',
};

let ok = 0;
let fehler = 0;
for (const standort of ['segeberg', 'pinneberg']) {
  for (const datei of readdirSync(DIR).filter((f) => f.endsWith('.pdf')).sort()) {
    const e = erwartet[datei];
    if (!e) continue;
    const data = new Uint8Array(readFileSync(join(DIR, datei)));
    const r = verarbeite(data, standort);
    const probleme = [];
    let status = ERWARTETER_STATUS[e.variant];
    // bereits ausgefuellte Datei enthaelt Segeberg-Werte -> unter Pinneberg Konflikt
    if (e.variant === 'gefuellt' && standort === 'pinneberg') status = 'fehler';
    if (r.nachweise.length !== e.nachweise.length) probleme.push(`Anzahl ${r.nachweise.length} statt ${e.nachweise.length}`);
    r.nachweise.forEach((n, i) => {
      const x = e.nachweise[i];
      if (!x) return;
      if (n.anzahlTage !== x.tage) probleme.push(`Tage ${n.anzahlTage} statt ${x.tage}`);
      if (n.direktText !== x.direkt) probleme.push(`direkt ${n.direktText} statt ${x.direkt}`);
      if (x.fachkraft && n.fachkraft !== x.fachkraft) probleme.push(`Fachkraft ${n.fachkraft} statt ${x.fachkraft}`);
      const soll = standort === 'pinneberg' && x.pinneberg ? x.pinneberg : x;
      if (soll.indirekt && n.indirektText !== soll.indirekt) probleme.push(`indirekt ${n.indirektText} statt ${soll.indirekt}`);
      if (soll.gesamt && n.gesamtText !== soll.gesamt) probleme.push(`gesamt ${n.gesamtText} statt ${soll.gesamt}`);
      if (n.status !== status) probleme.push(`Status ${n.status} statt ${status}`);
    });
    if (status === 'bereit') {
      if (!r.ausgabe) probleme.push('keine Ausgabe: ' + r.fehler);
      else {
        for (let i = 0; i < data.length; i++) if (r.ausgabe[i] !== data[i]) { probleme.push('Original-Bytes verändert'); break; }
        try { new PDFFile(r.ausgabe); } catch (err) { probleme.push('Ausgabe nicht lesbar'); }
        // zweiter Durchlauf: nichts doppelt eintragen
        const r2 = verarbeite(r.ausgabe, standort);
        if (r2.ausgabe || r2.nachweise.some((n) => n.status !== 'bereitsErgaenzt')) probleme.push('zweiter Durchlauf nicht „bereits ergänzt“');
      }
    } else if (r.ausgabe) probleme.push('unerwartete Ausgabe');
    if (probleme.length) {
      fehler++;
      console.log(`FEHLER ${standort.padEnd(9)} ${datei}: ${probleme.join('; ')}`);
    } else ok++;
  }
}
// Auswertung als PDF: lesbar, alle Angaben als Text enthalten, Schriften eingebettet und gueltig
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
function berichtPruefen(datei, zn, standort, r) {
  const probleme = [];
  const monatText = `${MONATE[zn.bis.month - 1]} ${zn.bis.year}`;
  const pdf = erstelleBericht({
    mitarbeiter: zn.mitarbeiter, monatText, stichtag: String(zn.bis), indirekt: r.indirekt,
    teile: [{ dateiname: datei, zeitnachweis: zn, ergebnis: r }], standortId: standort,
    erstellt: new Date(2026, 11, 4, 9, 30), programm: 'Indirekte Zeit Test',
  });
  if (!istBericht(pdf)) probleme.push('nicht als Auswertung erkennbar');
  let file;
  try { file = new PDFFile(pdf); } catch (err) { return [`PDF nicht lesbar: ${err.message}`]; }
  const seiten = seitenDaten(file);
  const zeilen = seiten.flatMap((s) => s.lines.map((l) => l.runs.map((x) => x.text).join(' ')));
  const text = zeilen.join('\n');
  const fehlt = (t) => !text.includes(t);
  for (const t of [zn.mitarbeiter, `${r.indirektText} Std.`, `Buchungswert ${r.indirektText}`, `Stichtag ${zn.bis}`,
    `Bemerkung Indirekte Zeit ${monatText}`, ...r.klienten.map((k) => k.name), `Seite ${seiten.length} von ${seiten.length}`]) {
    if (fehlt(t)) probleme.push(`Text fehlt: ${t}`);
  }
  const datumsZeilen = zeilen.filter((z) => /^(Mo|Di|Mi|Do|Fr|Sa|So) \d\d\.\d\d\.\d{4}/.test(z)).length;
  if (datumsZeilen !== zn.eintraege.length) probleme.push(`${datumsZeilen} statt ${zn.eintraege.length} Einträge in der Tabelle`);
  if (!zeilen.some((z) => z.startsWith('Summe') && z.endsWith(r.indirektText) && z.includes(String(r.eintraegeMitKlient)))) {
    if (!r.kappung) probleme.push('Summenzeile der Berechnung fehlt');
  }
  // eingebettete Schriften: gueltige TrueType-Dateien, nur benutzte Glyphen
  let schriften = 0;
  for (const [num] of file.allEntries()) {
    const o = file.object(new PRef(num, 0));
    if (!(o instanceof PStream) || !o.dict.has('Length1')) continue;
    schriften++;
    const ttf = file.decode(o);
    if (ttf.length !== o.dict.get('Length1')) probleme.push('Länge der Schrift stimmt nicht');
    if (u32(ttf, 0) !== 0x00010000) probleme.push('Schrift ist keine TrueType-Datei');
    if (ttf.length > 40000) probleme.push(`Schrift zu groß (${ttf.length} Bytes) – Teilmenge?`);
  }
  if (schriften !== 2) probleme.push(`${schriften} statt 2 Schriften eingebettet`);
  // eigene Auswertung wird nie als Leistungsnachweis bearbeitet
  const v = verarbeite(pdf, standort);
  if (v.ausgabe || v.nachweise.length) probleme.push('Auswertung wird als Leistungsnachweis gelesen');
  if (entpacken([{ name: 'a.pdf', bytes: pdf, quelle: {}, schluessel: 'a' }]).berichte !== 1) probleme.push('Auswertung beim Öffnen nicht übersprungen');
  return probleme;
}

// Zeitnachweise (Excel) der Mitarbeiter: indirekte Stunden fuers Stundenkonto
const zeitnachweise = JSON.parse(readFileSync(join(DIR, 'erwartet_zeitnachweis.json'), 'utf8'));
for (const [datei, e] of Object.entries(zeitnachweise)) {
  const zn = leseZeitnachweis(new Uint8Array(readFileSync(join(DIR, datei))));
  for (const standort of ['segeberg', 'pinneberg']) {
    const probleme = [];
    if (zn.fehler) probleme.push(zn.fehler);
    else {
      const r = berechneZeitnachweis(zn, standort);
      if (zn.mitarbeiter !== e.mitarbeiter) probleme.push(`Mitarbeiter ${zn.mitarbeiter}`);
      if (zn.zeitraum !== e.zeitraum) probleme.push(`Zeitraum ${zn.zeitraum}`);
      if (r.klienten.length !== e.klienten) probleme.push(`${r.klienten.length} Klienten`);
      if (r.indirektText !== e[standort]) probleme.push(`indirekt ${r.indirektText} statt ${e[standort]}`);
      probleme.push(...berichtPruefen(datei, zn, standort, r).map((t) => `Auswertung: ${t}`));
    }
    if (probleme.length) {
      fehler++;
      console.log(`FEHLER ${standort.padEnd(9)} ${datei}: ${probleme.join('; ')}`);
    } else ok++;
  }
}
// keine Excel-Tabelle mit Zeitnachweis -> verstaendliche Meldung
{
  const leer = leseZeitnachweis(new Uint8Array([80, 75, 3, 4]));
  if (!leer.fehler) { fehler++; console.log('FEHLER: kaputte Excel-Datei ohne Meldung'); } else ok++;
}

// Dateinamen der Auswertungen
{
  const namen = [
    ['Müller-Lüdenscheidt, Jürgen', 'Indirekte_Zeit_Mueller_Luedenscheidt_Juergen_2026-09.pdf'],
    ['Şahin-Nguyễn, Łucja', 'Indirekte_Zeit_Sahin_Nguyen_Lucja_2026-09.pdf'],
    ['Ковальчук, Олена', 'Indirekte_Zeit_Kovalchuk_Olena_2026-09.pdf'],
    ['', 'Indirekte_Zeit_Mitarbeiter_2026-09.pdf'],
  ];
  for (const [n, soll] of namen) {
    const ist = berichtDateiname(n, '2026-09');
    if (ist !== soll) { fehler++; console.log(`FEHLER Dateiname ${n}: ${ist}`); } else ok++;
  }
}

console.log(`\n${ok} von ${ok + fehler} Prüfungen bestanden`);
process.exit(fehler ? 1 : 0);
