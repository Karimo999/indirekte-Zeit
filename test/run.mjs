// Prueft die Rechen- und PDF-Logik an allen Testfaellen (beide Standorte).
// Aufruf: npm test
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verarbeite, seitenDaten } from '../src/engine/nachweis.js';
import { PDFFile } from '../src/engine/file.js';
import { PDict, PName, PRef, PStream } from '../src/engine/core.js';
import { TextExtractor, layoutLines, ohneText } from '../src/engine/text.js';
import { leseZeitnachweis, berechneZeitnachweis } from '../src/engine/zeitnachweis.js';
import { erstelleBericht, erstelleListe, berichtDateiname, listeDateiname, sammlungDateiname, zeitraumKurz } from '../src/engine/bericht.js';
import { Tag } from '../src/engine/nachweis.js';
import { istBericht } from '../src/engine/pdfneu.js';
import { entpacken, mitarbeiterGruppen, ohneAuswahl } from '../src/app/ui.js';
import { namensSchluessel, unterschriftZu, unterschriftSuchen, anzeigeName } from '../src/engine/namen.js';
import { abwesenheitslisten, krankeSchultage, sgbAus, normaleStunden, bewerteKrankheit, gemerkteStunden, stundenMerken } from '../src/engine/abwesenheit.js';
import { unterschriftenAlsText, unterschriftenAusText, gemerktesAusText } from '../src/engine/unterschrift.js';
import { namenTrennen, gemerkteFachkraft, fachkraftMerken } from '../src/engine/fachkraft.js';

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
      if (x.fachkraefte && JSON.stringify(n.fachkraefte) !== JSON.stringify(x.fachkraefte)) probleme.push(`Fachkräfte ${JSON.stringify(n.fachkraefte)} statt ${JSON.stringify(x.fachkraefte)}`);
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

function gleich(was, ist, soll) {
  if (JSON.stringify(ist) === JSON.stringify(soll)) ok++;
  else { fehler++; console.log(`FEHLER ${was}: ${JSON.stringify(ist)} statt ${JSON.stringify(soll)}`); }
}

