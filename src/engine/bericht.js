// Auswertungen der Zeitnachweise als PDF (A4):
// - je Mitarbeiter und Monat: Ergebnis fuer das Stundenkonto in Kilanka, Berechnung je Klient, alle Eintraege
// - Liste aller Mitarbeiter: nur die Werte fuer die Buchungen, ohne Einzelaufstellung
import { PDict, PName } from './core.js';
import { DE, standortById } from './nachweis.js';
import { regelZeitnachweis } from './zeitnachweis.js';
import { BERICHT_SCHRIFTEN } from './berichtSchrift.js';
import { NeuePdf, Schrift, Zeichnung, pdfText, pdfDatum } from './pdfneu.js';

const SEITE = { b: 595.28, h: 841.89 };
const L = 56;
const BREITE = SEITE.b - 2 * L;
const KOPFZEILE = 38; // Grundlinie der Kopfzeile (auf jeder Seite)
const OBEN = 72; // Beginn des Inhalts
const UNTEN = SEITE.h - 66; // unterste Linie fuer Inhalt
const FUSS = SEITE.h - 36; // Grundlinie der Fusszeile

const F = {
  text: [29, 29, 31],
  leise: [110, 110, 115],
  blass: [146, 146, 152],
  linie: [228, 228, 232],
  linieKopf: [196, 196, 202],
  linieSumme: [120, 120, 126],
  flaeche: [244, 244, 246],
};
// Tabellen: Schrift, Zeilenabstand, Innenabstand oben/unten, Kopf (Groesse, Hoehe, Sperrung), Spaltenabstand,
// Ueberstand von Kopfband und Linien links und rechts
const TAB = { groesse: 8.6, zeile: 11.2, rand: 4.4, kopf: 6.8, kopfHoehe: 18, sperrung: 0.45, abstand: 10, ueber: 6 };
const WOCHENTAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const pad = (n) => String(n).padStart(2, '0');
const anzahl = (n, eins, mehr) => `${n} ${n === 1 ? eins : mehr}`;

/** Stunden (Dezimalzahl) -> „5,42“ */
const stundenText = (h) => DE.format(Math.round(h * 100));
const wochentag = (t) => WOCHENTAGE[(((t.ordinal + 4) % 7) + 7) % 7];
const zeitText = (s) => String(s || '').replace(/\s*-\s*/g, '–');

// Buchstaben, die sich nicht in Grundbuchstabe + Akzent zerlegen lassen, und Kyrillisch
const UMSCHRIFT = {
  Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ð: 'D', ð: 'd',
  Ø: 'O', ø: 'o', Æ: 'Ae', æ: 'ae', Œ: 'Oe', œ: 'oe', ı: 'i', Þ: 'Th', þ: 'th', Ħ: 'H', ħ: 'h',
  Ё: 'Yo', ё: 'yo', Є: 'Ye', є: 'ye', І: 'I', і: 'i', Ї: 'Yi', ї: 'yi', Ґ: 'G', ґ: 'g',
};
'A B V G D E Zh Z I Y K L M N O P R S T U F Kh Ts Ch Sh Shch - Y - E Yu Ya'.split(' ').forEach((l, i) => {
  const gross = String.fromCharCode(0x410 + i); // А bis Я
  UMSCHRIFT[gross] = l === '-' ? '' : l;
  UMSCHRIFT[gross.toLowerCase()] = l === '-' ? '' : l.toLowerCase();
});

/** Dateiname ohne Umlaute und Sonderzeichen: „Indirekte_Zeit_Mueller_Anna_2026-09.pdf“ */
export function berichtDateiname(mitarbeiter, monat) {
  const name = [...String(mitarbeiter || '').normalize('NFC')].map((c) => UMSCHRIFT[c] ?? c).join('')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return `Indirekte_Zeit_${name || 'Mitarbeiter'}_${monat}.pdf`;
}

// ---------------------------------------------------------------- Satz

