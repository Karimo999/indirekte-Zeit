// Ende-zu-Ende-Test der echten Desktop-App unter Linux (WebKitGTK) per WebDriver (tauri-driver).
// Voraussetzung: Xvfb auf DISPLAY, tauri-driver und WebKitWebDriver installiert, App gebaut (cargo build).
// Aufruf: node test/e2e-linux.mjs <pfad-zur-app> <ausgabeordner>
import { spawn } from 'node:child_process';
import { mkdirSync, copyFileSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, unzipSync } from 'fflate';
import { verarbeite, seitenDaten } from '../src/engine/nachweis.js';
import { PDFFile } from '../src/engine/file.js';
import { istBericht } from '../src/engine/pdfneu.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = process.argv[2] || join(ROOT, 'src-tauri/target/debug/indirekte-zeit');
const OUT = process.argv[3] || join(ROOT, 'test/bilder-e2e');
const F = join(ROOT, 'test/faelle');
mkdirSync(OUT, { recursive: true });

// Testordner mit Leistungsnachweisen (Name mit Umlaut und Leerzeichen)
const ORDNER = '/tmp/indirekte-zeit-e2e/Nachweise Oktober Ü';
rmSync('/tmp/indirekte-zeit-e2e', { recursive: true, force: true });
mkdirSync(join(ORDNER, 'Unterordner'), { recursive: true });
copyFileSync(join(F, '07_alt_nur_summe.pdf'), join(ORDNER, 'Begleitkind_Oktober.pdf'));
copyFileSync(join(F, '18_einfuegen_sammel.pdf'), join(ORDNER, 'Sammel.pdf'));
copyFileSync(join(F, '21_kein_platz.pdf'), join(ORDNER, 'Unterordner', 'Langer.pdf'));
writeFileSync(join(ORDNER, 'Export.zip'), zipSync({
  'Export/Teilmonat.pdf': readFileSync(join(F, '13_teilmonat.pdf')),
  'Export/Muster.pdf': readFileSync(join(F, '01_muster_sept.pdf')),
}));
writeFileSync(join(ORDNER, 'Notiz.txt'), 'kein pdf');
// Bild im Ordner mit Nachweisen: wird beim Ablegen im Reiter Leistungsnachweise nicht als Unterschrift genommen
copyFileSync(join(F, 'unterschrift_schulbegleiter_max.png'), join(ORDNER, 'Schulbegleiter Max.png'));
// Zeitnachweis (Excel) eines Mitarbeiters in eigenem Ordner
const EXCEL = '/tmp/indirekte-zeit-e2e/Zeitnachweise/Zeitnachweis_Mia.xlsx';
mkdirSync(dirname(EXCEL), { recursive: true });
copyFileSync(join(F, 'zeitnachweis_muster_mia_2026-09.xlsx'), EXCEL);
// zweiter Mitarbeiter (fuer Liste und ZIP), in einem eigenen Ordner
const EXCEL2 = '/tmp/indirekte-zeit-e2e/Zeitnachweise2/Zeitnachweis_Max.xlsx';
mkdirSync(dirname(EXCEL2), { recursive: true });
copyFileSync(join(F, 'zeitnachweis_schulbegleiter_max_2026-09.xlsx'), EXCEL2);