// Mehrere Fachkräfte im Feld „Betreuende Fachkraft“ (z. B. auch ehemalige)
{
  const [ANNA, JONAS, MAX] = ['Muster, Anna', 'Beispiel, Jonas', 'Schulbegleiter, Max'];
  // Namen trennen: [Zeilen im Feld, Namen]
  const felder = [
    [[], []],
    [[MAX], [MAX]],
    [[ANNA, JONAS, MAX], [ANNA, JONAS, MAX]],
    [['Muster, Anna, Beispiel, Jonas,', 'Schulbegleiter, Max'], [ANNA, JONAS, MAX]],
    [['Muster, Anna, Beispiel,', 'Jonas, Schulbegleiter, Max'], [ANNA, JONAS, MAX]],
    [['Muster, Anna; Beispiel, Jonas;', 'Schulbegleiter, Max'], [ANNA, JONAS, MAX]],
    [['Muster, Anna / Beispiel, Jonas /', 'Schulbegleiter, Max'], [ANNA, JONAS, MAX]],
    [['Muster, Anna und Schulbegleiter, Max'], [ANNA, MAX]],
    [['Anna Muster, Jonas Beispiel,', 'Max Schulbegleiter'], ['Anna Muster', 'Jonas Beispiel', 'Max Schulbegleiter']],
    // zwei Personen mit doppelten Namen bleiben zwei
    [['da Silva, Maria Luisa, von Heide,', 'Anna Lena'], ['da Silva, Maria Luisa', 'von Heide, Anna Lena']],
    [['da Silva, Maria Luisa'], ['da Silva, Maria Luisa']],
    // ein langer Name über zwei Zeilen bleibt eine Person
    [['Müller-Lüdenscheidt-Hohenstein,', 'Anna-Maria'], ['Müller-Lüdenscheidt-Hohenstein, Anna-Maria']],
    [['Müller-Lüdenscheidt, Anna-Maria', 'Sophie'], ['Müller-Lüdenscheidt, Anna-Maria Sophie']],
    [['Müller-Lüdenscheidt-Hohenstein,', 'Anna-Maria', JONAS], ['Müller-Lüdenscheidt-Hohenstein, Anna-Maria', JONAS]],
    // dieselbe Person zweimal (alte und neue Zuständigkeit in Kilanka)
    [['Schulbegleiter, Max, Schulbegleiter, Max'], [MAX]],
  ];
  for (const [zeilen, soll] of felder) {
    const ist = namenTrennen(zeilen);
    if (JSON.stringify(ist) !== JSON.stringify(soll)) { fehler++; console.log(`FEHLER Namen trennen ${JSON.stringify(zeilen)}: ${JSON.stringify(ist)}`); } else ok++;
  }

  // Auswahl merken: je Kind, gilt ab diesem Monat weiter, solange niemand Neues im Nachweis steht
  const klara = (monat, namen = [ANNA, JONAS, MAX]) => ({ kind: 'Kind, Klara', monat, namen });
  const nurOktober = fachkraftMerken([], klara('2026-10'), MAX);
  gleich('gemerkt im selben Monat', gemerkteFachkraft(nurOktober, klara('2026-10')), { name: MAX, aus: null });
  gleich('gilt im Folgemonat weiter', gemerkteFachkraft(nurOktober, klara('2026-11')), { name: MAX, aus: '2026-10' });
  gleich('gilt über den Jahreswechsel', gemerkteFachkraft(nurOktober, klara('2027-01')), { name: MAX, aus: '2026-10' });
  gleich('gilt nicht rückwärts', gemerkteFachkraft(nurOktober, klara('2026-09')), null);
  gleich('gilt nicht für ein anderes Kind', gemerkteFachkraft(nurOktober, { ...klara('2026-10'), kind: 'Kind, Emil' }), null);
  gleich('neue Person im Folgemonat: neu fragen', gemerkteFachkraft(nurOktober, klara('2026-11', [ANNA, JONAS, MAX, 'Neu, Nora'])), null);
  gleich('jemand weniger im Folgemonat', gemerkteFachkraft(nurOktober, klara('2026-11', [ANNA, MAX])), { name: MAX, aus: '2026-10' });
  gleich('gewählte Person steht nicht mehr drin', gemerkteFachkraft(nurOktober, klara('2026-11', [ANNA, JONAS])), null);
  gleich('selber Monat erneut exportiert, neue Person dazu', gemerkteFachkraft(nurOktober, klara('2026-10', [ANNA, JONAS, MAX, 'Neu, Nora'])), { name: MAX, aus: null });
  const abNovember = fachkraftMerken(nurOktober, klara('2026-11'), ANNA);
  gleich('Wechsel im November ändert Oktober nicht', gemerkteFachkraft(abNovember, klara('2026-10')), { name: MAX, aus: null });
  gleich('nach dem Wechsel gilt die neue Auswahl weiter', gemerkteFachkraft(abNovember, klara('2026-12')), { name: ANNA, aus: '2026-11' });
  const korrigiert = fachkraftMerken(abNovember, klara('2026-11'), JONAS);
  gleich('Auswahl im selben Monat geändert', gemerkteFachkraft(korrigiert, klara('2026-11')), { name: JONAS, aus: null });
  gleich('kein doppelter Eintrag je Kind und Monat', korrigiert.length, 2);
  gleich('Name des Kindes steht nicht in der Merkliste', /klara/i.test(JSON.stringify(korrigiert)), false);

  // im Nachweis: ohne Auswahl keine Unterschrift, sonst genau die der ausgewählten Person
  const alleDrei = [testUnterschrift('Anna Muster'), testUnterschrift('Jonas Beispiel'), testUnterschrift('Max Schulbegleiter')];
  const nurAnna = [alleDrei[0]];
  for (const datei of ['26_mehrere_zeilen.pdf', '27_mehrere_komma.pdf']) {
    const data = new Uint8Array(readFileSync(join(DIR, datei)));
    const lies = (unterschriften, merkliste) => {
      const n = verarbeite(data, 'segeberg', { unterschriften, merkliste }).nachweise[0];
      return [n.fachkraft, n.unterschrift.status, n.unterschrift.name || null];
    };
    gleich(`${datei}: alle drei hinterlegt, nichts ausgewählt`, lies(alleDrei, []), [null, 'auswahl', null]);
    gleich(`${datei}: nur eine andere Person hinterlegt`, lies(nurAnna, []), [null, 'auswahl', null]);
    gleich(`${datei}: Max ausgewählt`, lies(alleDrei, nurOktober), [MAX, 'eingefuegt', 'Max Schulbegleiter']);
    gleich(`${datei}: Max ausgewählt, aber nur Anna hinterlegt`, lies(nurAnna, nurOktober), [MAX, 'fehlt', null]);
  }
  {
    const data = new Uint8Array(readFileSync(join(DIR, '27_mehrere_komma.pdf')));
    gleich('Nachweis nennt den Monat der übernommenen Auswahl', verarbeite(data, 'segeberg', { merkliste: nurOktober }).nachweise[0].fachkraftAus, '2026-10');
  }

  // Stundenkonto: Stunden nur für die ausgewählte Person, ohne Auswahl für niemanden
  {
    const datei = (name, merkliste) => ({ name, ergebnis: verarbeite(new Uint8Array(readFileSync(join(DIR, name))), 'segeberg', { merkliste }) });
    const konto = (dateien) => mitarbeiterGruppen(dateien, 'segeberg').map((g) => [g.fachkraft, g.monatText, g.indirekt]);
    const beide = (merkliste) => [datei('26_mehrere_zeilen.pdf', merkliste), datei('27_mehrere_komma.pdf', merkliste)];
    gleich('Stundenkonto ohne Auswahl', konto(beide([])), []);
    gleich('Stundenkonto mit Auswahl', konto(beide(abNovember)), [[ANNA, 'November 2026', 200], [MAX, 'Oktober 2026', 160]]);
    // offene Nachweise nennen, derselbe Nachweis in zwei Dateien zählt einmal
    const doppelt = [...beide([]), datei('26_mehrere_zeilen.pdf', []), datei('07_alt_nur_summe.pdf', [])];
    gleich('noch auszuwählen', ohneAuswahl(doppelt).map(({ d, i }) => [d.name, i]), [['26_mehrere_zeilen.pdf', 0], ['27_mehrere_komma.pdf', 0]]);
    gleich('nichts mehr auszuwählen', ohneAuswahl(beide(abNovember)), []);
  }

  // Speichern: Unterschriften und Auswahl zusammen; ältere Dateien haben noch keine Auswahl
  {
    const stunden = stundenMerken([], 'Kind, Klara', new Tag(2026, 11, 5), 450);
    const text = unterschriftenAlsText(alleDrei, { fachkraefte: korrigiert, krankStunden: stunden });
    gleich('Unterschriften mit Auswahl gespeichert', unterschriftenAusText(text).map((u) => u.name), ['Anna Muster', 'Jonas Beispiel', 'Max Schulbegleiter']);
    gleich('Auswahl und Stunden nach dem Laden', gemerktesAusText(text), { fachkraefte: korrigiert, krankStunden: stunden });
    const nichts = { fachkraefte: [], krankStunden: [] };
    gleich('Datei ohne Auswahl (bis 1.8.1)', gemerktesAusText(JSON.stringify({ version: 1, unterschriften: [] })), nichts);
    gleich('kaputte Datei', gemerktesAusText('{kaputt'), nichts);
    gleich('kaputte Einträge ausgelassen', gemerktesAusText(JSON.stringify({
      fachkraefte: [null, { kind: 'a' }, { ...korrigiert[0], namen: 'x' }, korrigiert[0]], krankStunden: [null, { ...stunden[0], centi: '450' }, { ...stunden[0], centi: -5 }, stunden[0]],
    })), { fachkraefte: [korrigiert[0]], krankStunden: stunden });
  }
}