/** Text in Zeilen umbrechen, die hoechstens `breite` pt lang sind */
function umbrechen(schrift, groesse, text, breite) {
  const zeilen = [];
  for (const roh of String(text ?? '').trim().split(/\r\n|\r|\n/)) {
    // Zahl und Einheit nicht trennen
    const absatz = roh.replace(/(\d) (?=Std\.|Min\.|%|Uhr)/g, '$1\u00a0').replace(/\bz\. B\./g, 'z.\u00a0B.');
    const woerter = schrift.vorbereiten(absatz).split(' ').filter(Boolean);
    if (!woerter.length) continue;
    let zeile = '';
    for (const wort of woerter) {
      const mit = zeile ? `${zeile} ${wort}` : wort;
      if (schrift.breite(mit, groesse) <= breite) { zeile = mit; continue; }
      if (zeile) zeilen.push(zeile);
      zeile = '';
      if (schrift.breite(wort, groesse) <= breite) { zeile = wort; continue; }
      for (const c of wort) { // ueberlanges Wort zeichenweise trennen
        if (zeile && schrift.breite(zeile + c, groesse) > breite) { zeilen.push(zeile); zeile = c; } else zeile += c;
      }
    }
    if (zeile) zeilen.push(zeile);
  }
  return zeilen.length ? zeilen : [''];
}

/** Text so kuerzen, dass er hoechstens `breite` pt lang ist (mit „…“) */
function kuerzen(schrift, text, groesse, breite) {
  let t = String(text);
  if (schrift.breite(t, groesse) <= breite) return t;
  while (t.length > 1 && schrift.breite(t + ' …', groesse) > breite) t = t.slice(0, -1);
  return t.trimEnd() + ' …';
}

class Satz {
  /** @param kopfzeile { links, rechts }: steht oben auf jeder Seite */
  constructor(kopfzeile) {
    this.normal = new Schrift(BERICHT_SCHRIFTEN.normal, 'F1');
    this.fett = new Schrift(BERICHT_SCHRIFTEN.fett, 'F2');
    this.kopfzeile = kopfzeile;
    this.seiten = [];
    this.tabellenKopf = null; // wird auf jeder neuen Seite wiederholt
    this.neueSeite();
  }
  neueSeite() {
    this.z = new Zeichnung(SEITE.b, SEITE.h);
    this.seiten.push(this.z);
    if (this.kopfzeile) {
      const b = this.text(L, KOPFZEILE, this.kopfzeile.links, { fett: true, groesse: 7.2, farbe: F.leise, sperrung: 0.7 });
      const rechts = kuerzen(this.normal, this.kopfzeile.rechts, 7.5, BREITE - b - 24);
      this.text(L + BREITE, KOPFZEILE, rechts, { groesse: 7.5, farbe: F.leise, rechts: true });
      this.z.linie(L, KOPFZEILE + 9, L + BREITE, KOPFZEILE + 9, F.linie, 0.5);
    }
    this.y = OBEN;
    if (this.tabellenKopf) this.tabellenKopf();
  }
  passt(h) { return this.y + h <= UNTEN; }
  platz(h) { if (!this.passt(h)) this.neueSeite(); }

  text(x, y, text, { fett = false, groesse = 9, farbe = F.text, rechts = false, sperrung = 0 } = {}) {
    const s = fett ? this.fett : this.normal;
    const b = s.breite(text, groesse, sperrung);
    this.z.text(s, groesse, rechts ? x - b : x, y, text, farbe, sperrung);
    return b;
  }

  /** Absatz mit Umbruch ab der aktuellen Position, gibt die Hoehe zurueck */
  absatz(x, breite, text, { fett = false, groesse = 9, zeile = 12, farbe = F.text } = {}) {
    const s = fett ? this.fett : this.normal;
    const zeilen = umbrechen(s, groesse, text, breite);
    for (const z of zeilen) {
      this.platz(zeile);
      this.text(x, this.y + groesse * 0.76, z, { fett, groesse, farbe });
      this.y += zeile;
    }
  }

  ueberschrift(text, folgeHoehe) {
    const h = 24 + 17;
    if (!this.passt(h + folgeHoehe)) this.neueSeite();
    else this.y += 24;
    this.text(L, this.y + 11 * 0.76, text, { fett: true, groesse: 11 });
    this.y += 17;
  }

