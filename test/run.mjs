// Prueft die Rechen- und PDF-Logik an allen Testfaellen (beide Standorte).
// Aufruf: npm test
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verarbeite, seitenDaten } from '../src/engine/nachweis.js';
import { PDFFile } from '../src/engine/file.js';
import { PRef, PStream } from '../src/engine/core.js';
import { leseZeitnachweis, berechneZeitnachweis } from '../src/engine/zeitnachweis.js';
import { erstelleBericht, erstelleListe, berichtDateiname, listeDateiname, sammlungDateiname, zeitraumKurz } from '../src/engine/bericht.js';
import { Tag } from '../src/engine/nachweis.js';
import { istBericht } from '../src/engine/pdfneu.js';
import { entpacken } from '../src/app/ui.js';
import { namensSchluessel, unterschriftZu, unterschriftSuchen, anzeigeName } from '../src/engine/namen.js';
import { unterschriftenAlsText, unterschriftenAusText } from '../src/engine/unterschrift.js';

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
    const entfernt = e.entfernt || [];
    if (JSON.stringify(r.entfernt) !== JSON.stringify(entfernt)) probleme.push(`Rechnungsseiten ${JSON.stringify(r.entfernt)} statt ${JSON.stringify(entfernt)}`);
    if (status === 'bereit') {
      if (!r.ausgabe) probleme.push('keine Ausgabe: ' + r.fehler);
      else {
        if (!entfernt.length) {
          for (let i = 0; i < data.length; i++) if (r.ausgabe[i] !== data[i]) { probleme.push('Original-Bytes verändert'); break; }
        } else probleme.push(...ohneRechnungPruefen(data, r.ausgabe, entfernt));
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
// Rechnungsseiten weg: Seitenzahl, kein Text der Rechnung mehr in der Datei, Nachweis-Seiten unverändert
function ohneRechnungPruefen(original, ausgabe, entfernt) {
  const probleme = [];
  const alt = new PDFFile(original);
  const neu = new PDFFile(ausgabe);
  const altSeiten = seitenDaten(alt);
  const neuSeiten = seitenDaten(neu);
  if (neuSeiten.length !== altSeiten.length - entfernt.length) probleme.push(`${neuSeiten.length} Seiten statt ${altSeiten.length - entfernt.length}`);
  const zeilen = (s) => s.lines.map((l) => l.runs.map((x) => x.text).join(' '));
  const text = (s) => zeilen(s).join('\n');
  const behalten = altSeiten.map((_, i) => i).filter((i) => !entfernt.includes(i + 1));
  behalten.forEach((i, k) => {
    // jede Zeile der alten Seite steht noch auf der neuen (dazu kommen nur die eingefuegten Zeilen)
    const neu = neuSeiten[k] ? new Set(zeilen(neuSeiten[k])) : new Set();
    if (zeilen(altSeiten[i]).some((z) => !neu.has(z))) probleme.push(`Seite ${i + 1} verändert`);
  });
  // auch in den Rohdaten der Datei darf nichts von der Rechnung stehen
  const roh = [];
  for (const [num] of neu.allEntries()) {
    const o = neu.object(new PRef(num, 0));
    if (o instanceof PStream) { try { roh.push(new TextDecoder('latin1').decode(neu.decode(o))); } catch (_) { /* Bild */ } }
  }
  const alles = neuSeiten.map(text).join('\n');
  for (const wort of ['Rechnung', 'Bezeichnung', 'Musterstadt']) {
    if (alles.includes(wort)) probleme.push(`„${wort}“ steht noch in der PDF`);
  }
  if (!roh.length) probleme.push('keine Inhalte in der neuen Datei');
  return probleme;
}

/** Test-Unterschrift: geschwungene Linie mit weichen Kanten */
function testUnterschrift(name, breite = 420, hoehe = 140, farbe = [20, 40, 120]) {
  const alpha = new Uint8Array(breite * hoehe);
  for (let t = 0; t <= 1; t += 0.0005) {
    const cx = 10 + t * (breite - 20);
    const cy = hoehe / 2 + Math.sin(t * 14) * hoehe * 0.3 * (1 - t * 0.5);
    for (let y = Math.floor(cy - 4); y <= cy + 4; y++) {
      for (let x = Math.floor(cx - 4); x <= cx + 4; x++) {
        if (x < 0 || y < 0 || x >= breite || y >= hoehe) continue;
        const a = Math.max(0, Math.min(1, 3.5 - Math.hypot(x - cx, y - cy)));
        alpha[y * breite + x] = Math.max(alpha[y * breite + x], Math.round(a * 255));
      }
    }
  }
  return { name, breite, hoehe, farbe, alpha };
}

// Unterschriften: Zuordnung über den Namen, Einsetzen ins Feld, nichts doppelt
{
  const unterschriften = [testUnterschrift('Max Schulbegleiter'), testUnterschrift('Jemand Anderes')];
  for (const standort of ['segeberg', 'pinneberg']) {
    for (const [datei, e] of Object.entries(erwartet)) {
      if (!e.unterschriften) continue;
      const probleme = [];
      const data = new Uint8Array(readFileSync(join(DIR, datei)));
      const r = verarbeite(data, standort, { unterschriften });
      const ist = r.nachweise.map((n) => (n.unterschrift ? n.unterschrift.status : null));
      if (JSON.stringify(ist) !== JSON.stringify(e.unterschriften)) probleme.push(`Unterschriften ${JSON.stringify(ist)} statt ${JSON.stringify(e.unterschriften)}`);
      if (!r.ausgabe) probleme.push('keine Ausgabe: ' + r.fehler);
      else {
        const neu = new PDFFile(r.ausgabe);
        const seiten = seitenDaten(neu);
        // eingesetzte Unterschrift: Bild mit weicher Maske, über der Linie, nicht breiter als die Linie
        let bilder = 0;
        for (const [num] of neu.allEntries()) {
          const o = neu.object(new PRef(num, 0));
          if (o instanceof PStream && o.dict.get('SMask')) bilder++;
        }
        const soll = e.unterschriften.filter((x) => x === 'eingefuegt').length ? 1 : 0;
        if (bilder !== soll) probleme.push(`${bilder} Unterschrift-Bilder statt ${soll}`);
        for (const n of r.nachweise) {
          if (!n.unterschrift || n.unterschrift.status !== 'eingefuegt') continue;
          const s = seiten[n.seite];
          const zeile = s.lines.find((l) => l.runs.some((x) => x.text.startsWith('die Richtigkeit')));
          const label = zeile && zeile.runs.find((x) => x.text.startsWith('die Richtigkeit'));
          const linie = s.grafik.find((g) => g.art === 'flaeche' && g.y2 - g.y1 < 1 && g.x2 - g.x1 > 100);
          const bild = linie && s.grafik.find((g) => g.art === 'bild' && g.y1 >= linie.y2 - 0.5 && g.y1 < linie.y2 + 40 && g.x1 >= linie.x1 - 1);
          if (!label || !linie || !bild) { probleme.push('Unterschrift, Linie oder Beschriftung nicht gefunden'); continue; }
          if (bild.y1 < linie.y2 || bild.y1 - linie.y2 > 3) probleme.push(`Unterschrift nicht direkt über der Linie (${(bild.y1 - linie.y2).toFixed(2)} pt)`);
          if (bild.x1 < linie.x1 - 0.1 || bild.x2 > linie.x2 + 0.1) probleme.push('Unterschrift breiter als die Linie');
          if (bild.y2 - bild.y1 > 28.01 || bild.y2 - bild.y1 < 14) probleme.push(`Höhe ${(bild.y2 - bild.y1).toFixed(1)} pt`);
          // die eingefuegten Zeilen laufen nicht durch den Platz der Unterschrift
          const quer = s.grafik.filter((g) => g.art === 'linie' && Math.abs(g.y1 - g.y2) < 0.1 && Math.max(g.x1, g.x2) > linie.x1 && g.y1 > linie.y2 && g.y1 < bild.y2 + 2);
          if (quer.length) probleme.push('Tabellenlinie im Bereich der Unterschrift');
        }
        const r2 = verarbeite(r.ausgabe, standort, { unterschriften });
        if (r2.ausgabe) probleme.push('zweiter Durchlauf: wieder eine Ausgabe');
        if (r2.nachweise.some((n) => n.unterschrift && n.unterschrift.status === 'eingefuegt')) probleme.push('zweiter Durchlauf: Unterschrift doppelt');
      }
      if (probleme.length) { fehler++; console.log(`FEHLER Unterschrift ${standort.padEnd(9)} ${datei}: ${probleme.join('; ')}`); } else ok++;
    }
  }
  // ohne hinterlegte Unterschriften keine Meldungen dazu
  {
    const r = verarbeite(new Uint8Array(readFileSync(join(DIR, '23_bericht_rechnung.pdf'))), 'segeberg');
    if (r.nachweise.some((n) => n.unterschrift)) { fehler++; console.log('FEHLER: Unterschrift-Meldung ohne hinterlegte Unterschriften'); } else ok++;
  }
  // Namen vergleichen: Reihenfolge, Umlaute, Sonderbuchstaben, Fuellwoerter; nur eindeutige Treffer
  const u = (name) => ({ name });
  const faelle = [
    ['Anisimova, Viktoriya', [u('Viktoriya Anisimova')], 'Viktoriya Anisimova'],
    ['Anisimova, Viktoriya', [u('Anisimova_Viktoriya_Unterschrift.png')], 'Anisimova_Viktoriya_Unterschrift.png'],
    ['Müller, Jürgen', [u('Juergen Mueller')], 'Juergen Mueller'],
    ['Nowak, Łucja', [u('Lucja Nowak')], 'Lucja Nowak'],
    ['Müller, Anna', [u('Müller')], null],
    ['Müller, Anna', [u('Anna Meier')], null],
    ['Müller, Anna Maria', [u('Anna Müller')], 'Anna Müller'],
    ['Müller, Anna Maria', [u('Anna Müller'), u('Maria Müller')], null],
    ['Müller, Anna', [u('Anna Müller'), u('Anna Maria Müller')], 'Anna Müller'],
    // weitere Wörter im Dateinamen (Wunsch 16.12.): Name wird trotzdem gefunden
    ['Anisimova, Viktoriya', [u('Viktoriya_Anisimova_Unterschrift.png')], 'Viktoriya_Anisimova_Unterschrift.png'],
    ['Anisimova, Viktoriya', [u('Unterschrift von Viktoriya Anisimova (Scan 2).jpg')], 'Unterschrift von Viktoriya Anisimova (Scan 2).jpg'],
    ['Anisimova, Viktoriya', [u('AnisimovaViktoriyaUnterschrift.png')], 'AnisimovaViktoriyaUnterschrift.png'],
    ['Anisimova, Viktoriya', [u('Anisimova Viktoriya neu blau')], 'Anisimova Viktoriya neu blau'],
    ['Anisimova, Viktoriya', [u('Anisimova_Unterschrift.png')], null],
    ['Anisimova, Viktoriya', [u('Anisimova Viktoriya alt'), u('Anisimova Viktoriya')], 'Anisimova Viktoriya'],
    ['Neu, Peter', [u('Peter Neu.png')], 'Peter Neu.png'],
    ['Anisimova, Viktoriya', [u('Viktoriya Anisimova blau'), u('Viktoriya Anisimova rot')], null],
  ];
  const namen = [
    ['Unterschrift_Anisimova_Viktoriya (2).png', 'Anisimova Viktoriya'],
    ['AnisimovaViktoriyaUnterschrift.png', 'Anisimova Viktoriya'],
    ['Viktoriya_Anisimova_Unterschrift_final.PNG', 'Viktoriya Anisimova'],
    ['Anisimova, Viktoriya.jpg', 'Anisimova, Viktoriya'],
  ];
  for (const [datei, soll] of namen) {
    if (anzeigeName(datei) !== soll) { fehler++; console.log(`FEHLER Anzeigename ${datei}: ${anzeigeName(datei)}`); } else ok++;
  }
  const zweideutig = unterschriftSuchen('Anisimova, Viktoriya', [u('Viktoriya Anisimova blau'), u('Viktoriya Anisimova rot')]);
  if (zweideutig.mehrdeutig.length !== 2) { fehler++; console.log('FEHLER: zwei gleich gute Unterschriften nicht als mehrdeutig erkannt'); } else ok++;
  for (const [fk, liste, soll] of faelle) {
    const t = unterschriftZu(fk, liste);
    if ((t ? t.name : null) !== soll) { fehler++; console.log(`FEHLER Zuordnung ${fk}: ${t ? t.name : 'keine'} statt ${soll || 'keine'}`); } else ok++;
  }
  if (namensSchluessel('Dr. Anna-Lena Müller') !== namensSchluessel('Müller, Anna Lena')) { fehler++; console.log('FEHLER: Namensschlüssel mit Bindestrich/Titel'); } else ok++;
  // Speichern und Laden
  const text = unterschriftenAlsText(unterschriften);
  const zurueck = unterschriftenAusText(text);
  const gleich = zurueck.length === 2 && zurueck.every((x, i) => x.name === unterschriften[i].name && x.breite === unterschriften[i].breite
    && x.alpha.length === unterschriften[i].alpha.length && x.alpha.every((a, k) => a === unterschriften[i].alpha[k]));
  if (!gleich || unterschriftenAusText('kaputt').length || unterschriftenAusText('').length) { fehler++; console.log('FEHLER: Unterschriften speichern/laden'); } else ok++;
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
const fuerListe = { segeberg: [], pinneberg: [] };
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
      fuerListe[standort].push({ zn, r });
    }
    if (probleme.length) {
      fehler++;
      console.log(`FEHLER ${standort.padEnd(9)} ${datei}: ${probleme.join('; ')}`);
    } else ok++;
  }
}
// Liste aller Mitarbeiter (eine PDF): je Mitarbeiter eine Zeile mit dem Buchungswert, keine Einzelaufstellung
for (const [standort, alle] of Object.entries(fuerListe)) {
  const probleme = [];
  const zeilen = alle.map(({ zn, r }) => ({
    mitarbeiter: zn.mitarbeiter, monat: `${zn.bis.year}-${String(zn.bis.month).padStart(2, '0')}`,
    monatText: `${MONATE[zn.bis.month - 1]} ${zn.bis.year}`, stichtag: String(zn.bis), indirekt: r.indirekt,
    zeitraeume: [{ von: zn.von, bis: zn.bis }],
  }));
  const pdf = erstelleListe({ zeilen, zeitnachweise: alle.length, standortId: standort, erstellt: new Date(2026, 11, 7, 10, 0), programm: 'Indirekte Zeit Test' });
  const text = seitenDaten(new PDFFile(pdf)).flatMap((x) => x.lines.map((l) => l.runs.map((t) => t.text).join(' ')));
  const summe = alle.reduce((s, { r }) => s + r.indirekt, 0);
  for (const { zn, r } of alle) {
    const zeile = text.find((z) => z.startsWith(zn.mitarbeiter));
    if (!zeile || !zeile.endsWith(r.indirektText) || !zeile.includes(String(zn.bis))) probleme.push(`Zeile fehlt: ${zn.mitarbeiter} ${r.indirektText}`);
  }
  if (!text.includes(`Summe ${(summe / 100).toFixed(2).replace('.', ',')}`)) probleme.push('Summe fehlt');
  if (text.some((z) => z.startsWith('Einträge im Zeitraum') || z.startsWith('Berechnung je Klient'))) probleme.push('Einzelaufstellung in der Liste');
  if (!istBericht(pdf)) probleme.push('nicht als Auswertung erkennbar');
  const v = verarbeite(pdf, standort);
  if (v.ausgabe || v.nachweise.length) probleme.push('Liste wird als Leistungsnachweis gelesen');
  if (probleme.length) { fehler++; console.log(`FEHLER Liste ${standort}: ${probleme.join('; ')}`); } else ok++;
}
{
  const proben = [
    [listeDateiname(['2026-09', '2026-09']), 'Indirekte_Zeit_Liste_2026-09.pdf'],
    [listeDateiname(['2026-10', '2026-09', '2026-11']), 'Indirekte_Zeit_Liste_2026-09_bis_2026-11.pdf'],
    [sammlungDateiname(['2026-09']), 'Indirekte_Zeit_Auswertungen_2026-09.zip'],
    [zeitraumKurz(new Tag(2026, 9, 1), new Tag(2026, 9, 30)), '01.–30.09.2026'],
    [zeitraumKurz(new Tag(2026, 9, 15), new Tag(2026, 10, 14)), '15.09.–14.10.2026'],
    [zeitraumKurz(new Tag(2026, 12, 15), new Tag(2027, 1, 14)), '15.12.2026–14.01.2027'],
  ];
  for (const [ist, soll] of proben) {
    if (ist !== soll) { fehler++; console.log(`FEHLER Name/Zeitraum: ${ist} statt ${soll}`); } else ok++;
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
