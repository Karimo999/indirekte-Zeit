// Oberflaechentest der Desktop-Fassung in Chromium (wie WebView2 unter Windows).
// Die Tauri-Schnittstellen (Dateien, Dialoge, Updates) werden nachgebildet.
// Aufruf: npm run build && node test/ui-desktop.cjs [ausgabeordner]
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { zipSync } = require('fflate');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist/desktop');
const F = path.join(__dirname, 'faelle');
const OUT = process.argv[2] || path.join(ROOT, 'test/bilder');
fs.mkdirSync(OUT, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
  const p = path.join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

// Nachgebildetes Dateisystem (Windows-Pfade)
const b64 = (f) => fs.readFileSync(path.join(F, f)).toString('base64');
const zip = Buffer.from(zipSync({
  'Export/Nachweis_Kind_Emil.pdf': fs.readFileSync(path.join(F, '05_alle_tage_feb.pdf')),
  'Export/Nachweis_Teilmonat.pdf': fs.readFileSync(path.join(F, '13_teilmonat.pdf')),
})).toString('base64');
const DATEIEN = {
  'C:\\Users\\Moritz\\Desktop\\Nachweis_Oktober.pdf': b64('07_alt_nur_summe.pdf'),
  'C:\\Users\\Moritz\\Desktop\\Sammel.pdf': b64('18_einfuegen_sammel.pdf'),
  'C:\\Users\\Moritz\\Desktop\\Langer_Paul.pdf': b64('21_kein_platz.pdf'),
  'C:\\Users\\Moritz\\Downloads\\Kilanka\\A.pdf': b64('01_muster_sept.pdf'),
  'C:\\Users\\Moritz\\Downloads\\Kilanka\\B.pdf': b64('17_einfuegen_zwei_seiten.pdf'),
  'C:\\Users\\Moritz\\Downloads\\Massnahmen.zip': zip,
  'C:\\Schreibgeschuetzt\\Nur_lesen.pdf': b64('19_einfuegen_volle_breite.pdf'),
  'C:\\Users\\Moritz\\Desktop\\Notiz.docx': Buffer.from('kein pdf').toString('base64'),
  'C:\\Users\\Moritz\\Downloads\\Zeitnachweis_Muster_Mia.xlsx': b64('zeitnachweis_muster_mia_2026-09.xlsx'),
  'C:\\Users\\Moritz\\Downloads\\Zeitnachweis_Max.xlsx': b64('zeitnachweis_schulbegleiter_max_2026-09.xlsx'),
  'C:\\Users\\Moritz\\Downloads\\Max_September.pdf': b64('01_muster_sept.pdf'),
  'C:\\Users\\Moritz\\Downloads\\Tabelle.xlsx': Buffer.from('PK kaputt').toString('base64'),
  'C:\\Users\\Moritz\\Downloads\\Zeitnachweis_Volker.xlsx': b64('zeitnachweis_viel_volker_2026-10.xlsx'),
  'C:\\Users\\Moritz\\Desktop\\Unterschriften\\Schulbegleiter_Max.png': b64('unterschrift_schulbegleiter_max.png'),
  'C:\\Users\\Moritz\\Desktop\\Unterschriften\\Unterschrift_Ole_Fachkraft_Scan.jpg': b64('unterschrift_foto.jpg'),
  'C:\\Users\\Moritz\\Desktop\\Unterschriften\\Scan.png': b64('unterschrift_schulbegleiter_max.png'),
  'C:\\Users\\Moritz\\Desktop\\Bericht_Sammel.pdf': b64('24_bericht_sammel.pdf'),
};
const ORDNER = { 'C:\\Users\\Moritz\\Downloads\\Kilanka': ['C:\\Users\\Moritz\\Downloads\\Kilanka\\A.pdf', 'C:\\Users\\Moritz\\Downloads\\Kilanka\\B.pdf'] };

function mock({ dateien, ordner }) {
  const m = { aufrufe: [], geschrieben: [], auswahl: [], drag: null, update: null, neustart: 0, dateien };
  window.__mock = m;
  const ab = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
  window.__TAURI__ = {
    core: {
      async invoke(cmd, args) {
        m.aufrufe.push(cmd);
        if (cmd === 'dateien_sammeln') return args.pfade.flatMap((p) => ordner[p] || [p]);
        if (cmd === 'datei_lesen') { if (!dateien[args.pfad]) throw 'nicht gefunden'; return ab(dateien[args.pfad]); }
        if (cmd === 'schreiben') {
          if (!args.ordner) throw 'ohne gewählten Ordner wird nicht gespeichert';
          if (args.ordner.startsWith('C:\\Gesperrt')) throw 'keine Schreibberechtigung';
          const ziel = args.ordner + '\\' + args.relativ.split('/').join('\\');
          m.geschrieben.push({ ziel, bytes: args.daten.length, kopf: String.fromCharCode(...args.daten.slice(0, 5)), daten: m.datenMerken ? args.daten : undefined });
          return ziel;
        }
        if (cmd === 'schreiben_als') {
          if (args.ziel.startsWith('C:\\Gesperrt')) throw 'keine Schreibberechtigung';
          m.geschrieben.push({ ziel: args.ziel, bytes: args.daten.length, kopf: String.fromCharCode(...args.daten.slice(0, 5)), als: true, daten: m.datenMerken ? args.daten : undefined });
          return args.ziel;
        }
        if (cmd === 'vorhandene_dateien') return args.namen.filter((n) => (m.vorhanden || []).includes(n));
        if (cmd === 'im_ordner_zeigen') { m.gezeigt = args.pfad; return null; }
        if (cmd === 'unterschriften_laden') return m.unterschriftenDatei || '';
        if (cmd === 'unterschriften_speichern') { m.unterschriftenDatei = args.inhalt; return null; }
        throw new Error('unbekannter Befehl ' + cmd);
      },
    },
    app: { getVersion: async () => '1.1.0' },
    dialog: {
      async open(opts) { m.auswahl.push(opts); return opts.directory ? m.ordnerWahl : m.naechsteAuswahl || null; },
      async save(opts) { m.auswahl.push(opts); return m.speichernWahl; },
      async ask(text) { m.fragen = (m.fragen || []).concat(text); return m.askAntwort !== undefined ? m.askAntwort : true; },
    },
    webview: { getCurrentWebview: () => ({ onDragDropEvent: (cb) => { m.drag = cb; return Promise.resolve(() => {}); } }) },
    updater: { async check() { return m.update; } },
    process: { async relaunch() { m.neustart++; } },
  };
}

const ablegen = (page, pfade) => page.evaluate((p) => {
  window.__mock.drag({ payload: { type: 'enter', paths: p, position: { x: 10, y: 10 } } });
  window.__mock.drag({ payload: { type: 'drop', paths: p, position: { x: 10, y: 10 } } });
}, pfade);
const zeilen = (page) => page.$$eval('.zeile', (zs) => zs.map((z) => z.innerText.replace(/\s*\n+\s*/g, ' | ')));

(async () => {
  await new Promise((r) => server.listen(8766, r));
  const browser = await chromium.launch();
  let fehler = 0;
  const pruefe = (bed, text) => { if (!bed) { fehler++; console.log('FEHLER: ' + text); } else console.log('ok: ' + text); };
  for (const schema of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: schema });
    const page = await ctx.newPage();
    const logs = [];
    page.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') logs.push(msg.type() + ': ' + msg.text()); });
    page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
    await page.addInitScript(mock, { dateien: DATEIEN, ordner: ORDNER });
    // Update steht bereit (nur im hellen Durchlauf pruefen)
    if (schema === 'light') {
      await page.addInitScript(() => {
        window.__mock.update = {
          version: '1.2.0',
          async downloadAndInstall(cb) {
            cb({ event: 'Started', data: { contentLength: 1000 } });
            cb({ event: 'Progress', data: { chunkLength: 500 } });
            cb({ event: 'Progress', data: { chunkLength: 500 } });
            cb({ event: 'Finished' });
          },
        };
      });
    }
    await page.goto('http://localhost:8766/');
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, `${schema}-1-leer.png`) });
    // Startbildschirm: ein Knopf in der Mitte, Reiter ohne Zahlen (Unterschriften erreichbar), kein Speichern
    pruefe(await page.isVisible('#btn-oeffnen-leer') && await page.isHidden('#btn-oeffnen') && await page.isVisible('#tab-unterschriften')
      && (await page.textContent('#anz-nachweise')) === '' && await page.isHidden('#btn-speichern'), 'Startbildschirm aufgeräumt');
    await page.evaluate(() => { window.__mock.naechsteAuswahl = null; });
    await page.click('#btn-oeffnen-leer');
    await page.waitForTimeout(200);
    pruefe((await page.evaluate(() => window.__mock.auswahl.length)) === 1, '„Dateien öffnen …“ in der Mitte öffnet den Dialog');
    if (schema === 'light') {
      await page.waitForTimeout(2000);
      pruefe(await page.isVisible('#update'), 'Update-Hinweis sichtbar');
      pruefe((await page.textContent('#update-text')).includes('1.2.0'), 'Update-Version angezeigt');
      await page.screenshot({ path: path.join(OUT, `${schema}-2-update.png`) });
    }

    // Dateien, Ordner, ZIP und eine falsche Datei ablegen
    await ablegen(page, [
      'C:\\Users\\Moritz\\Desktop\\Nachweis_Oktober.pdf',
      'C:\\Users\\Moritz\\Desktop\\Sammel.pdf',
      'C:\\Users\\Moritz\\Desktop\\Langer_Paul.pdf',
      'C:\\Users\\Moritz\\Downloads\\Kilanka',
      'C:\\Users\\Moritz\\Downloads\\Massnahmen.zip',
      'C:\\Schreibgeschuetzt\\Nur_lesen.pdf',
      'C:\\Users\\Moritz\\Desktop\\Notiz.docx',
    ]);
    await page.waitForTimeout(1500);
    const z = await zeilen(page);
    console.log(z.join('\n'));
    pruefe(z.length === 10, `10 Nachweise in der Liste (${z.length})`);
    pruefe(await page.isVisible('#reiter') && await page.isVisible('#btn-oeffnen') && (await page.textContent('#anz-nachweise')) === '10', 'Reiter und „Dateien öffnen …“ oben sichtbar');
    pruefe(z[0].includes('1,40') && z[0].includes('32,23'), 'Oktober: 1,40 / 32,23');
    pruefe(z.some((x) => x.startsWith('Langer, Paul') && x.includes('Nicht eingetragen')), 'Fehlerfall in der Liste kurz markiert');
    pruefe((await page.textContent('#status')).includes('Notiz.docx'), 'falsche Datei gemeldet');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, `${schema}-3-liste.png`) });

    // zweiten Nachweis der Sammel-PDF waehlen
    await page.click('.zeile >> nth=2');
    await page.waitForTimeout(1800);
    await page.screenshot({ path: path.join(OUT, `${schema}-4-auswahl.png`) });
    pruefe((await page.textContent('#detail-kopf')).includes('Kind, Emil'), 'Detail zeigt gewählten Nachweis');
    const leinwand = await page.$eval('.vorschau canvas', (c) => c.width > 100);
    pruefe(leinwand, 'Vorschau gezeichnet');

    // Fehlerzeile anklicken
    const idx = z.findIndex((x) => x.includes('Nicht eingetragen'));
    await page.click(`.zeile >> nth=${idx}`);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(OUT, `${schema}-5-fehler.png`) });
    const fk = await page.textContent('#detail-kopf');
    pruefe(fk.includes('Unter der Tabelle ist kein Platz') && fk.includes('Indirekt 4,80 Std. · Gesamt 140,55 Std.'), 'Detail nennt Grund und Werte zum Eintragen von Hand');

    // Speichern: mehrere Dateien -> Ordner waehlen
    const vorher = await page.textContent('#btn-speichern');
    pruefe(vorher === '7 Dateien speichern …', `Knopf „${vorher}“`);
    // a) Ordnerauswahl abgebrochen
    await page.evaluate(() => { window.__mock.ordnerWahl = null; });
    await page.click('#btn-speichern');
    await page.waitForTimeout(400);
    let m = await page.evaluate(() => window.__mock);
    const ordnerDialog = m.auswahl[m.auswahl.length - 1];
    pruefe(ordnerDialog.directory === true && ordnerDialog.defaultPath === 'C:\\Users\\Moritz\\Desktop', `Ordnerdialog startet beim Original (${ordnerDialog.defaultPath})`);
    pruefe(m.geschrieben.length === 0 && !(await page.isDisabled('#btn-speichern')), 'Abbrechen speichert nichts');
    // b) Datei gibt es schon, Ersetzen abgelehnt
    await page.evaluate(() => { Object.assign(window.__mock, { ordnerWahl: 'C:\\Users\\Moritz\\Documents\\Ergaenzt', vorhanden: ['A_ergaenzt.pdf'], askAntwort: false }); });
    await page.click('#btn-speichern');
    await page.waitForTimeout(400);
    m = await page.evaluate(() => window.__mock);
    pruefe(m.fragen && m.fragen[m.fragen.length - 1].includes('A_ergaenzt.pdf') && m.geschrieben.length === 0, 'vorhandene Datei: Rückfrage, nichts ersetzt');
    // c) Ersetzen bestaetigt
    await page.evaluate(() => { window.__mock.askAntwort = true; });
    await page.click('#btn-speichern');
    await page.waitForTimeout(1200);
    m = await page.evaluate(() => window.__mock);
    console.log('GESCHRIEBEN:\n' + m.geschrieben.map((g) => `${g.ziel} (${g.bytes} B, ${g.kopf})`).join('\n'));
    pruefe(m.geschrieben.length === 7, '7 Dateien geschrieben');
    pruefe(m.geschrieben.every((g) => g.ziel.startsWith('C:\\Users\\Moritz\\Documents\\Ergaenzt\\') && g.ziel.endsWith('_ergaenzt.pdf')), 'alle im gewählten Ordner');
    pruefe(new Set(m.geschrieben.map((g) => g.ziel)).size === 7, 'keine Datei überschreibt eine andere');
    pruefe(m.geschrieben.every((g) => g.kopf === '%PDF-'), 'alles PDF-Daten');
    pruefe((await page.textContent('#status')) === '7 Dateien gespeichert in Ergaenzt', 'Status nennt den Ordner');
    pruefe(await page.isVisible('#btn-zeigen'), '„Im Ordner zeigen“ sichtbar');
    pruefe(await page.isDisabled('#btn-speichern'), 'Speichern danach deaktiviert');
    await page.click('#btn-zeigen');
    await page.waitForTimeout(200);
    pruefe((await page.evaluate(() => window.__mock.gezeigt)) !== undefined, 'Im Ordner zeigen aufgerufen');
    await page.screenshot({ path: path.join(OUT, `${schema}-6-gespeichert.png`) });

    // Ansicht „Mitarbeiter“: indirekte Stunden je Fachkraft und Monat fuer das Stundenkonto
    await page.click('#tab-stundenkonto');
    await page.waitForTimeout(300);
    const ma = await zeilen(page);
    console.log('MITARBEITER:\n' + ma.join('\n'));
    pruefe(ma.length === 5, `5 Gruppen Mitarbeiter/Monat (${ma.length})`);
    pruefe(ma[0] === 'Begleiterin, Anna | Februar 2026 · aus dem Leistungsnachweis | 3,00', 'Begleiterin Februar 3,00 (nur der indirekte Wert)');
    pruefe(ma[2] === 'Fachkraft, Tina | April 2026 · aus 2 Leistungsnachweisen | 11,20', 'Tina April 11,20 (inkl. nicht eingetragenem Nachweis)');
    // Nachweis_Oktober, Sammel (3. Nachweis) und Nur_lesen enthalten denselben Nachweis -> nur einmal zaehlen
    const okt = ma.findIndex((z) => z.startsWith('Schulbegleiter, Max | Oktober 2026'));
    pruefe(okt >= 0 && ma[okt] === 'Schulbegleiter, Max | Oktober 2026 · aus dem Leistungsnachweis | 1,40', 'Max Oktober 1,40, doppelte Nachweise nur einmal');
    pruefe(ma.includes('Schulbegleiter, Max | September 2026 · aus dem Leistungsnachweis | 3,80'), 'Max September 3,80');
    await page.click(`.zeile >> nth=${okt}`);
    await page.waitForTimeout(200);
    const buchung = await page.$$eval('.buchung tr', (trs) => trs.map((t) => [...t.children].slice(0, 2).map((c) => c.textContent).join('=')));
    console.log('BUCHUNG: ' + buchung.join(' | '));
    pruefe(buchung.join('|') === 'Stichtag=31.10.2026|Buchungswert=1,40|Bemerkung=Indirekte Zeit Oktober 2026', 'Werte für die manuelle Buchung');
    pruefe((await page.textContent('#ma-detail')).includes('zählt nur einmal'), 'doppelte Nachweise werden genannt');
    pruefe(await page.isHidden('#btn-speichern'), 'kein Speichern-Knopf im Reiter Stundenkonto');
    pruefe(await page.isHidden('#vorschau'), 'Vorschau in der Mitarbeiter-Ansicht ausgeblendet');
    pruefe((await page.textContent('#status')).includes('Mitarbeiter'), 'Status zeigt Mitarbeiter-Summe');
    await page.click('.buchung tr:nth-child(2) .link');
    await page.waitForTimeout(100);
    const kopiert = await page.textContent('.buchung tr:nth-child(2) .link');
    pruefe(kopiert === 'Kopiert' || kopiert === 'Nicht möglich', `Kopieren-Knopf reagiert (${kopiert})`);
    await page.screenshot({ path: path.join(OUT, `${schema}-6b-mitarbeiter.png`) });
    await page.click('#tab-nachweise');
    await page.waitForTimeout(800);
    pruefe((await zeilen(page)).length === 10, 'zurück zur Nachweis-Ansicht');

    // Standort wechseln
    await page.click('#st-pinneberg');
    await page.waitForTimeout(1500);
    const zp = await zeilen(page);
    pruefe(zp[0].includes('6,17') && zp[0].includes('37,00'), 'Pinneberg: 6,17 / 37,00');
    // Pinneberg-Grenze auch je Mitarbeiter: Tina hat zwei Nachweise (14,14 + 19,29) im Zeitraum 02.03.–15.04.
    await page.click('#tab-stundenkonto');
    await page.waitForTimeout(300);
    const zpm = await zeilen(page);
    const tina = zpm.findIndex((z) => z.startsWith('Fachkraft, Tina'));
    pruefe(tina >= 0 && zpm[tina].includes('19,29'), `Pinneberg: Grenze je Mitarbeiter (${zpm[tina]})`);
    await page.click(`.zeile >> nth=${tina}`);
    pruefe((await page.textContent('#ma-detail')).includes('zusammen 33,43 Std., höchstens 19,29 Std.'), 'Hinweis auf die Grenze je Mitarbeiter');
    await page.click('#tab-nachweise');
    await page.waitForTimeout(600);
    pruefe(!(await page.isDisabled('#btn-speichern')), 'nach Standortwechsel wieder speicherbar');
    await page.screenshot({ path: path.join(OUT, `${schema}-7-pinneberg.png`) });

    // Dateidialog
    await page.evaluate(() => { window.__mock.naechsteAuswahl = ['C:\\Users\\Moritz\\Desktop\\Nachweis_Oktober.pdf']; });
    await page.keyboard.press('Control+o');
    await page.waitForTimeout(800);
    pruefe((await zeilen(page)).length === 10, 'gleiche Datei erneut geöffnet ersetzt den Eintrag');

    if (schema === 'light') {
      await page.click('#btn-update');
      await page.waitForTimeout(600);
      const neu = await page.evaluate(() => window.__mock.neustart);
      pruefe(neu === 1, 'Update installiert und Neustart ausgelöst');
    }

    // eine Datei -> „Speichern unter“, startet im zuletzt gewaehlten Ordner
    await page.click('#btn-leeren');
    await ablegen(page, ['C:\\Users\\Moritz\\Desktop\\Nachweis_Oktober.pdf']);
    await page.waitForTimeout(800);
    pruefe((await page.textContent('#btn-speichern')) === 'Speichern …', 'Knopf „Speichern …“ bei einer Datei');
    await page.evaluate(() => { window.__mock.speichernWahl = 'C:\\Users\\Moritz\\Documents\\Ergaenzt\\Oktober_final.pdf'; window.__mock.geschrieben = []; });
    await page.click('#btn-speichern');
    await page.waitForTimeout(500);
    m = await page.evaluate(() => window.__mock);
    const sd = m.auswahl[m.auswahl.length - 1];
    pruefe(sd.defaultPath === 'C:\\Users\\Moritz\\Documents\\Ergaenzt\\Nachweis_Oktober_ergaenzt.pdf', `Speichern-unter startet im letzten Ordner (${sd.defaultPath})`);
    pruefe(m.geschrieben.length === 1 && m.geschrieben[0].als && m.geschrieben[0].ziel.endsWith('Oktober_final.pdf'), 'unter gewähltem Namen gespeichert');
    pruefe((await page.textContent('#status')) === 'Gespeichert als Oktober_final.pdf', 'Status „Gespeichert als …“');
    // Schreibfehler wird gemeldet (Standortwechsel macht die Datei wieder speicherbar)
    await page.click('#st-segeberg');
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.__mock.speichernWahl = 'C:\\Gesperrt\\x.pdf'; });
    await page.click('#btn-speichern');
    await page.waitForTimeout(500);
    const st = await page.textContent('#status');
    pruefe(st.includes('Nicht gespeichert') && st.includes('keine Schreibberechtigung') && !(await page.isDisabled('#btn-speichern')), 'Schreibfehler gemeldet, erneut speicherbar');

    // Zeitnachweis (Excel) eines Mitarbeiters: nur der Wert fuers Stundenkonto
    await page.click('#btn-leeren');
    await ablegen(page, ['C:\\Users\\Moritz\\Downloads\\Zeitnachweis_Muster_Mia.xlsx']);
    await page.waitForTimeout(800);
    pruefe((await page.getAttribute('#tab-stundenkonto', 'aria-selected')) === 'true', 'nur Excel abgelegt -> Reiter Stundenkonto');
    pruefe((await page.textContent('#anz-nachweise')) === '0' && (await page.textContent('#anz-stundenkonto')) === '1', 'Anzahl in den Reitern');
    let zx = await zeilen(page);
    console.log('EXCEL:\n' + zx.join('\n'));
    pruefe(zx.length === 1 && zx[0] === 'Muster, Mia | September 2026 · aus dem Zeitnachweis | 1,80', 'Zeitnachweis Segeberg 1,80 (12 Min. pro Eintrag mit Klient)');
    let bx = await page.$$eval('.buchung tr', (trs) => trs.map((t) => [...t.children].slice(0, 2).map((c) => c.textContent).join('=')));
    pruefe(bx.join('|') === 'Stichtag=30.09.2026|Buchungswert=1,80|Bemerkung=Indirekte Zeit September 2026', 'Buchungswerte aus dem Zeitnachweis');
    const mdx = await page.textContent('#ma-detail');
    const rx = await page.$$eval('.rechnung tr', (trs) => trs.map((t) => t.innerText.replace(/\s*\n+\s*/g, ' | ').replace(/\t/g, ' | ')));
    console.log('RECHNUNG: ' + rx.join(' || '));
    pruefe(rx.length === 2 && rx[0] === 'Kind, Anton | 6 Einträge × 12 Min. | 1,20 Std.' && rx[1] === 'Kind, Berta | 3 Einträge × 12 Min. | 0,60 Std.' && mdx.includes('3 Einträge ohne Klient'), 'Aufschlüsselung je Klient');
    await page.screenshot({ path: path.join(OUT, `${schema}-9-zeitnachweis.png`) });

    // Auswertung als PDF: eine Datei -> „Speichern unter“ mit Vorschlag
    pruefe(await page.isVisible('#btn-pdf') && (await page.textContent('#btn-pdf')) === 'PDF speichern …', 'Knopf „PDF speichern …“ im Reiter Stundenkonto');
    await page.evaluate(() => { Object.assign(window.__mock, { speichernWahl: 'C:\\Users\\Moritz\\Documents\\Auswertung_Mia.pdf', geschrieben: [], datenMerken: true }); });
    await page.click('#btn-pdf');
    await page.waitForTimeout(900);
    m = await page.evaluate(() => window.__mock);
    const pd = m.auswahl[m.auswahl.length - 1];
    pruefe(pd.title === 'Auswertung als PDF speichern' && pd.defaultPath.endsWith('\\Indirekte_Zeit_Muster_Mia_2026-09.pdf'), `Speichern-Dialog mit Dateinamen (${pd.defaultPath})`);
    pruefe(m.geschrieben.length === 1 && m.geschrieben[0].als && m.geschrieben[0].kopf === '%PDF-', 'Auswertung als PDF geschrieben');
    pruefe((await page.textContent('#status')) === 'Gespeichert als Auswertung_Mia.pdf' && await page.isVisible('#btn-zeigen'), 'Status und „Im Ordner zeigen“ nach dem Speichern');
    if (m.geschrieben[0] && m.geschrieben[0].daten) {
      const pdf = Uint8Array.from(m.geschrieben[0].daten);
      fs.writeFileSync(path.join(OUT, `${schema}-auswertung.pdf`), pdf);
      const { PDFFile } = await import('../src/engine/file.js');
      const { seitenDaten } = await import('../src/engine/nachweis.js');
      const text = seitenDaten(new PDFFile(pdf)).flatMap((x) => x.lines.map((l) => l.runs.map((r) => r.text).join(' '))).join('\n');
      pruefe(text.includes('Muster, Mia') && text.includes('1,80 Std.') && text.includes('Kind, Berta') && text.includes('Indirekte Zeit 1.1.0'), 'Inhalt der Auswertung (Name, Wert, Klienten, Version)');
      // eigene Auswertung erneut abgelegt: wird uebersprungen
      await page.evaluate((b64) => { window.__mock.dateien['C:\\Users\\Moritz\\Documents\\Auswertung_Mia.pdf'] = b64; }, Buffer.from(pdf).toString('base64'));
      await ablegen(page, ['C:\\Users\\Moritz\\Documents\\Auswertung_Mia.pdf']);
      await page.waitForTimeout(600);
      pruefe((await page.textContent('#status')).includes('Auswertung von Indirekte Zeit wurde übersprungen') && (await page.textContent('#anz-nachweise')) === '0', 'eigene Auswertung wird nicht als Leistungsnachweis gelesen');
    }
    await page.evaluate(() => { window.__mock.datenMerken = false; });
    await page.click('#tab-nachweise');
    pruefe(await page.isHidden('#btn-pdf'), 'kein PDF-Knopf im Reiter Leistungsnachweise');
    await page.click('#tab-stundenkonto');
    await page.click('#st-pinneberg');
    await page.waitForTimeout(300);
    zx = await zeilen(page);
    pruefe(zx[0].includes('7,43'), 'Zeitnachweis Pinneberg 7,43');
    await page.click('#btn-leeren');
    await ablegen(page, ['C:\\Users\\Moritz\\Downloads\\Zeitnachweis_Volker.xlsx']);
    await page.waitForTimeout(600);
    zx = await zeilen(page);
    pruefe(zx[0].startsWith('Viel, Volker') && zx[0].includes('13,02') && (await page.textContent('#ma-detail')).includes('zusammen 26,04 Std.'), 'Zeitnachweis Pinneberg: Grenze für den Mitarbeiter (26,04 → 13,02)');
    await page.click('#btn-leeren');
    await ablegen(page, ['C:\\Users\\Moritz\\Downloads\\Zeitnachweis_Muster_Mia.xlsx']);
    await page.waitForTimeout(600);
    await page.click('#st-segeberg');
    await page.click('#tab-nachweise');
    pruefe((await page.textContent('#liste')).includes('Keine Leistungsnachweise geladen'), 'Nachweis-Ansicht weist auf die Zeitnachweise hin');
    // Zeitnachweis und Leistungsnachweis desselben Mitarbeiters im selben Monat -> nur der Zeitnachweis zaehlt
    await ablegen(page, ['C:\\Users\\Moritz\\Downloads\\Max_September.pdf', 'C:\\Users\\Moritz\\Downloads\\Zeitnachweis_Max.xlsx', 'C:\\Users\\Moritz\\Downloads\\Tabelle.xlsx']);
    await page.waitForTimeout(800);
    pruefe((await page.textContent('#status')).includes('Tabelle.xlsx'), 'kaputte Excel-Datei gemeldet');
    await page.click('#tab-stundenkonto');
    await page.waitForTimeout(300);
    zx = await zeilen(page);
    console.log(zx.join('\n'));
    const maxZeile = zx.findIndex((z) => z.startsWith('Schulbegleiter, Max | September 2026'));
    pruefe(zx.filter((z) => z.startsWith('Schulbegleiter, Max | September 2026')).length === 1 && zx[maxZeile].includes('Zeitnachweis') && zx[maxZeile].includes('0,60'), 'Zeitnachweis ersetzt die Werte aus dem Leistungsnachweis');
    await page.click(`.zeile >> nth=${maxZeile}`);
    pruefe((await page.textContent('#ma-detail')).includes('Gezählt wird nur der Zeitnachweis'), 'Hinweis auf den ersetzten Leistungsnachweis');
    // mehrere Mitarbeiter: Auswahl zwischen einer Liste (PDF) und einzelnen Auswertungen (ZIP)
    pruefe((await page.textContent('#btn-pdf')) === 'PDF speichern …', `Knopf „${await page.textContent('#btn-pdf')}“`);
    await page.evaluate(() => { Object.assign(window.__mock, { speichernWahl: 'C:\\Users\\Moritz\\Documents\\Auswertungen_September.zip', geschrieben: [], datenMerken: true }); });
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(400);
    pruefe(await page.isVisible('#auswahl') && (await page.textContent('#auswahl-text')) === '2 Mitarbeiter', 'Auswahl erscheint (Strg+S): ' + (await page.textContent('#auswahl-text')));
    pruefe(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'auswahl-liste', 'erste Möglichkeit hat den Fokus');
    await page.screenshot({ path: path.join(OUT, `${schema}-10-auswahl.png`) });
    let anzahlDialoge = (await page.evaluate(() => window.__mock.auswahl.length));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    m = await page.evaluate(() => window.__mock);
    pruefe(await page.isHidden('#auswahl') && m.geschrieben.length === 0 && m.auswahl.length === anzahlDialoge, 'Escape bricht ab, nichts gespeichert');

    // je Mitarbeiter eine PDF, als ZIP
    await page.click('#btn-pdf');
    await page.waitForTimeout(300);
    await page.click('#auswahl-zip');
    await page.waitForTimeout(1200);
    m = await page.evaluate(() => window.__mock);
    const zd = m.auswahl[m.auswahl.length - 1];
    pruefe(zd.title === 'Auswertungen als ZIP speichern' && zd.defaultPath.endsWith('\\Indirekte_Zeit_Auswertungen_2026-09.zip') && zd.filters[0].extensions[0] === 'zip', `ZIP-Dialog (${zd.defaultPath})`);
    pruefe(m.geschrieben.length === 1 && m.geschrieben[0].als && m.geschrieben[0].kopf.startsWith('PK'), 'ZIP geschrieben');
    if (m.geschrieben[0] && m.geschrieben[0].daten) {
      const { unzipSync } = require('fflate');
      const inhalt = unzipSync(Uint8Array.from(m.geschrieben[0].daten));
      const namen = Object.keys(inhalt);
      console.log('ZIP:', namen.join(', '));
      pruefe(namen.join('|') === 'Indirekte_Zeit_Muster_Mia_2026-09.pdf|Indirekte_Zeit_Schulbegleiter_Max_2026-09.pdf'
        && namen.every((n) => String.fromCharCode(...inhalt[n].slice(0, 5)) === '%PDF-'), 'im ZIP je Mitarbeiter eine Auswertung');
      const { PDFFile } = await import('../src/engine/file.js');
      const { seitenDaten } = await import('../src/engine/nachweis.js');
      const text = seitenDaten(new PDFFile(inhalt[namen[1]])).flatMap((x) => x.lines.map((l) => l.runs.map((r) => r.text).join(' '))).join('\n');
      pruefe(text.includes('Schulbegleiter, Max') && text.includes('Einträge im Zeitraum') && /^(Mo|Di|Mi|Do|Fr) \d\d\.09\.2026/m.test(text), 'Auswertung im ZIP mit allen Einträgen');
    }
    pruefe((await page.textContent('#status')) === 'Gespeichert als Auswertungen_September.zip', 'Status nach dem Speichern des ZIP');

    // eine PDF mit allen Mitarbeitern (die zuletzt gewaehlte Moeglichkeit hat jetzt den Fokus)
    await page.evaluate(() => { Object.assign(window.__mock, { speichernWahl: 'C:\\Users\\Moritz\\Documents\\Liste_September.pdf', geschrieben: [] }); });
    await page.click('#btn-pdf');
    await page.waitForTimeout(300);
    pruefe(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'auswahl-zip', 'zuletzt gewählte Möglichkeit ist vorausgewählt');
    await page.click('#auswahl-liste');
    await page.waitForTimeout(1000);
    m = await page.evaluate(() => window.__mock);
    const ld = m.auswahl[m.auswahl.length - 1];
    pruefe(ld.title === 'Liste aller Mitarbeiter als PDF speichern' && ld.defaultPath.endsWith('\\Indirekte_Zeit_Liste_2026-09.pdf'), `Dialog für die Liste (${ld.defaultPath})`);
    if (m.geschrieben[0] && m.geschrieben[0].daten) {
      const pdf = Uint8Array.from(m.geschrieben[0].daten);
      fs.writeFileSync(path.join(OUT, `${schema}-liste.pdf`), pdf);
      const { PDFFile } = await import('../src/engine/file.js');
      const { seitenDaten } = await import('../src/engine/nachweis.js');
      const zl = seitenDaten(new PDFFile(pdf)).flatMap((x) => x.lines.map((l) => l.runs.map((r) => r.text).join(' ')));
      const mia = zl.find((z) => z.startsWith('Muster, Mia')) || '';
      const max = zl.find((z) => z.startsWith('Schulbegleiter, Max')) || '';
      console.log('LISTE:', mia, '/', max, '/', zl.find((z) => z.startsWith('Summe')));
      pruefe(mia.endsWith('1,80') && mia.includes('30.09.2026') && mia.includes('Indirekte Zeit September 2026') && max.endsWith('0,60')
        && zl.some((z) => z === 'Summe 2,40') && !zl.some((z) => z.startsWith('Einträge im Zeitraum')), 'Liste mit Name, Zeitraum, Stichtag, Bemerkung und Buchungswert, ohne Einzelaufstellung');
    }
    pruefe((await page.textContent('#status')) === 'Gespeichert als Liste_September.pdf', 'Status nach dem Speichern der Liste');
    await page.evaluate(() => { window.__mock.datenMerken = false; });

    // ------------------------------------------------ Unterschriften (Reiter, Bilder aufbereiten, einsetzen)
    await page.click('#btn-leeren');
    await page.click('#tab-unterschriften');
    pruefe(await page.isVisible('#unterschriften') && (await page.textContent('#u-liste')).includes('Noch keine Unterschriften'), 'Reiter Unterschriften: leer mit Hinweis');
    pruefe(await page.isHidden('#btn-leeren') && await page.isHidden('#btn-speichern'), 'Unterschriften: kein „Liste leeren“/„Speichern“');
    await ablegen(page, [
      'C:\\Users\\Moritz\\Desktop\\Unterschriften\\Schulbegleiter_Max.png',
      'C:\\Users\\Moritz\\Desktop\\Unterschriften\\Unterschrift_Ole_Fachkraft_Scan.jpg',
      'C:\\Users\\Moritz\\Desktop\\Unterschriften\\Scan.png',
    ]);
    await page.waitForTimeout(2500);
    let namenU = await page.$$eval('.u-zeile .name', (xs) => xs.map((x) => x.textContent));
    pruefe(namenU.join('|') === 'Ole Fachkraft|Schulbegleiter Max', 'zwei Unterschriften hinterlegt: ' + namenU.join(', '));
    const stU = await page.textContent('#status');
    pruefe(stU.includes('2 Unterschriften hinterlegt') && stU.includes('Scan.png') && stU.includes('Vor- und Nachname stehen'), 'Meldung mit Hinweis zum Dateinamen: ' + stU);
    pruefe((await page.textContent('#anz-unterschriften')) === '2', 'Anzahl im Reiter Unterschriften');
    m = await page.evaluate(() => window.__mock);
    const gespeichertU = JSON.parse(m.unterschriftenDatei || '{}');
    pruefe(gespeichertU.unterschriften && gespeichertU.unterschriften.length === 2, 'Unterschriften auf dem Rechner gespeichert');
    // aufbereitet: zugeschnitten, Hintergrund durchsichtig, Tintenfarbe blau
    const infos = await page.evaluate(() => [...document.querySelectorAll('.u-bild img')].map((i) => ({ b: i.naturalWidth, h: i.naturalHeight })));
    console.log('Unterschriften:', JSON.stringify(infos), JSON.stringify(gespeichertU.unterschriften.map((u) => [u.name, u.breite, u.hoehe, u.farbe])));
    const foto = gespeichertU.unterschriften.find((u) => u.name.includes('Ole Fachkraft'));
    pruefe(foto && foto.breite <= 900 && foto.hoehe <= 320 && foto.breite / foto.hoehe > 3 && foto.farbe[2] > foto.farbe[0] + 40, 'Foto aufbereitet (zugeschnitten ohne Staubkorn, verkleinert, blaue Tinte)');
    await page.screenshot({ path: path.join(OUT, `${schema}-11-unterschriften.png`) });

    // Bericht aus Kilanka (Rechnung + Nachweis, zweimal): Rechnungsseiten weg, Unterschriften eingesetzt
    await ablegen(page, ['C:\\Users\\Moritz\\Desktop\\Bericht_Sammel.pdf']);
    await page.waitForTimeout(1500);
    pruefe((await page.getAttribute('#tab-nachweise', 'aria-selected')) === 'true', 'nach dem Ablegen der PDF: Reiter Leistungsnachweise');
    zx = await zeilen(page);
    pruefe(zx.length === 2 && zx[0].startsWith('Begleitkind, Maxime') && zx[1].startsWith('Kind, Emil'), 'zwei Nachweise, keine Zeile für die Rechnungen: ' + zx.join(' / '));
    let detail = await page.textContent('#detail-kopf');
    pruefe(detail.includes('2 Rechnungsseiten werden weggelassen') && detail.includes('Unterschrift eingefügt: Schulbegleiter Max'), 'Detail: Rechnung weg, Unterschrift eingefügt');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, `${schema}-12-bericht.png`) });
    await page.click('.zeile >> nth=1');
    detail = await page.textContent('#detail-kopf');
    pruefe(detail.includes('Unterschrift eingefügt: Ole Fachkraft'), 'zweiter Nachweis: Unterschrift aus dem Foto (Dateiname mit weiteren Wörtern)');
    await page.click('#tab-unterschriften');
    const infoU = await page.$$eval('.u-zeile .info', (xs) => xs.map((x) => x.textContent));
    pruefe(infoU.join('|') === 'eingesetzt bei Fachkraft, Ole (1 Nachweis)|eingesetzt bei Schulbegleiter, Max (1 Nachweis)', 'Reiter zeigt, bei wem die Unterschrift eingesetzt ist: ' + infoU.join(' / '));
    await page.click('#tab-nachweise');
    await page.click('.zeile >> nth=1');
    // speichern: nur die Nachweis-Seiten, mit zwei Unterschriften
    await page.evaluate(() => { Object.assign(window.__mock, { speichernWahl: 'C:\\Users\\Moritz\\Desktop\\Bericht_Sammel_ergaenzt.pdf', geschrieben: [], datenMerken: true }); });
    await page.click('#btn-speichern');
    await page.waitForTimeout(800);
    m = await page.evaluate(() => window.__mock);
    if (m.geschrieben[0] && m.geschrieben[0].daten) {
      const pdf = Uint8Array.from(m.geschrieben[0].daten);
      fs.writeFileSync(path.join(OUT, `${schema}-bericht-ergaenzt.pdf`), pdf);
      const { PDFFile } = await import('../src/engine/file.js');
      const { seitenDaten } = await import('../src/engine/nachweis.js');
      const seiten = seitenDaten(new PDFFile(pdf));
      const text = seiten.flatMap((x) => x.lines.map((l) => l.runs.map((r) => r.text).join(' '))).join('\n');
      const bilder = seiten.map((x) => x.grafik.filter((g) => g.art === 'bild' && g.y1 < 600).length);
      pruefe(seiten.length === 2 && !text.includes('Rechnung') && text.includes('Indirekte Stunden gesamt') && bilder.join() === '1,1', `gespeichert: ${seiten.length} Seiten, Unterschriften ${bilder.join('/')}`);
    } else pruefe(false, 'Bericht nicht gespeichert');
    // Unterschrift entfernen: Nachweise werden neu berechnet
    await page.click('#tab-unterschriften');
    await page.click('.u-zeile >> nth=0 >> button');
    await page.waitForTimeout(500);
    namenU = await page.$$eval('.u-zeile .name', (xs) => xs.map((x) => x.textContent));
    m = await page.evaluate(() => window.__mock);
    pruefe(namenU.join('|') === 'Schulbegleiter Max' && JSON.parse(m.unterschriftenDatei).unterschriften.length === 1, 'Unterschrift entfernt und gespeichert');
    await page.click('#tab-nachweise');
    await page.click('.zeile >> nth=1');
    detail = await page.textContent('#detail-kopf');
    pruefe(detail.includes('Keine Unterschrift für Fachkraft, Ole hinterlegt') && (await page.textContent('#status')).includes('1 ohne hinterlegte Unterschrift'), 'fehlende Unterschrift wird genannt');
    zx = await zeilen(page);
    pruefe(!zx.some((z) => z.includes('Gespeichert')) && !(await page.isDisabled('#btn-speichern')), 'geänderte Datei kann wieder gespeichert werden');
    // neu starten: Unterschriften kommen aus der Datei
    const dateiU = m.unterschriftenDatei;
    const page2 = await ctx.newPage();
    await page2.addInitScript(mock, { dateien: DATEIEN, ordner: ORDNER });
    await page2.addInitScript((t) => { window.__mock.unterschriftenDatei = t; }, dateiU);
    await page2.goto('http://localhost:8766/');
    await page2.waitForTimeout(800);
    pruefe((await page2.textContent('#anz-unterschriften')) === '1', 'nach dem Neustart: Unterschrift wieder da');
    await page2.close();
    await page.click('#btn-leeren');

    // schmales Fenster
    await page.setViewportSize({ width: 820, height: 560 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(OUT, `${schema}-8-klein.png`) });
    const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    pruefe(ueberlauf <= 0, 'kein waagerechter Überlauf bei 820 px');

    if (logs.length) { console.log('KONSOLE:\n' + logs.join('\n')); }
    pruefe(!logs.some((l) => l.startsWith('PAGEERROR')), 'keine Skriptfehler');
    await ctx.close();
  }
  await browser.close();
  server.close();
  console.log(fehler ? `\n${fehler} Fehler` : '\nalles in Ordnung');
  process.exit(fehler ? 1 : 0);
})();