// Unterschriften (Bilder) und ein Kilanka-„Bericht“ mit Rechnungsseiten
const UNTERSCHRIFTEN = '/tmp/indirekte-zeit-e2e/Unterschriften';
mkdirSync(UNTERSCHRIFTEN, { recursive: true });
copyFileSync(join(F, 'unterschrift_schulbegleiter_max.png'), join(UNTERSCHRIFTEN, 'Schulbegleiter Max.png'));
copyFileSync(join(F, 'unterschrift_foto.jpg'), join(UNTERSCHRIFTEN, 'Unterschrift_Ole_Fachkraft_Scan.jpg'));
const BERICHT = '/tmp/indirekte-zeit-e2e/Bericht/Bericht_Sammel.pdf';
mkdirSync(dirname(BERICHT), { recursive: true });
copyFileSync(join(F, '24_bericht_sammel.pdf'), BERICHT);
// Bericht, in dem mehrere Fachkräfte stehen
const MEHRERE = '/tmp/indirekte-zeit-e2e/Mehrere/Klara_Oktober.pdf';
mkdirSync(dirname(MEHRERE), { recursive: true });
copyFileSync(join(F, '26_mehrere_zeilen.pdf'), MEHRERE);
// Kind an mehreren Tagen krank: Bericht und Abwesenheitsliste
const KRANK = ['28_krank.pdf', 'abwesenheit_karl_viii.pdf'].map((f) => `/tmp/indirekte-zeit-e2e/Krank/${f}`);
mkdirSync(dirname(KRANK[0]), { recursive: true });
for (const f of KRANK) copyFileSync(join(F, f.split('/').pop()), f);
// gespeicherte Unterschriften der App (Datenordner unter Linux) vor dem Test entfernen
const DATENORDNER = join(process.env.XDG_DATA_HOME || join(process.env.HOME, '.local/share'), 'de.synofacio.indirektezeit');
rmSync(join(DATENORDNER, 'unterschriften.json'), { force: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WD = 'http://127.0.0.1:4444';
async function wd(method, pfad, body) {
  const r = await fetch(WD + pfad, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.value && j.value.error) throw new Error(`${pfad}: ${j.value.error} ${j.value.message}`);
  return j.value;
}

let fehler = 0;
const pruefe = (bed, text) => { if (!bed) { fehler++; console.log('FEHLER: ' + text); } else console.log('ok: ' + text); };

const treiber = spawn('tauri-driver', [], { stdio: ['ignore', 'pipe', 'pipe'] });
treiber.stderr.on('data', () => {});
await sleep(1500);
let session;
try {
  const s = await wd('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: APP } } } });
  session = s.sessionId;
  const S = `/session/${session}`;
  const js = (script, args = []) => wd('POST', `${S}/execute/sync`, { script, args });
  const jsAsync = (script, args = []) => wd('POST', `${S}/execute/async`, { script, args });
  const bild = async (name) => writeFileSync(join(OUT, name), Buffer.from(await wd('GET', `${S}/screenshot`), 'base64'));
  await wd('POST', `${S}/window/rect`, { width: 1280, height: 800 }).catch(() => {});
  await sleep(2500);

  pruefe((await js('return document.getElementById("version").textContent')) === 'Version 1.9.0', 'Version aus der App');
  await bild('1-start.png');
  // die App merkt sich den Standort – fuer den Test immer mit Segeberg beginnen
  await js('document.getElementById("st-segeberg").click()');

  // Ablegen wie per Drag & Drop: gleiches Ereignis, das Tauri beim Loslassen sendet
  const ergebnis = await jsAsync(`
    const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: arguments[0], position: { x: 100, y: 100 } })
      .then(() => fertig('ok'), (e) => fertig('fehler: ' + e));
  `, [[ORDNER]]);
  pruefe(ergebnis === 'ok', 'Ablege-Ereignis gesendet');
  await sleep(4000);
  const zeilen = await js('return [...document.querySelectorAll(".zeile")].map((z) => z.innerText.replace(/\\s*\\n+\\s*/g, " | "))');
  console.log(zeilen.join('\n'));
  pruefe(zeilen.length === 7, `7 Nachweise aus Ordner, Unterordner und ZIP (${zeilen.length})`);
  pruefe((await js('return document.getElementById("anz-unterschriften").textContent')) === '', 'Bild im Nachweis-Ordner nicht als Unterschrift übernommen');
  pruefe(zeilen.some((z) => z.includes('Begleitkind_Oktober.pdf') && z.includes('1,40') && z.includes('32,23')), 'Oktober 1,40 / 32,23');
  pruefe(zeilen.some((z) => z.startsWith('Langer, Paul') && z.includes('Nicht eingetragen')), 'Fehlerfall angezeigt');
  const status = await js('return document.getElementById("status").textContent');
  console.log('Status:', status);
  await sleep(1500);
  await bild('2-liste.png');

  // zweiten Nachweis waehlen, Vorschau abwarten
  await js('document.querySelectorAll(".zeile")[2].click()');
  await sleep(2500);
  const canvas = await js('const c = document.querySelector(".vorschau canvas"); return c ? c.width : 0');
  pruefe(canvas > 100, 'Vorschau (pdf.js) gezeichnet');
  await bild('3-vorschau.png');

  // Speichern: die nativen Dialoge werden fuer den Test ersetzt (Ordner bzw. Dateiname vorgegeben)
  const ZIEL = '/tmp/indirekte-zeit-e2e/Ablage Ü';
  mkdirSync(ZIEL, { recursive: true });
  writeFileSync(join(ZIEL, 'Sammel_ergaenzt.pdf'), '%PDF-alt');
  await js(`window.__TAURI__.dialog.open = async () => ${JSON.stringify(ZIEL)};
    window.__fragen = [];
    window.__TAURI__.dialog.ask = async (t) => { window.__fragen.push(t); return true; };`);
  await js('document.getElementById("btn-speichern").click()');
  await sleep(2500);
  const nachher = await js('return document.getElementById("status").textContent');
  console.log('Status nach Speichern:', nachher);
  const fragen = await js('return window.__fragen');
  pruefe(fragen.length === 1 && fragen[0].includes('Sammel_ergaenzt.pdf'), 'Rückfrage vor dem Ersetzen einer vorhandenen Datei');
  const erwartet = ['Begleitkind_Oktober_ergaenzt.pdf', 'Sammel_ergaenzt.pdf', 'Teilmonat_ergaenzt.pdf', 'Muster_ergaenzt.pdf'].map((n) => join(ZIEL, n));
  for (const p of erwartet) pruefe(existsSync(p), 'gespeichert im gewählten Ordner: ' + p.replace(ZIEL, '…'));
  pruefe(readFileSync(join(ZIEL, 'Sammel_ergaenzt.pdf')).length > 1000, 'vorhandene Datei ersetzt');
  pruefe(!existsSync(join(ORDNER, 'Begleitkind_Oktober_ergaenzt.pdf')), 'nichts ungefragt neben dem Original');
  pruefe(nachher === '4 Dateien gespeichert in Ablage Ü', 'Status nennt den Ordner');
  // gespeicherte Datei ist das Original plus Ergaenzung und wird als bereits ergaenzt erkannt
  const orig = readFileSync(join(F, '07_alt_nur_summe.pdf'));
  const neu = readFileSync(erwartet[0]);
  pruefe(neu.subarray(0, orig.length).equals(orig), 'Original-Bytes unverändert');
  const r2 = verarbeite(new Uint8Array(neu), 'segeberg');
  pruefe(r2.nachweise[0].status === 'bereitsErgaenzt' && r2.nachweise[0].gesamtText === '32,23', 'Ergebnis enthält 1,40 / 32,23');
  await bild('4-gespeichert.png');

  // Standort wechseln
  await js('document.getElementById("st-pinneberg").click()');
  await sleep(1500);
  const zp = await js('return [...document.querySelectorAll(".zeile")].map((z) => z.innerText.replace(/\\s*\\n+\\s*/g, " | "))');
  pruefe(zp.some((z) => z.includes('Begleitkind_Oktober.pdf') && z.includes('6,17') && z.includes('37,00')), 'Pinneberg 6,17 / 37,00');
  await bild('5-pinneberg.png');

  // Reiter Stundenkonto (Werte je Mitarbeiter)
  await js('document.getElementById("tab-stundenkonto").click()');
  await sleep(800);
  const ma = await js('return [...document.querySelectorAll(".zeile")].map((z) => z.innerText.replace(/\\s*\\n+\\s*/g, " | "))');
  console.log(ma.join('\n'));
  pruefe(ma.length >= 3 && ma.some((z) => z.startsWith('Schulbegleiter, Max | Oktober 2026')), 'Mitarbeiter-Ansicht mit Monatswerten');
  pruefe((await js('return document.querySelector(".buchung") ? document.querySelector(".buchung").innerText : ""')).includes('Buchungswert'), 'Buchungswerte angezeigt');
  await bild('6-mitarbeiter.png');

  // eine Datei: „Speichern unter“ – Original darf nicht ueberschrieben werden
  await js('document.getElementById("tab-nachweise").click(); document.getElementById("btn-leeren").click()');
  const einzeln = join(ORDNER, 'Begleitkind_Oktober.pdf');
  await jsAsync(`const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: [arguments[0]], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`, [einzeln]);
  await sleep(1500);
  await js(`window.__TAURI__.dialog.save = async () => ${JSON.stringify(einzeln)};`);
  await js('document.getElementById("btn-speichern").click()');
  await sleep(1200);
  const st1 = await js('return document.getElementById("status").textContent');
  pruefe(st1.includes('Original kann nicht überschrieben werden'), 'Original als Ziel abgelehnt: ' + st1);
  pruefe(readFileSync(einzeln).equals(readFileSync(join(F, '07_alt_nur_summe.pdf'))), 'Original unverändert');
  const neuerName = join(ZIEL, 'Oktober final');
  await js(`window.__TAURI__.dialog.save = async () => ${JSON.stringify(neuerName)};`);
  await js('document.getElementById("btn-speichern").click()');
  await sleep(1200);
  const st2 = await js('return document.getElementById("status").textContent');
  pruefe(existsSync(neuerName + '.pdf') && st2 === 'Gespeichert als Oktober final.pdf', 'Speichern unter mit eigenem Namen (Endung ergänzt): ' + st2);

  // Zeitnachweis: Auswertung als PDF speichern (Standort Segeberg: 12 Min. pro Eintrag mit Klient)
  await js('document.getElementById("btn-leeren").click(); document.getElementById("st-segeberg").click()');
  await jsAsync(`const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: [arguments[0]], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`, [EXCEL]);
  await sleep(1500);
  pruefe((await js('return document.getElementById("btn-pdf").hidden ? "" : document.getElementById("btn-pdf").textContent')) === 'PDF speichern …', 'Knopf „PDF speichern …“ nach dem Öffnen eines Zeitnachweises');
  const auswertung = join(ZIEL, 'Auswertung Mia');
  await js(`window.__TAURI__.dialog.save = async (o) => { window.__speichernOpt = o; return ${JSON.stringify(auswertung)}; };`);
  await js('document.getElementById("btn-pdf").click()');
  await sleep(2000);
  const st3 = await js('return document.getElementById("status").textContent');
  const vorschlag = await js('return window.__speichernOpt ? window.__speichernOpt.defaultPath : ""');
  pruefe(vorschlag.endsWith('/Indirekte_Zeit_Muster_Mia_2026-09.pdf'), 'Dateiname vorgeschlagen: ' + vorschlag);
  pruefe(existsSync(auswertung + '.pdf') && st3 === 'Gespeichert als Auswertung Mia.pdf', 'Auswertung gespeichert: ' + st3);
  if (existsSync(auswertung + '.pdf')) {
    const pdf = new Uint8Array(readFileSync(auswertung + '.pdf'));
    const text = seitenDaten(new PDFFile(pdf)).flatMap((x) => x.lines.map((l) => l.runs.map((r) => r.text).join(' '))).join('\n');
    pruefe(istBericht(pdf) && text.includes('Muster, Mia') && text.includes('1,80 Std.') && text.includes('Indirekte Zeit 1.9.0'), 'Inhalt der Auswertung');
  }
  pruefe(readFileSync(EXCEL).equals(readFileSync(join(F, 'zeitnachweis_muster_mia_2026-09.xlsx'))), 'Zeitnachweis (Excel) unverändert');
  await bild('7-auswertung.png');
  // Ordner mit der Auswertung erneut ablegen: die Auswertung wird uebersprungen
  await js('document.getElementById("btn-leeren").click()');
  await jsAsync(`const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: [arguments[0]], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`, [ZIEL]);
  await sleep(2000);
  const st4 = await js('return document.getElementById("status").textContent');
  const z4 = await js('return [...document.querySelectorAll(".zeile")].map((z) => z.innerText.replace(/\\s*\\n+\\s*/g, " | "))');
  pruefe(st4.includes('Auswertung von Indirekte Zeit wurde übersprungen') && z4.length === 1 && z4[0].includes('Oktober final.pdf'), 'eigene Auswertung beim Öffnen übersprungen: ' + st4);

  // zwei Mitarbeiter: Auswahl zwischen ZIP (je Mitarbeiter eine Auswertung) und Liste (eine PDF)
  await js('document.getElementById("btn-leeren").click()');
  await jsAsync(`const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: [arguments[0], arguments[1]], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`, [EXCEL, EXCEL2]);
  await sleep(1500);
  const zipZiel = join(ZIEL, 'Auswertungen September');
  await js(`window.__TAURI__.dialog.save = async (o) => { window.__speichernOpt = o; return ${JSON.stringify(zipZiel)}; };`);
  await js('document.getElementById("btn-pdf").click()');
  await sleep(500);
  pruefe(await js('return !document.getElementById("auswahl").hidden && document.getElementById("auswahl-text").textContent === "2 Mitarbeiter"'), 'Auswahl bei zwei Mitarbeitern');
  await bild('8-auswahl.png');
  await js('document.getElementById("auswahl-zip").click()');
  await sleep(2500);
  const st5 = await js('return document.getElementById("status").textContent');
  const zipVorschlag = await js('return window.__speichernOpt ? window.__speichernOpt.defaultPath : ""');
  pruefe(zipVorschlag.endsWith('/Indirekte_Zeit_Auswertungen_2026-09.zip') && existsSync(zipZiel + '.zip') && st5 === 'Gespeichert als Auswertungen September.zip', 'ZIP gespeichert: ' + st5);
  if (existsSync(zipZiel + '.zip')) {
    const inhalt = unzipSync(new Uint8Array(readFileSync(zipZiel + '.zip')));
    pruefe(Object.keys(inhalt).join('|') === 'Indirekte_Zeit_Muster_Mia_2026-09.pdf|Indirekte_Zeit_Schulbegleiter_Max_2026-09.pdf'
      && Object.values(inhalt).every((d) => istBericht(d)), 'im ZIP je Mitarbeiter eine Auswertung: ' + Object.keys(inhalt).join(', '));
  }
  const listeZiel = join(ZIEL, 'Liste September.pdf');
  await js(`window.__TAURI__.dialog.save = async (o) => { window.__speichernOpt = o; return ${JSON.stringify(listeZiel)}; };`);
  await js('document.getElementById("btn-pdf").click()');
  await sleep(500);
  await js('document.getElementById("auswahl-liste").click()');
  await sleep(2000);
  const st6 = await js('return document.getElementById("status").textContent');
  pruefe(existsSync(listeZiel) && st6 === 'Gespeichert als Liste September.pdf', 'Liste gespeichert: ' + st6);
  if (existsSync(listeZiel)) {
    const zl = seitenDaten(new PDFFile(new Uint8Array(readFileSync(listeZiel)))).flatMap((x) => x.lines.map((l) => l.runs.map((r) => r.text).join(' ')));
    pruefe(zl.some((z) => z.startsWith('Muster, Mia') && z.endsWith('1,80')) && zl.some((z) => z.startsWith('Schulbegleiter, Max') && z.endsWith('0,60'))
      && zl.includes('Summe 2,40') && !zl.some((z) => z.startsWith('Einträge im Zeitraum')), 'Inhalt der Liste');
  }

  // Unterschriften: Bilder ablegen, im Datenordner gespeichert, in den Bericht eingesetzt, Rechnungsseiten weg
  await js('document.getElementById("btn-leeren").click(); document.getElementById("st-segeberg").click(); document.getElementById("tab-unterschriften").click()');
  // ganzen Ordner mit Unterschriften ablegen (im Reiter Unterschriften werden Bilder aus Ordnern genommen)
  await jsAsync(`const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: arguments[0], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`,
  [[UNTERSCHRIFTEN]]);
  await sleep(4000);
  const namenU = await js('return [...document.querySelectorAll(".u-zeile .name")].map((x) => x.textContent)');
  const st7 = await js('return document.getElementById("status").textContent');
  pruefe(namenU.join('|') === 'Ole Fachkraft|Schulbegleiter Max' && st7 === '2 Unterschriften hinterlegt.', `Unterschriften hinterlegt (WebKit): ${namenU.join(', ')} – ${st7}`);
  const dateiU = join(DATENORDNER, 'unterschriften.json');
  pruefe(existsSync(dateiU) && JSON.parse(readFileSync(dateiU, 'utf8')).unterschriften.length === 2, 'Unterschriften im Datenordner der App gespeichert');
  await bild('9-unterschriften.png');
  await jsAsync(`const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: [arguments[0]], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`, [BERICHT]);
  await sleep(2500);
  const kopf = await js('return document.getElementById("detail-kopf").innerText');
  pruefe(kopf.includes('Rechnung (2 Seiten)') && kopf.includes('eingefügt (Schulbegleiter Max)'), 'Bericht: Rechnung weg, Unterschrift eingefügt');
  await sleep(1500);
  await bild('10-bericht.png');
  const berichtZiel = join(ZIEL, 'Bericht ergaenzt');
  await js(`window.__TAURI__.dialog.save = async () => ${JSON.stringify(berichtZiel)};`);
  await js('document.getElementById("btn-speichern").click()');
  await sleep(1500);
  if (existsSync(berichtZiel + '.pdf')) {
    const seiten = seitenDaten(new PDFFile(new Uint8Array(readFileSync(berichtZiel + '.pdf'))));
    const text = seiten.flatMap((x) => x.lines.map((l) => l.runs.map((r) => r.text).join(' '))).join('\n');
    const bilder = seiten.map((x) => x.grafik.filter((g) => g.art === 'bild' && g.y1 < 600).length).join('/');
    pruefe(seiten.length === 2 && !text.includes('Rechnung') && bilder === '1/1', `gespeicherter Bericht: ${seiten.length} Seiten, Unterschriften ${bilder}`);
  } else pruefe(false, 'Bericht nicht gespeichert');
  pruefe(readFileSync(BERICHT).equals(readFileSync(join(F, '24_bericht_sammel.pdf'))), 'Bericht (Original) unverändert');

  // mehrere Fachkräfte im Nachweis: erst auswählen, dann Unterschrift dieser Person
  await js('document.getElementById("btn-leeren").click()');
  await jsAsync(`const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: [arguments[0]], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`, [MEHRERE]);
  await sleep(2500);
  const namenF = await js('return [...document.querySelectorAll("#fachkraft-wahl option")].map((o) => o.textContent)');
  pruefe(namenF.join('|') === 'Bitte auswählen|Muster, Anna|Beispiel, Jonas|Schulbegleiter, Max', 'mehrere Fachkräfte: alle Namen zur Auswahl: ' + namenF.join(' / '));
  await bild('11-auswahl-offen.png');
  await js('const w = document.getElementById("fachkraft-wahl"); w.value = "Schulbegleiter, Max"; w.dispatchEvent(new Event("change", { bubbles: true }))');
  await sleep(2500);
  pruefe((await js('return document.getElementById("detail-kopf").innerText')).includes('eingefügt (Schulbegleiter Max)'), 'nach der Auswahl: Unterschrift eingefügt');
  await bild('12-ausgewaehlt.png');
  const mehrereZiel = join(ZIEL, 'Klara ergaenzt');
  await js(`window.__TAURI__.dialog.save = async () => ${JSON.stringify(mehrereZiel)};`);
  await js('document.getElementById("btn-speichern").click()');
  await sleep(1500);
  if (existsSync(mehrereZiel + '.pdf')) {
    const [seite] = seitenDaten(new PDFFile(new Uint8Array(readFileSync(mehrereZiel + '.pdf'))));
    pruefe(seite.grafik.filter((g) => g.art === 'bild' && g.y1 < 600).length === 1, 'gespeicherter Nachweis mit einer Unterschrift');
  } else pruefe(false, 'Nachweis mit mehreren Fachkräften nicht gespeichert');

  // Kind krank: abrechenbare Tage aus der Abwesenheitsliste, Stunden mit der Tastatur ändern
  await js('document.getElementById("btn-leeren").click(); document.getElementById("st-pinneberg").click()');
  await jsAsync(`const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: arguments[0], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`, [KRANK]);
  await sleep(2500);
  const zeileK = async () => js('return [...document.querySelectorAll(".zeile")].map((z) => z.innerText.replace(/\\s*\\n+\\s*/g, " | ")).join(" / ")');
  const krank1 = await zeileK();
  pruefe(krank1.includes('Kind krank: 05.11., 12.11. (7,00 Std.) | 46,50 | 9,30 | 55,80'), 'Kind krank: zwei Tage zählen: ' + krank1);
  await bild('13-krank.png');
  const feld = Object.values(await wd('POST', `${S}/element`, { using: 'css selector', value: '#krank-2026-11-05' }))[0];
  await wd('POST', `${S}/element/${feld}/clear`, {}).catch(() => {});
  await sleep(500);
  const feld2 = Object.values(await wd('POST', `${S}/element`, { using: 'css selector', value: '#krank-2026-11-05' }))[0];
  await wd('POST', `${S}/element/${feld2}/value`, { text: '4\uE007' }); // 4 und Enter
  await sleep(1000);
  const krank2 = await zeileK();
  pruefe(krank2.includes('(7,50 Std.)') && krank2.includes('56,40'), 'Stunden mit Enter übernommen (WebKit): ' + krank2);
  const krankZiel = join(ZIEL, 'Karl ergaenzt');
  await js(`window.__TAURI__.dialog.save = async () => ${JSON.stringify(krankZiel)};`);
  await js('document.getElementById("btn-speichern").click()');
  await sleep(1500);
  if (existsSync(krankZiel + '.pdf')) {
    const text = seitenDaten(new PDFFile(new Uint8Array(readFileSync(krankZiel + '.pdf')))).flatMap((x) => x.lines.map((l) => l.runs.map((r) => r.text).join(' ')));
    pruefe(text.includes('Summe 47,00') && text.includes('Gesamtstunden 56,40') && !text.some((t) => /krank/i.test(t)), 'gespeicherter Nachweis: Summe angepasst, kein „Kind krank“');
  } else pruefe(false, 'Nachweis mit Krankheitstagen nicht gespeichert');
  await js('document.getElementById("st-segeberg").click()');

  // Neustart: Unterschriften und Auswahl kommen aus dem Datenordner
  await wd('DELETE', `/session/${session}`);
  session = null;
  await sleep(1000);
  const s2 = await wd('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: APP } } } });
  session = s2.sessionId;
  await sleep(2500);
  const anzahlNeu = await wd('POST', `/session/${session}/execute/sync`, { script: 'return document.getElementById("anz-unterschriften").textContent', args: [] });
  pruefe(anzahlNeu === '2', 'nach dem Neustart: 2 Unterschriften geladen');
  await wd('POST', `/session/${session}/execute/async`, { script: `const fertig = arguments[arguments.length - 1];
    window.__TAURI__.event.emitTo({ kind: 'Webview', label: 'main' }, 'tauri://drag-drop', { paths: [arguments[0]], position: { x: 1, y: 1 } }).then(() => fertig('ok'));`, args: [MEHRERE] });
  await sleep(2500);
  const zeileNeu = await wd('POST', `/session/${session}/execute/sync`, { script: 'return document.querySelector(".zeile").innerText', args: [] });
  pruefe(zeileNeu.includes('Fachkraft: Schulbegleiter, Max'), 'nach dem Neustart: Auswahl noch da');
  const gespeichert = JSON.parse(readFileSync(dateiU, 'utf8'));
  pruefe(gespeichert.krankStunden.length === 1 && gespeichert.krankStunden[0].tag === '2026-11-05' && gespeichert.krankStunden[0].centi === 400 && gespeichert.unterschriften.length === 2, 'eingetragene Stunden im Datenordner gespeichert');
} catch (e) {
  fehler++;
  console.log('ABBRUCH:', e.message);
} finally {
  if (session) await wd('DELETE', `/session/${session}`).catch(() => {});
  treiber.kill();
}
console.log(fehler ? `\n${fehler} Fehler` : '\nalles in Ordnung');
process.exit(fehler ? 1 : 0);