// Abwesenheitsliste: lesen, Krankheitstage je Monat bewerten, Stunden vom normalen gleichen Wochentag
{
  const seitenAus = (datei) => seitenDaten(new PDFFile(new Uint8Array(readFileSync(join(DIR, datei)))));
  const kurz = (l) => [l.name, String(l.von), String(l.bis), l.eintraege.map((e) => [String(e.von), String(e.bis), e.grund, e.kommentar].join('|'))];
  gleich('Abwesenheitsliste gelesen', abwesenheitslisten(seitenAus('abwesenheit_karl_viii.pdf')).map(kurz), [['Kind, Karl', '01.11.2026', '30.11.2026', [
    '05.11.2026|05.11.2026|Krank SGB VIII|', '12.11.2026|16.11.2026|Krank|', '20.11.2026|20.11.2026|Urlaub|',
    '25.11.2026|25.11.2026|Krank|Mutter hat morgens in der Schule angerufen, die Schulbegleitung war schon auf dem Weg und wurde nach Hause geschickt',
  ]]]);
  gleich('mehrere Kinder in einer Datei', abwesenheitslisten(seitenAus('abwesenheit_zwei_kinder.pdf')).map(kurz), [
    ['Kind, Klara', '01.10.2026', '31.10.2026', []], ['Kind, Emil', '01.09.2026', '30.09.2026', ['03.09.2026|04.09.2026|Krank|']],
  ]);
  gleich('Leistungsnachweis ist keine Abwesenheitsliste', abwesenheitslisten(seitenAus('28_krank.pdf')), []);

  gleich('SGB aus Texten', ['Krank SGB VIII', 'Krank SGB IX', 'krank sgb 8', 'Krank (SGB9)', 'Bildung gem. § 35a SGB VIII.', 'Krank', 'SGB XII'].map(sgbAus), ['VIII', 'IX', 'VIII', 'IX', 'VIII', null, null]);
  // nur Krank zählt, nur Montag bis Freitag; Zeiträume werden in Tage aufgeteilt, doppelte Einträge zählen einmal
  const [viii] = abwesenheitslisten(seitenAus('abwesenheit_karl_viii.pdf'));
  gleich('Krankheitstage aus der Liste', krankeSchultage([viii, viii]).map((k) => `${k.tag} ${k.sgb}`), [
    '05.11.2026 VIII', '12.11.2026 VIII', '13.11.2026 VIII', '16.11.2026 VIII', '25.11.2026 VIII',
  ]);
  const krank = (grund, von, bis = von) => ({ name: 'Kind, Karl', von: new Tag(2026, 11, 1), bis: new Tag(2026, 11, 30), eintraege: [{ von, bis, grund, kommentar: '' }] });
  gleich('andere Gründe zählen nicht', krankeSchultage(['Urlaub', 'Krankenhaus', 'Ferien', 'Klassenfahrt'].map((g) => krank(g, new Tag(2026, 11, 5)))), []);
  gleich('SGB unbekannt', krankeSchultage([krank('Krank', new Tag(2026, 11, 5))]).map((k) => k.sgb), [null]);

  // Grenze je Kalendermonat: SGB VIII zwei Tage, SGB IX ein Tag, unbekannt vorsichtig wie der kleinere Wert
  const PINNEBERG = { VIII: 2, IX: 1 };
  const tage = (sgb, ...liste) => liste.map(([m, t]) => ({ tag: new Tag(2026, m, t), sgb }));
  const zaehlt = (liste, grenzen, stunden = () => 500) => bewerteKrankheit(liste, grenzen, stunden).filter((k) => k.zaehlt).map((k) => k.tag.kurz);
  const november = [[11, 5], [11, 12], [11, 13], [11, 25]];
  gleich('SGB VIII: die ersten zwei im Monat', zaehlt(tage('VIII', ...november), PINNEBERG), ['05.11.', '12.11.']);
  gleich('SGB IX: nur der erste im Monat', zaehlt(tage('IX', ...november), PINNEBERG), ['05.11.']);
  gleich('SGB unbekannt: nur der erste', zaehlt(tage(null, ...november), PINNEBERG), ['05.11.']);
  gleich('neuer Monat, neue Grenze', zaehlt(tage('IX', [11, 27], [11, 30], [12, 1], [12, 2]), PINNEBERG), ['27.11.', '01.12.']);
  gleich('Segeberg: keiner', zaehlt(tage('VIII', ...november), { VIII: 0, IX: 0 }), []);
  gleich('Tag ohne Schulbegleitung (0 Std.) verbraucht die Grenze nicht', zaehlt(tage('IX', ...november), PINNEBERG, (t) => (t.day === 5 ? 0 : 500)), ['12.11.']);
  gleich('unbekannte Stunden verbrauchen die Grenze', zaehlt(tage('IX', ...november), PINNEBERG, () => null), ['05.11.']);

  // Stunden eines Krankheitstages: wie am gleichen Wochentag, an dem nur „Schulbegleitung“ steht
  const e = (t, stunden, inhalt = 'Schulbegleitung', bemerkung = '') => ({ tag: new Tag(2026, 11, t), stunden, minuten: null, inhalt, bemerkung });
  const wie = (t, eintraege) => { const s = normaleStunden(new Tag(2026, 11, t), eintraege); return s && [s.centi, s.wie.kurz]; };
  gleich('Abweichende Zeit zählt nicht als normal', wie(5, [e(12, 200, 'Schulbegleitung - Abweichende Zeit'), e(26, 350)]), [350, '26.11.']);
  gleich('andere Tätigkeit zählt nicht als normal', wie(5, [e(12, 800, 'Klassenfahrt'), e(26, 350)]), [350, '26.11.']);
  gleich('Tag ohne Bemerkung geht vor', wie(13, [e(6, 150, 'Schulbegleitung', 'SB Termin ab 9:30 Uhr'), e(27, 200)]), [200, '27.11.']);
  gleich('sonst auch mit Bemerkung', wie(13, [e(6, 150, 'Schulbegleitung', 'SB Termin ab 9:30 Uhr')]), [150, '06.11.']);
  gleich('häufigster Wert gewinnt', wie(5, [e(12, 300), e(19, 350), e(26, 350)]), [350, '19.11.']);
  gleich('bei Gleichstand der nächste Tag', wie(10, [e(3, 250), e(24, 300)]), [250, '03.11.']);
  gleich('mehrere Einträge am Tag werden addiert', wie(5, [e(12, 300), e(12, 100)]), [400, '12.11.']);
  gleich('nur derselbe Wochentag', wie(5, [e(2, 300), e(3, 250)]), null);

  // von Hand eingetragene Stunden je Kind und Tag; leer = wieder automatisch
  const t5 = new Tag(2026, 11, 5);
  const einmal = stundenMerken([], 'Kind, Karl', t5, 450);
  gleich('Stunden gemerkt', [gemerkteStunden(einmal, 'Kind, Karl', t5), gemerkteStunden(einmal, 'Kind, Karl', new Tag(2026, 11, 6)), gemerkteStunden(einmal, 'Kind, Klara', t5)], [450, undefined, undefined].map((x) => x ?? null));
  gleich('Stunden geändert', [stundenMerken(einmal, 'Kind, Karl', t5, 0).length, gemerkteStunden(stundenMerken(einmal, 'Kind, Karl', t5, 0), 'Kind, Karl', t5)], [1, 0]);
  gleich('Stunden wieder leer', stundenMerken(einmal, 'Kind, Karl', t5, null), []);
  gleich('auch hier kein Name des Kindes', /karl/i.test(JSON.stringify(einmal)), false);
}