  // ---------------------------------------------------------- Tabellen
  spalten(def, zeilen = []) {
    def = def.map((c, i) => {
      if (!c.auto) return c;
      const schrift = c.fett ? this.fett : this.normal;
      let b = this.fett.breite(String(c.titel).toUpperCase(), TAB.kopf, TAB.sperrung);
      for (const z of zeilen) if (!z.summe && z.zellen[i]) b = Math.max(b, schrift.breite(z.zellen[i], TAB.groesse));
      return { ...c, breite: Math.min(Math.max(Math.ceil(b) + 1, c.auto[0]), c.auto[1]) };
    });
    const restBreite = (d) => BREITE - d.reduce((s, c) => s + (c.breite || 0), 0) - TAB.abstand * (d.length - 1);
    // flexible Spalten behalten ihre Mindestbreite: Spalten mit Breite nach Inhalt werden dafuer schmaler
    const mindestens = def.reduce((s, c) => s + (c.breite ? 0 : c.min || 0), 0);
    const fehlt = mindestens - restBreite(def);
    if (fehlt > 0) {
      const spiel = def.reduce((s, c) => s + (c.auto ? c.breite - c.auto[0] : 0), 0);
      const anteil = spiel > 0 ? Math.min(1, fehlt / spiel) : 0;
      def = def.map((c) => (c.auto ? { ...c, breite: c.breite - (c.breite - c.auto[0]) * anteil } : c));
    }
    const flex = def.reduce((s, c) => s + (c.breite ? 0 : c.flex || 1), 0);
    const rest = restBreite(def);
    let x = L;
    return def.map((c) => {
      const b = c.breite || (rest * (c.flex || 1)) / flex;
      const s = { ...c, x, b };
      x += b + TAB.abstand;
      return s;
    });
  }

  /** Breite der Zelle i; folgende Zellen mit null gehoeren dazu */
  zellBreite(spalten, zeile, i) {
    let j = i;
    while (j + 1 < spalten.length && zeile.zellen[j + 1] === null) j++;
    return spalten[j].x + spalten[j].b - spalten[i].x;
  }

  zeileMessen(spalten, zeile) {
    const inhalt = spalten.map((sp, i) => {
      if (zeile.zellen[i] === null) return [];
      const s = zeile.fett || sp.fett ? this.fett : this.normal;
      const z = umbrechen(s, TAB.groesse, zeile.zellen[i] ?? '', this.zellBreite(spalten, zeile, i));
      return z.length > 30 ? [...z.slice(0, 29), `${z[29]} …`] : z;
    });
    const n = Math.max(...inhalt.map((x) => x.length));
    return { inhalt, h: 2 * TAB.rand + TAB.groesse * 0.98 + (n - 1) * TAB.zeile };
  }

  kopfZeichnen(spalten) {
    const h = TAB.kopfHoehe;
    this.z.flaeche(L - TAB.ueber, this.y, BREITE + 2 * TAB.ueber, h, F.flaeche, 2);
    const grund = this.y + h / 2 + TAB.kopf * 0.36;
    for (const sp of spalten) {
      if (!sp.titel) continue;
      this.text(sp.rechts ? sp.x + sp.b : sp.x, grund, String(sp.titel).toUpperCase(),
        { fett: true, groesse: TAB.kopf, farbe: F.leise, rechts: sp.rechts, sperrung: TAB.sperrung });
    }
    this.y += h;
  }

  /**
   * @param def Spalten: { titel, breite | flex (min) | auto: [min, max], rechts, leise, fett }
   * @param zeilen { zellen: string[], fett, leise, summe, linie }
   * @param titel Ueberschrift (bleibt mit Tabellenkopf und den ersten Zeilen zusammen)
   */
  tabelle(def, zeilen, titel) {
    const spalten = this.spalten(def, zeilen);
    const gemessen = zeilen.map((z) => ({ z, ...this.zeileMessen(spalten, z) }));
    const anfang = TAB.kopfHoehe + gemessen.slice(0, 2).reduce((s, g) => s + g.h, 0);
    if (titel) this.ueberschrift(titel, anfang);
    else this.platz(anfang);
    this.kopfZeichnen(spalten);
    this.tabellenKopf = () => this.kopfZeichnen(spalten);
    gemessen.forEach((g, i) => {
      // Summenzeilen nicht allein auf eine neue Seite
      let bedarf = g.h;
      for (let k = i + 1; k < gemessen.length && gemessen[k].z.summe && !g.z.summe; k++) bedarf += gemessen[k].h;
      this.platz(bedarf);
      const { z } = g;
      const oben = this.y;
      if (z.summe && z.linie !== false) this.z.linie(L - TAB.ueber, oben, L + BREITE + TAB.ueber, oben, F.linieSumme, 0.6);
      const farbe = z.leise ? F.blass : F.text;
      g.inhalt.forEach((zeilenText, s) => {
        const sp = spalten[s];
        zeilenText.forEach((t, k) => {
          const grund = oben + TAB.rand + TAB.groesse * 0.76 + k * TAB.zeile;
          this.text(sp.rechts ? sp.x + sp.b : sp.x, grund, t, { fett: z.fett || sp.fett, groesse: TAB.groesse, farbe: sp.leise && !z.fett ? F.leise : farbe, rechts: sp.rechts });
        });
      });
      this.y += g.h;
      const naechste = gemessen[i + 1];
      if (naechste && !naechste.z.summe) this.z.linie(L - TAB.ueber, this.y, L + BREITE + TAB.ueber, this.y, F.linie, 0.35);
    });
    this.tabellenKopf = null;
  }
}

// ---------------------------------------------------------------- Bausteine

/** Titel (gross) und Untertitel oben auf der ersten Seite */
function titelZeichnen(satz, titel, untertitel) {
  for (const z of umbrechen(satz.fett, 22, titel, BREITE)) {
    satz.text(L, satz.y + 22 * 0.76, z, { fett: true, groesse: 22 });
    satz.y += 26;
  }
  satz.y += 1;
  satz.absatz(L, BREITE, untertitel, { groesse: 10, zeile: 13, farbe: F.leise });
}

/**
 * Ergebnis grau hinterlegt: links der Wert gross, rechts die Angaben fuer die Buchung in Kilanka.
 * @param o { label, wert, wie, titel, pfad, zeilen: [[Bezeichnung, Wert]] | hinweis }
 */
function ergebnisZeichnen(satz, o) {
  const { normal, fett } = satz;
  const box = { x: L, y: satz.y + 16, b: BREITE, rand: 16 };
  const linksB = 200;
  const rechtsX = box.x + box.rand + linksB + 24;
  const rechtsB = box.x + box.b - box.rand - rechtsX;
  const wertX = rechtsX + 74;
  const wie = umbrechen(normal, 8.5, o.wie, linksB);
  const titel = umbrechen(fett, 9, o.titel, rechtsB);
  const pfad = umbrechen(normal, 8, o.pfad, rechtsB);
  const zeilen = (o.zeilen || []).map(([k, v]) => [k, umbrechen(fett, 9, v, rechtsX + rechtsB - wertX)]);
  const hinweis = o.hinweis ? umbrechen(normal, 8.5, o.hinweis, rechtsB) : [];
  const linksH = 60 + wie.length * 11;
  const rechtsH = 12 * titel.length + 7 + 10.5 * pfad.length + 6 + zeilen.reduce((s, [, z]) => s + 12 * z.length + 2, 0) + 11 * hinweis.length + 8;
  box.h = Math.max(linksH, rechtsH) + box.rand;
  satz.z.flaeche(box.x, box.y, box.b, box.h, F.flaeche, 5);
  const y0 = box.y + box.rand;
  const lx = box.x + box.rand;
  satz.text(lx, y0 + 7, o.label, { groesse: 8.5, farbe: F.leise });
  satz.text(lx, y0 + 37, o.wert, { fett: true, groesse: 26 });
  wie.forEach((t, i) => satz.text(lx, y0 + 56 + i * 11, t, { groesse: 8.5, farbe: F.leise }));
  titel.forEach((t, i) => satz.text(rechtsX, y0 + 7 + i * 12, t, { fett: true, groesse: 9 }));
  let y = y0 + 7 + 12 * titel.length;
  for (const t of pfad) { satz.text(rechtsX, y + 6, t, { groesse: 8, farbe: F.leise }); y += 10.5; }
  y += 6;
  for (const [k, z] of zeilen) {
    satz.text(rechtsX, y + 7, k, { groesse: 8.5, farbe: F.leise });
    z.forEach((t, n) => satz.text(wertX, y + 7 + n * 12, t, { fett: true, groesse: 9 }));
    y += 12 * z.length + 2;
  }
  for (const t of hinweis) { satz.text(rechtsX, y + 7, t, { groesse: 8.5, farbe: F.leise }); y += 11; }
  satz.y = box.y + box.h + 16;
}