// Krankheitstage im Leistungsnachweis: Die Summe wird angepasst, „Kind krank“ steht nicht in der PDF
{
  const daten = (datei) => new Uint8Array(readFileSync(join(DIR, datei)));
  const listen = (datei) => abwesenheitslisten(seitenDaten(new PDFFile(daten(datei))));
  const karl = daten('28_krank.pdf');
  const rechne = (standort, datei, opt = {}, pdf = karl) => verarbeite(pdf, standort, { abwesenheiten: datei ? listen(datei) : [], ...opt });
  const werte = (r) => { const n = r.nachweise[0]; return [n.direktText, n.krankText, n.indirektText, n.gesamtText, n.status]; };
  const text = (pdf) => seitenDaten(new PDFFile(pdf)).flatMap((s) => s.lines.map((l) => l.runs.map((x) => x.text).join(' ')));

  gleich('ohne Abwesenheitsliste', [werte(rechne('pinneberg')), rechne('pinneberg').nachweise[0].liste], [['39,50', null, '7,90', '47,40', 'bereit'], 'fehlt']);
  const viii = rechne('pinneberg', 'abwesenheit_karl_viii.pdf');
  gleich('Pinneberg SGB VIII: zwei Tage, 20 % auch darauf', [...werte(viii), viii.nachweise[0].summeVorher], ['46,50', '7,00', '9,30', '55,80', 'bereit', '39,50']);
  gleich('Pinneberg SGB IX: ein Tag', werte(rechne('pinneberg', 'abwesenheit_karl_ix.pdf')), ['43,00', '3,50', '8,60', '51,60', 'bereit']);
  gleich('Segeberg: Krankheitstage zählen nicht', werte(rechne('segeberg', 'abwesenheit_karl_viii.pdf')), ['39,50', null, '3,00', '42,50', 'bereit']);
  gleich('Krankheitstage im Einzelnen', viii.nachweise[0].krankheit.tage.map((k) => [k.tag.mitWochentag, k.zaehlt, k.zaehlt ? k.centi : null, k.zaehlt && k.wie ? k.wie.mitWochentag : null]), [
    ['Do 05.11.', true, 350, 'Do 26.11.'], ['Do 12.11.', true, 350, 'Do 26.11.'], ['Fr 13.11.', false, null, null], ['Mo 16.11.', false, null, null], ['Mi 25.11.', false, null, null],
  ]);
  gleich('SGB und Liste', [viii.nachweise[0].krankheit.sgb, viii.nachweise[0].liste], ['VIII', 'da']);

  // in der PDF: neue Zahl an derselben Stelle, in derselben Schrift; alles andere wie im Original
  const texte = (pdf) => seitenDaten(new PDFFile(pdf)).flatMap((x) => x.lines.flatMap((l) => l.runs));
  const zeilen = text(viii.ausgabe);
  const ab = zeilen.findIndex((z) => z.startsWith('Summe'));
  gleich('Zeilen in der PDF', zeilen.slice(ab, ab + 3), ['Summe 46,50', 'Indirekte Stunden gesamt 9,30', 'Gesamtstunden 55,80']);
  gleich('keine Spur von „Kind krank“ und der alten Summe', zeilen.filter((z) => /krank|39,50/i.test(z)), []);
  const ohneListe = texte(rechne('pinneberg').ausgabe);
  const mitListe = texte(viii.ausgabe);
  const kurz = (r) => [r.text, r.fontBaseName.replace(/^.*\+/, ''), r.size, Math.round(r.minX * 10), Math.round(r.y * 10)].join('|');
  gleich('sonst steht alles am selben Platz', mitListe.map(kurz).filter((k) => !ohneListe.map(kurz).includes(k)).map((k) => k.split('|').slice(0, 2)), [['46,50', 'Lato-Semibold'], ['9,30', 'Lato-Semibold'], ['55,80', 'Lato-Semibold']]);
  const summe = (runs, t) => { const r = runs.find((x) => x.text === t); return [Math.round(r.minX * 10), Math.round(r.y * 10)]; };
  gleich('neue Summe an der Stelle der alten', summe(mitListe, '46,50'), summe(ohneListe, '39,50'));
  gleich('ohne abrechenbaren Tag bleibt die Summe', text(rechne('segeberg', 'abwesenheit_karl_viii.pdf').ausgabe).filter((z) => z.startsWith('Summe')), ['Summe 39,50']);

  // ergänzte Datei noch einmal geladen, ohne und mit Liste: fertig, im Stundenkonto nur einmal
  const nochmal = verarbeite(viii.ausgabe, 'pinneberg');
  gleich('ergänzte Datei ohne Liste', [werte(nochmal), nochmal.ausgabe], [['46,50', null, '9,30', '55,80', 'bereitsErgaenzt'], null]);
  const nochmalMit = rechne('pinneberg', 'abwesenheit_karl_viii.pdf', {}, viii.ausgabe);
  gleich('ergänzte Datei mit Liste: Tage nicht noch einmal dazu', [werte(nochmalMit), nochmalMit.nachweise[0].hinweise, nochmalMit.ausgabe], [['46,50', '7,00', '9,30', '55,80', 'bereitsErgaenzt'], [], null]);
  const konto = mitarbeiterGruppen([{ name: 'a', ergebnis: viii }, { name: 'b', ergebnis: nochmal }], 'pinneberg');
  gleich('Original und ergänzte Datei im Stundenkonto einmal', konto.map((g) => [g.indirekt, g.nachweise.length, g.doppelt.length]), [[930, 1, 1]]);
  const konto2 = mitarbeiterGruppen([{ name: 'a', ergebnis: rechne('pinneberg') }, { name: 'b', ergebnis: viii }], 'pinneberg');
  gleich('auch wenn die Summe nur in einer Datei angepasst ist', konto2.map((g) => [g.nachweise.length, g.doppelt.length]), [[1, 1]]);

  // Vorlage mit fertigen Feldern (Direkte, Indirekte, Gesamtstunden): Krankheitstag am Mo 07.09.
  const sept = verarbeite(daten('01_muster_sept.pdf'), 'pinneberg', { abwesenheiten: [{ name: 'Begleitkind, Maxime', von: new Tag(2026, 9, 1), bis: new Tag(2026, 9, 30), eintraege: [{ von: new Tag(2026, 9, 7), bis: new Tag(2026, 9, 7), grund: 'Krank SGB IX', kommentar: '' }] }] });
  gleich('Vorlage mit Feldern', werte(sept), ['123,08', '5,25', '13,02', '136,10', 'bereit']);
  gleich('Vorlage mit Feldern: Zeilen', text(sept.ausgabe).filter((z) => /^(Direkte|Indirekte|Gesamt)/.test(z)), ['Direkte Stunden gesamt 123,08', 'Indirekte Stunden gesamt 13,02', 'Gesamtstunden 136,10']);

  // Text aus dem Seiteninhalt nehmen: Für jeden Text der Seite bleibt alles Übrige stehen
  const kaputt = [];
  let entfernbar = 0;
  // die echte Kilanka-PDF liegt nur lokal, nicht im Repository
  for (const f of readdirSync(DIR).filter((x) => /^(01_muster_sept|28_krank|kilanka_aktuell_ohne_felder)\.pdf$/.test(x))) {
    const file = new PDFFile(daten(f));
    file.pageRefs().forEach((ref, i) => {
      const page = file.dictionary(ref);
      const alle = seitenDaten(file)[i].lines.flatMap((l) => l.runs);
      for (const weg of alle) {
        const neu = ohneText(file.contentData(page), [weg]);
        if (!neu) continue;
        entfernbar++;
        const nachher = layoutLines(new TextExtractor(file).glyphenAus(neu, file.pageResources(page)), i).flatMap((l) => l.runs).map(kurz);
        if (JSON.stringify(nachher) !== JSON.stringify(alle.filter((r) => r !== weg).map(kurz))) kaputt.push(`${f}: ${weg.text}`);
      }
    });
  }
  gleich('einzelnen Text entfernen, der Rest bleibt', [kaputt, entfernbar > 150], [[], true]);
  // steht noch anderer Text in derselben Anweisung, wird nichts entfernt
  const einer = seitenDaten(new PDFFile(karl))[1].lines.flatMap((l) => l.runs).find((r) => r.text === '39,50');
  const [[anweisung]] = [...einer.quellen];
  gleich('Anweisung mit weiterem Text', ohneText(new Uint8Array(anweisung.bis), [{ ...einer, quellen: new Map([[{ ...anweisung, zeichen: 9 }, 5]]) }]), null);

  // Teil des Seiteninhalts nicht lesbar: dann wird nichts ersetzt, sonst ginge er verloren
  const unlesbar = new PDict([['Contents', [new PStream(new PDict([['Filter', new PName('Unbekannt')]]), new Uint8Array(3))]]]);
  const fremd = new PDFFile(karl);
  let gemeldet = false;
  try { fremd.contentData(unlesbar, true); } catch (_) { gemeldet = true; }
  gleich('nicht lesbarer Seiteninhalt', [fremd.contentData(unlesbar).length, gemeldet], [0, true]);

  // schon ergänzte Datei ohne die Krankheitstage: nichts überschreiben, sagen, was zu tun ist
  const ohneTage = rechne('pinneberg', 'abwesenheit_karl_viii.pdf', {}, rechne('pinneberg').ausgabe);
  gleich('schon ergänzt, Liste kommt später', [ohneTage.nachweise[0].status, ohneTage.nachweise[0].fehlertext, ohneTage.ausgabe], ['fehler', 'Die Felder sind schon ausgefüllt (indirekt 7,90, gesamt 47,40) – nichts überschrieben. Zum Neuberechnen bitte die Datei aus Kilanka laden.', null]);

  // Bericht und Liste in einer Datei
  const eineDatei = verarbeite(daten('abwesenheit_im_bericht.pdf'), 'pinneberg');
  gleich('Liste in derselben Datei wie der Bericht', [werte(eineDatei), eineDatei.entfernt, eineDatei.entfernteListen], [['46,50', '7,00', '9,30', '55,80', 'bereit'], [1, 3], [3]]);
  gleich('gespeichert wird dann nur der Nachweis', new PDFFile(eineDatei.ausgabe).pageRefs().length, 1);

  // Krankheitstag, an dem Stunden im Nachweis stehen (10.11. mit 2,50 Std.)
  const segeberg = rechne('segeberg', 'abwesenheit_karl_konflikt.pdf');
  gleich('Segeberg: Tag mit Stunden zählt nicht und fällt auf', [werte(segeberg), segeberg.nachweise[0].krankheit.konflikt.map((k) => [k.tag.mitWochentag, k.centi])], [['39,50', null, '2,80', '42,30', 'bereit'], [['Di 10.11.', 250]]]);
  const pinneberg = rechne('pinneberg', 'abwesenheit_karl_konflikt.pdf');
  gleich('Pinneberg: erlaubter Tag steht schon im Nachweis', [werte(pinneberg), pinneberg.nachweise[0].krankheit.konflikt.length, pinneberg.nachweise[0].krankheit.sgb], [['39,50', null, '7,90', '47,40', 'bereit'], 0, 'VIII']);
  gleich('Liste eines anderen Kindes', [werte(rechne('pinneberg', 'abwesenheit_zwei_kinder.pdf')), rechne('pinneberg', 'abwesenheit_zwei_kinder.pdf').nachweise[0].liste], [['39,50', null, '7,90', '47,40', 'bereit'], 'fehlt']);
  gleich('Kreis aus der Rechnung', [viii.nachweise[0].kreis, verarbeite(daten('23_bericht_rechnung.pdf'), 'segeberg').nachweise[0].kreis], ['pinneberg', null]);

  // Kein normaler Mittwoch im Nachweis: nicht raten. Quelle: anderer Nachweis des Kindes oder von Hand
  const maxime = daten('07_alt_nur_summe.pdf');
  const mi = new Tag(2026, 10, 14);
  const liste = (...tage) => [{ name: 'Begleitkind, Maxime', von: new Tag(2026, 10, 1), bis: new Tag(2026, 10, 31), eintraege: tage.map((t) => ({ von: t, bis: t, grund: 'Krank SGB VIII', kommentar: '' })) }];
  const oktober = (opt, ...tage) => verarbeite(maxime, 'pinneberg', { abwesenheiten: liste(mi, ...tage), ...opt }).nachweise[0];
  const offen = oktober({});
  gleich('Stunden unbekannt: Tag bleibt offen', [offen.krankText, offen.gesamtText, offen.krankheit.offen.map((k) => k.tag.mitWochentag)], [null, '37,00', ['Mi 14.10.']]);
  const vonHand = oktober({ krankStunden: stundenMerken([], 'Begleitkind, Maxime', mi, 450) });
  gleich('Stunden von Hand', [vonHand.direktText, vonHand.krankText, vonHand.indirektText, vonHand.gesamtText, vonHand.krankheit.offen.length], ['35,33', '4,50', '7,07', '42,40', 0]);
  const vergleich = [{ name: 'Begleitkind, Maxime', eintraege: [{ tag: new Tag(2026, 11, 4), stunden: 500, minuten: 300, inhalt: 'Schulbegleitung', bemerkung: '' }] }, { name: 'Kind, Karl', eintraege: [{ tag: mi, stunden: 900, minuten: 540, inhalt: 'Schulbegleitung', bemerkung: '' }] }];
  const ausNovember = oktober({ vergleich });
  gleich('Stunden aus einem anderen Nachweis des Kindes', [ausNovember.krankText, ausNovember.krankheit.tage[0].wie.mitWochentag], ['5,00', 'Mi 04.11.']);
  const null0 = oktober({ krankStunden: stundenMerken([], 'Begleitkind, Maxime', mi, 0) }, new Tag(2026, 10, 15), new Tag(2026, 10, 16), new Tag(2026, 10, 19));
  gleich('0 Std. = keine Schulbegleitung an dem Tag, nächster rückt nach', null0.krankheit.tage.filter((k) => k.zaehlt).map((k) => k.tag.mitWochentag), ['Do 15.10.', 'Fr 16.10.']);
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