/** Angaben untereinander: Bezeichnung links (grau), Wert daneben */
function angabenZeichnen(satz, angaben) {
  const labelB = 86;
  for (const [k, v] of angaben) {
    const zeilen = umbrechen(satz.normal, 9, v, BREITE - labelB);
    satz.platz(zeilen.length * 12 + 3);
    satz.text(L, satz.y + 9 * 0.76, k, { groesse: 8.5, farbe: F.leise });
    zeilen.forEach((t, i) => satz.text(L + labelB, satz.y + 9 * 0.76 + i * 12, t, { groesse: 9 }));
    satz.y += zeilen.length * 12 + 3;
  }
}

const erstelltText = (d, programm) => `Erstellt am ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} um ${pad(d.getHours())}:${pad(d.getMinutes())} Uhr mit ${programm}`;
const regelText = (st) => `${st.name}: ${regelZeitnachweis(st.id)} Einträge ohne Klient (z. B. Krank, Termine) zählen nicht.`;

/** Fusszeile auf jeder Seite: links der Text (wenn noetig gekuerzt), rechts „Seite x von y“ */
function fusszeilenZeichnen(satz, text) {
  satz.seiten.forEach((z, i) => {
    satz.z = z;
    const rechts = `Seite ${i + 1} von ${satz.seiten.length}`;
    const links = kuerzen(satz.normal, text, 7.5, BREITE - satz.normal.breite(rechts, 7.5) - 20);
    satz.text(L, FUSS, links, { groesse: 7.5, farbe: F.leise });
    satz.text(L + BREITE, FUSS, rechts, { groesse: 7.5, farbe: F.leise, rechts: true });
  });
}

/** Seiten, Schriften (nur benutzte Zeichen) und Metadaten zur PDF-Datei zusammensetzen */
function pdfBauen(satz, { titel, betreff, programm, erstellt }) {
  const pdf = new NeuePdf();
  const katalog = pdf.reservieren();
  const seitenBaum = pdf.reservieren();
  const f1 = pdf.reservieren();
  const f2 = pdf.reservieren();
  const ressourcen = new PDict([['Font', new PDict([['F1', f1], ['F2', f2]])]]);
  const kinder = satz.seiten.map((z) => {
    const inhalt = pdf.stream(z.inhalt());
    return pdf.add(new PDict([
      ['Type', new PName('Page')], ['Parent', seitenBaum], ['MediaBox', [0, 0, SEITE.b, SEITE.h]],
      ['Resources', ressourcen], ['Contents', inhalt],
    ]));
  });
  satz.normal.einbetten(pdf, f1);
  satz.fett.einbetten(pdf, f2);
  pdf.setzen(seitenBaum, new PDict([['Type', new PName('Pages')], ['Kids', kinder], ['Count', kinder.length]]));
  pdf.setzen(katalog, new PDict([
    ['Type', new PName('Catalog')], ['Pages', seitenBaum], ['Lang', pdfText('de-DE')],
    ['ViewerPreferences', new PDict([['DisplayDocTitle', true]])],
  ]));
  const datum = pdfText(pdfDatum(erstellt));
  const info = pdf.add(new PDict([
    ['Title', pdfText(titel)], ['Subject', pdfText(betreff)],
    ['Creator', pdfText(programm)], ['Producer', pdfText(programm)],
    ['CreationDate', datum], ['ModDate', datum],
  ]));
  return pdf.bauen(katalog, info);
}

// ---------------------------------------------------------------- Auswertung je Mitarbeiter

/**
 * @param {object} e
 * @param {string} e.mitarbeiter
 * @param {string} e.monatText      „September 2026“
 * @param {string} e.stichtag       „30.09.2026“
 * @param {number} e.indirekt       Buchungswert in Hundertstel-Stunden
 * @param {{dateiname: string, zeitnachweis: object, ergebnis: object}[]} e.teile  gelesene und berechnete Zeitnachweise
 * @param {string} e.standortId
 * @param {Date} [e.erstellt]
 * @param {string} [e.programm]     „Indirekte Zeit 1.7.0“
 * @returns {Uint8Array} PDF
 */
export function erstelleBericht(e) {
  const st = standortById(e.standortId);
  const erstellt = e.erstellt || new Date();
  const programm = e.programm || 'Indirekte Zeit';
  const mitarbeiter = e.mitarbeiter || 'Ohne Angabe im Zeitnachweis';
  const satz = new Satz({ links: 'INDIREKTE ZEIT · AUSWERTUNG ZEITNACHWEIS', rechts: `${mitarbeiter} · ${e.monatText}` });
  const teile = e.teile;
  const mehrere = teile.length > 1;
  const zeitraeume = teile.map((t) => `${t.zeitnachweis.von} – ${t.zeitnachweis.bis}`);

  titelZeichnen(satz, mitarbeiter, `${e.monatText} · Zeitnachweis ${zeitraeume.join(', ')} · Standort ${st.name}`);

  // ------------------------------------------------------------ Ergebnis (grau hinterlegt)
  const alle = teile.flatMap((t) => t.zeitnachweis.eintraege);
  const mitKlient = teile.reduce((s, t) => s + t.ergebnis.eintraegeMitKlient, 0);
  let wie;
  if (st.id === 'segeberg') wie = `${anzahl(mitKlient, 'Eintrag', 'Einträge')} mit Klient × 12 Min.`;
  else {
    const kappung = teile.length === 1 ? teile[0].ergebnis.kappung : null;
    if (kappung) wie = `Obergrenze für den Mitarbeiter (${kappung.text})`;
    else if (teile.some((t) => t.ergebnis.kappung || t.ergebnis.klienten.some((k) => k.gekappt))) wie = '20 % der Stunden je Klient, mit Obergrenze';
    else wie = '20 % der Stunden je Klient'; // je Klient gerundet, siehe Tabelle
  }
  ergebnisZeichnen(satz, {
    label: 'Indirekte Zeit', wert: `${DE.format(e.indirekt)} Std.`, wie,
    titel: 'In Kilanka als manuelle Buchung eintragen', pfad: 'Mitarbeiter → Konten → Stundenkonto → Plus oben rechts',
    zeilen: [['Stichtag', e.stichtag || ''], ['Buchungswert', DE.format(e.indirekt)], ['Bemerkung', `Indirekte Zeit ${e.monatText}`]],
  });

  // ------------------------------------------------------------ Grundlage
  const ohneKlient = teile.reduce((s, t) => s + t.ergebnis.ohneKlient, 0);
  const ohneStunden = alle.length - mitKlient - ohneKlient;
  let eintraegeText = `${alle.length} im Zeitraum, davon ${mitKlient} mit Klient${ohneKlient ? ` und ${ohneKlient} ohne Klient` : ''}`;
  if (ohneStunden) eintraegeText += `; ${ohneStunden === 1 ? 'einer' : ohneStunden} mit Klient, aber ohne Stunden`;
  const angaben = [
    ['Regel', regelText(st)],
    ['Einträge', eintraegeText],
    [mehrere ? 'Zeitnachweise' : 'Zeitnachweis', teile.map((t) => t.dateiname).join('\n')],
  ];
  const unterschriften = [...new Set(teile.map((t) => t.zeitnachweis.unterschrift).filter(Boolean))];
  if (unterschriften.length) angaben.push(['Unterschrift', unterschriften.join('\n')]);
  angabenZeichnen(satz, angaben);

  // ------------------------------------------------------------ je Zeitnachweis: Berechnung und Eintraege
  teile.forEach((t, nr) => {
    const zn = t.zeitnachweis;
    const r = t.ergebnis;
    const zusatz = mehrere ? ` – ${zeitraeume[nr]}` : '';

    // Berechnung je Klient
    const kDef = [
      { titel: 'Klient', auto: [110, 170] },
      { titel: 'Einträge', breite: 40, rechts: true },
      { titel: 'Stunden', breite: 44, rechts: true },
      { titel: 'Berechnung', flex: 1, min: 120, leise: true },
      { titel: 'Indirekt', breite: 44, rechts: true },
    ];
    if (!r.klienten.length) {
      satz.ueberschrift(`Berechnung je Klient${zusatz}`, 12);
      satz.absatz(L, BREITE, 'Keine Einträge mit Klient – es gibt keine indirekte Zeit.', { farbe: F.leise });
    } else {
      const zeilen = r.klienten.map((k) => ({ zellen: [k.name, String(k.eintraege), DE.format(k.direkt), k.formel, DE.format(k.indirekt)] }));
      const summe = r.klienten.reduce((s, k) => s + k.indirekt, 0);
      if (r.kappung) {
        zeilen.push({ summe: true, zellen: ['Summe', String(r.eintraegeMitKlient), DE.format(r.direkt), '', DE.format(summe)] });
        zeilen.push({ summe: true, linie: false, fett: true, zellen: ['Obergrenze für den Mitarbeiter', '', '', `höchstens ${DE.format(r.kappung.grenze)} Std. (${r.kappung.text})`, DE.format(r.indirekt)] });
      } else {
        zeilen.push({ summe: true, fett: true, zellen: ['Summe', String(r.eintraegeMitKlient), DE.format(r.direkt), '', DE.format(r.indirekt)] });
      }
      satz.tabelle(kDef, zeilen, `Berechnung je Klient${zusatz}`);
    }

    // alle Eintraege
    const mitNacht = zn.eintraege.some((x) => x.nacht);
    const mitPause = zn.eintraege.some((x) => x.pause);
    const eDef = [
      { titel: 'Datum', auto: [54, 70] },
      { titel: 'Arbeitszeit', auto: [44, 70] },
      ...(mitNacht ? [{ titel: 'Nacht', auto: [24, 40], rechts: true }] : []),
      ...(mitPause ? [{ titel: 'Pause', auto: [24, 40], rechts: true }] : []),
      { titel: 'Stunden', auto: [32, 44], rechts: true },
      { titel: 'Klient', auto: [60, 125] },
      { titel: 'Kommentar', flex: 1, min: 120 },
    ];
    let summeStunden = 0;
    let grau = 0;
    let ohneStd = 0;
    const zeilen = zn.eintraege.map((x) => {
      summeStunden += x.stunden || 0;
      const zaehlt = !!x.klient && x.minuten > 0;
      if (!zaehlt) grau++;
      if (x.klient && !(x.minuten > 0)) ohneStd++;
      return {
        leise: !zaehlt,
        zellen: [
          `${wochentag(x.tag)} ${x.tag}`, zeitText(x.arbeitszeit),
          ...(mitNacht ? [x.nacht] : []), ...(mitPause ? [x.pause] : []),
          stundenText(x.stunden || 0), x.klient || '–', x.kommentar,
        ],
      };
    });
    const summe = eDef.map(() => '');
    summe[0] = 'Summe';
    summe[eDef.length - 3] = stundenText(summeStunden);
    summe[eDef.length - 2] = `davon ${DE.format(r.direkt)} mit Klient`;
    summe[eDef.length - 1] = null; // reicht in die Spalte Kommentar
    zeilen.push({ summe: true, fett: true, zellen: summe });
    satz.tabelle(eDef, zeilen, `Einträge im Zeitraum${zusatz}`);
    if (grau) {
      satz.y += 6;
      satz.absatz(L, BREITE, `Grau: Einträge ohne Klient${ohneStd ? ' oder ohne Stunden' : ''} – sie zählen nicht zur indirekten Zeit.`, { groesse: 8, zeile: 10.5, farbe: F.leise });
    }
  });

  fusszeilenZeichnen(satz, erstelltText(erstellt, programm));
  return pdfBauen(satz, {
    titel: `Indirekte Zeit – ${mitarbeiter} – ${e.monatText}`,
    betreff: `Auswertung Zeitnachweis ${zeitraeume.join(', ')}, Standort ${st.name}`,
    programm, erstellt,
  });
}

// ---------------------------------------------------------------- Liste aller Mitarbeiter

const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** „01.–30.09.2026“, „15.09.–14.10.2026“ oder „15.12.2026–14.01.2027“ */
export function zeitraumKurz(von, bis) {
  if (von.year !== bis.year) return `${von}–${bis}`;
  if (von.month !== bis.month) return `${pad(von.day)}.${pad(von.month)}.–${bis}`;
  if (von.day === bis.day) return String(bis);
  return `${pad(von.day)}.–${bis}`;
}

/** Monate („2026-09“) als Text: „September 2026“, „September bis November 2026“ */
function monateText(monate) {
  const m = [...new Set(monate)].sort();
  const teil = (k) => ({ jahr: k.slice(0, 4), name: MONATE[Number(k.slice(5, 7)) - 1] || k });
  const a = teil(m[0]);
  const b = teil(m[m.length - 1]);
  if (m.length === 1) return `${a.name} ${a.jahr}`;
  return a.jahr === b.jahr ? `${a.name} bis ${b.name} ${b.jahr}` : `${a.name} ${a.jahr} bis ${b.name} ${b.jahr}`;
}

function monateSchluessel(monate) {
  const m = [...new Set(monate)].sort();
  return m.length === 1 ? m[0] : `${m[0]}_bis_${m[m.length - 1]}`;
}
/** „Indirekte_Zeit_Liste_2026-09.pdf“ */
export const listeDateiname = (monate) => `Indirekte_Zeit_Liste_${monateSchluessel(monate)}.pdf`;
/** „Indirekte_Zeit_Auswertungen_2026-09.zip“ */
export const sammlungDateiname = (monate) => `Indirekte_Zeit_Auswertungen_${monateSchluessel(monate)}.zip`;

/**
 * Eine PDF mit allen Mitarbeitern: je Mitarbeiter und Monat eine Zeile mit den Werten fuer die Buchung
 * in Kilanka, ohne Berechnung und Einzelaufstellung.
 * @param {object} e
 * @param {{mitarbeiter: string, monat: string, monatText: string, stichtag: string, indirekt: number,
 *   zeitraeume: {von: object, bis: object}[]}[]} e.zeilen   monat als „2026-09“
 * @param {number} e.zeitnachweise  Anzahl der Zeitnachweise (Dateien)
 * @param {string} e.standortId
 * @param {Date} [e.erstellt]
 * @param {string} [e.programm]
 * @returns {Uint8Array} PDF
 */
export function erstelleListe(e) {
  const st = standortById(e.standortId);
  const erstellt = e.erstellt || new Date();
  const programm = e.programm || 'Indirekte Zeit';
  const monate = monateText(e.zeilen.map((z) => z.monat));
  const satz = new Satz({ links: 'INDIREKTE ZEIT · LISTE ALLER MITARBEITER', rechts: `${monate} · Standort ${st.name}` });
  const personen = new Set(e.zeilen.map((z) => z.mitarbeiter)).size;
  const summe = e.zeilen.reduce((s, z) => s + z.indirekt, 0);

  titelZeichnen(satz, monate, `Liste aller Mitarbeiter · Standort ${st.name}`);
  ergebnisZeichnen(satz, {
    label: 'Indirekte Zeit zusammen', wert: `${DE.format(summe)} Std.`,
    wie: `${personen} Mitarbeiter · ${anzahl(e.zeitnachweise, 'Zeitnachweis', 'Zeitnachweise')}`,
    titel: 'In Kilanka je Mitarbeiter als manuelle Buchung eintragen', pfad: 'Mitarbeiter → Konten → Stundenkonto → Plus oben rechts',
    hinweis: 'Stichtag, Buchungswert und Bemerkung stehen in der Liste.',
  });

  const def = [
    { titel: 'Mitarbeiter', auto: [110, 175] },
    { titel: 'Zeitraum', auto: [56, 130] },
    { titel: 'Stichtag', auto: [48, 62] },
    { titel: 'Bemerkung', flex: 1, min: 130 },
    { titel: 'Buchungswert', auto: [52, 70], rechts: true, fett: true },
  ];
  const zeilen = e.zeilen.map((z) => ({
    zellen: [
      z.mitarbeiter || 'Ohne Angabe im Zeitnachweis',
      z.zeitraeume.map((t) => zeitraumKurz(t.von, t.bis)).join(', '),
      z.stichtag || '',
      `Indirekte Zeit ${z.monatText}`,
      DE.format(z.indirekt),
    ],
  }));
  zeilen.push({ summe: true, fett: true, zellen: ['Summe', '', '', '', DE.format(summe)] });
  satz.tabelle(def, zeilen, 'Buchungen je Mitarbeiter');

  // Grundlage unter der Liste
  satz.y += 20;
  angabenZeichnen(satz, [
    ['Regel', regelText(st)],
    ['Grundlage', `${anzahl(e.zeitnachweise, 'Zeitnachweis', 'Zeitnachweise')} (Excel) aus Kilanka`],
  ]);

  fusszeilenZeichnen(satz, erstelltText(erstellt, programm));
  return pdfBauen(satz, {
    titel: `Indirekte Zeit – alle Mitarbeiter – ${monate}`,
    betreff: `Buchungen aus ${anzahl(e.zeitnachweise, 'Zeitnachweis', 'Zeitnachweisen')}, Standort ${st.name}`,
    programm, erstellt,
  });
}
