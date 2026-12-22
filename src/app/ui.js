// Oberflaeche von „Indirekte Zeit“ – gemeinsam fuer die Desktop-App und die Testversion im Browser.
// Plattformabhaengiges (Dateien oeffnen/speichern, Updates) kommt ueber das Objekt `p`.
import { unzipSync, zipSync } from 'fflate';
import { verarbeite, auswahlFuer, STANDORTE, standortById, DE, Tag, pinnebergGrenze } from '../engine/nachweis.js';
import { leseZeitnachweis, berechneZeitnachweis } from '../engine/zeitnachweis.js';
import { erstelleBericht, erstelleListe, berichtDateiname, listeDateiname, sammlungDateiname } from '../engine/bericht.js';
import { istBericht } from '../engine/pdfneu.js';
import { namensTeile, namensSchluessel, anzeigeName, gleichesKind } from '../engine/namen.js';
import { fachkraftMerken } from '../engine/fachkraft.js';
import { stundenMerken, gehoertZu } from '../engine/abwesenheit.js';
import { unterschriftenAlsText, unterschriftenAusText, gemerktesAusText } from '../engine/unterschrift.js';
import { unterschriftAusBild, vorschauUrl, nameAusDatei } from './bild.js';

export const SUFFIX = '_ergaenzt';

const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
const pause = () => new Promise((r) => setTimeout(r, 0));
const speicher = {
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* egal */ } },
};
const anzahl = (n, eins, mehr) => `${n} ${n === 1 ? eins : mehr}`;
const pad = (n) => String(n).padStart(2, '0');
const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** letztes Datum im Zeitraum („01.10.2026 - 31.10.2026“ -> 31.10.2026) */
function endeDatum(zeitraum) {
  const alle = [...String(zeitraum || '').matchAll(/(\d{1,2})\.(\d{1,2})\.(\d{4})/g)];
  if (!alle.length) return null;
  const [, t, m, j] = alle[alle.length - 1];
  const tag = +t, monat = +m, jahr = +j;
  if (monat < 1 || monat > 12) return null;
  return { tag, monat, jahr, wert: jahr * 10000 + monat * 100 + tag, text: `${pad(tag)}.${pad(monat)}.${jahr}` };
}

/**
 * Indirekte Stunden je Mitarbeiter (betreuende Fachkraft laut Nachweis) und Monat –
 * fuer die manuelle Buchung im Stundenkonto in Kilanka.
 */
export function mitarbeiterGruppen(dateien, standortId) {
  const gruppen = new Map();
  const gesehen = new Map(); // gleicher Nachweis in mehreren Dateien (z. B. Original und _ergaenzt) nur einmal zaehlen
  for (const d of dateien) {
    for (const n of d.ergebnis.nachweise) {
      if (n.indirekt === null || n.indirekt === undefined || auswahlOffen(n)) continue;
      const ende = endeDatum(n.zeitraum);
      const fachkraft = (n.fachkraft || '').replace(/\s+/g, ' ').trim() || 'Ohne Angabe im Nachweis';
      const monat = ende ? `${ende.jahr}-${pad(ende.monat)}` : '?';
      const key = `${fachkraft}|${monat}`;
      let g = gruppen.get(key);
      if (!g) {
        g = {
          key, fachkraft, monatText: ende ? `${MONATE[ende.monat - 1]} ${ende.jahr}` : 'Zeitraum unbekannt',
          stichtag: null, stichtagWert: 0, direkt: 0, indirekt: 0, gesamt: 0, nachweise: [], doppelt: [],
        };
        gruppen.set(key, g);
      }
      const kennung = [fachkraft, n.name, n.zeitraum, n.zeilen, n.anzahlTage].join('|');
      if (gesehen.has(kennung)) {
        g.doppelt.push({ d, n, wie: gesehen.get(kennung) });
        continue;
      }
      gesehen.set(kennung, d.name);
      g.direkt += n.direkt || 0;
      g.indirekt += n.indirekt;
      g.gesamt += n.gesamt || 0;
      g.nachweise.push({ d, n });
      const r = n.zeitraum ? Tag.parseRange(n.zeitraum) : null;
      if (r) {
        if (!g.von || r[0].key < g.von.key) g.von = r[0];
        if (!g.bis || r[1].key > g.bis.key) g.bis = r[1];
      }
      if (ende && ende.wert > g.stichtagWert) { g.stichtagWert = ende.wert; g.stichtag = ende.text; }
    }
  }
  // Zeitnachweise (Excel) je Mitarbeiter: sie enthalten alle Buchungen und ersetzen fuer diesen Monat
  // die Werte aus den Leistungsnachweisen (sonst wuerde doppelt gebucht)
  const ausExcel = new Map();
  for (const d of dateien) {
    if (d.art !== 'zeitnachweis' || !d.zn) continue;
    const zn = d.zeitnachweis;
    const fachkraft = (zn.mitarbeiter || '').replace(/\s+/g, ' ').trim() || 'Ohne Angabe im Zeitnachweis';
    const ende = { tag: zn.bis.day, monat: zn.bis.month, jahr: zn.bis.year, wert: zn.bis.key, text: String(zn.bis) };
    const key = `${fachkraft}|${ende.jahr}-${pad(ende.monat)}`;
    let g = ausExcel.get(key);
    if (!g) {
      g = {
        key, fachkraft, monatText: `${MONATE[ende.monat - 1]} ${ende.jahr}`, quelle: 'zeitnachweis',
        stichtag: null, stichtagWert: 0, direkt: 0, indirekt: 0, gesamt: 0, zeitnachweise: [], nachweise: [], doppelt: [], ersetzt: 0,
      };
      ausExcel.set(key, g);
    }
    if (g.zeitnachweise.some((x) => x.d.bytes.length === d.bytes.length && x.zn.zeitraum === zn.zeitraum && x.d.zn.indirekt === d.zn.indirekt)) {
      g.doppelt.push({ d, n: { name: d.name }, wie: g.zeitnachweise[0].d.name });
      continue;
    }
    g.zeitnachweise.push({ d, zn });
    g.direkt += d.zn.direkt;
    g.indirekt += d.zn.indirekt;
    g.gesamt += d.zn.gesamt;
    if (d.zn.kappung) g.kappung = d.zn.kappung;
    if (ende.wert > g.stichtagWert) { g.stichtagWert = ende.wert; g.stichtag = ende.text; }
  }
  // Pinneberg: die Obergrenze gilt auch fuer den Mitarbeiter insgesamt (Zeitraum aller seiner Nachweise im Monat)
  if (standortId === 'pinneberg') {
    for (const g of gruppen.values()) {
      if (!g.von || !g.bis) continue;
      const { grenze, text } = pinnebergGrenze({ zeitraum: `${g.von} - ${g.bis}` });
      if (g.indirekt > grenze) {
        g.kappung = { vorher: g.indirekt, grenze, text };
        g.gesamt -= g.indirekt - grenze;
        g.indirekt = grenze;
      }
    }
  }
  for (const [key, g] of ausExcel) {
    const pdf = gruppen.get(key);
    if (pdf) g.ersetzt = pdf.nachweise.length;
    gruppen.set(key, g);
  }
  return [...gruppen.values()].sort((a, b) => a.fachkraft.localeCompare(b.fachkraft, 'de') || a.key.localeCompare(b.key));
}

/** im Nachweis stehen mehrere Fachkraefte und es ist noch nicht ausgewaehlt, wer betreut hat */
const auswahlOffen = (n) => n.fachkraefte.length > 1 && !n.fachkraft;

/** Nachweise, die im Stundenkonto fehlen, bis die Fachkraft ausgewaehlt ist; derselbe Nachweis nur einmal */
export function ohneAuswahl(dateien) {
  const offen = new Map();
  for (const d of dateien) {
    d.ergebnis.nachweise.forEach((n, i) => {
      if (n.indirekt === null || !auswahlOffen(n)) return;
      const kennung = [n.name, n.zeitraum, n.zeilen, n.anzahlTage].join('|');
      if (!offen.has(kennung)) offen.set(kennung, { d, n, i });
    });
  }
  return [...offen.values()];
}

/** „05.11., 06.11.“ */
const tageKurz = (tage) => tage.map((k) => k.tag.kurz).join(', ');

/** „Do 05.11., Fr 06.11. und Mo 09.11.“ */
function tageText(tage) {
  const t = tage.map((k) => k.tag.mitWochentag);
  return [t.slice(0, -1).join(', '), t[t.length - 1]].filter(Boolean).join(' und ');
}

/**
 * Was an einem Nachweis noch zu klaeren ist (rot in der Liste). `frage`: Die App braucht dafuer erst eine Antwort,
 * bis dahin wird die Datei nicht gespeichert.
 * @returns {{text:string, frage?:boolean}[]}
 */
export function offenePunkte(n, standortId) {
  if (!n) return [{ text: 'Nicht lesbar' }];
  if (n.status === 'fehler') return [{ text: 'Nicht eingetragen' }];
  const punkte = [];
  if (n.kreis && n.kreis !== standortId) punkte.push({ text: `Rechnung geht an Kreis ${standortById(n.kreis).name}` });
  if (n.unterschrift && n.unterschrift.status === 'auswahl') punkte.push({ text: 'Fachkraft auswählen', frage: true });
  if (n.krankheit) {
    const { tage, sgb, offen, konflikt } = n.krankheit;
    if (offen.length) punkte.push({ text: `Stunden für ${tageText(offen)} eintragen`, frage: true });
    if (konflikt.length) punkte.push({ text: `Krank am ${tageText(konflikt)}, aber Stunden gebucht` });
    if (!sgb && tage.some((k) => k.zaehlt) && tage.some((k) => !k.zaehlt && k.centi !== 0)) punkte.push({ text: 'SGB VIII oder IX fehlt in der Abwesenheitsliste' });
  }
  return punkte;
}

async function kopieren(text, knopf) {
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; }
  } catch (_) { /* Rueckfall unten */ }
  if (!ok) {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.position = 'fixed';
    t.style.opacity = '0';
    document.body.append(t);
    t.select();
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    t.remove();
  }
  knopf.textContent = ok ? 'Kopiert' : 'Nicht möglich';
  setTimeout(() => { knopf.textContent = 'Kopieren'; }, 1500);
}

/** Dateiname ohne Endung + Suffix */
export function zielName(name) {
  return name.replace(/\.pdf$/i, '') + SUFFIX + '.pdf';
}
export const istErgaenzt = (name) => /_ergaenzt\.pdf$/i.test(name);

/**
 * Wandelt gelesene Dateien in Eingaenge um. ZIP-Dateien werden entpackt.
 * @param {{name:string, bytes:Uint8Array, quelle:object, schluessel:string}[]} dateien
 */
const istExcel = (name) => /\.xlsx$/i.test(name) && !name.split('/').pop().startsWith('~$');

export function entpacken(dateien) {
  const eingaenge = [];
  const fehler = [];
  let berichte = 0; // eigene Auswertungen (PDF) werden nicht als Leistungsnachweis gelesen
  for (const d of dateien) {
    if (/\.zip$/i.test(d.name)) {
      let inhalt;
      try {
        inhalt = unzipSync(d.bytes, { filter: (x) => (/\.pdf$/i.test(x.name) || istExcel(x.name)) && !x.name.startsWith('__MACOSX') });
      } catch (_) {
        fehler.push(`${d.name} konnte nicht entpackt werden.`);
        continue;
      }
      const namen = Object.keys(inhalt).sort((a, b) => a.localeCompare(b, 'de'));
      if (!namen.length) fehler.push(`In ${d.name} ist keine PDF- oder Excel-Datei.`);
      for (const n of namen) {
        const name = n.split('/').pop();
        if (istErgaenzt(name)) continue;
        if (/\.pdf$/i.test(name) && istBericht(inhalt[n])) { berichte++; continue; }
        eingaenge.push({
          name, bytes: inhalt[n], quelle: { ...d.quelle, zip: d.name, eintrag: n }, schluessel: d.schluessel + '#' + n,
          art: istExcel(name) ? 'zeitnachweis' : 'nachweis',
        });
      }
    } else if (/\.pdf$/i.test(d.name)) {
      if (istBericht(d.bytes)) berichte++;
      else eingaenge.push({ ...d, art: 'nachweis' });
    } else if (istExcel(d.name)) {
      eingaenge.push({ ...d, art: 'zeitnachweis' });
    } else {
      fehler.push(`${d.name} ist keine PDF-, Excel- oder ZIP-Datei.`);
    }
  }
  return { eingaenge, fehler, berichte };
}

/** gleiche Namen in einem Speichervorgang unterscheiden: Name.pdf, Name (2).pdf … */
function eindeutigeNamen(namen) {
  const zaehler = new Map();
  return namen.map((n) => {
    const k = n.toLowerCase();
    const z = (zaehler.get(k) || 0) + 1;
    zaehler.set(k, z);
    return z === 1 ? n : n.replace(/\.pdf$/i, ` (${z}).pdf`);
  });
}

/** Mitarbeiter-Gruppen aus Zeitnachweisen (fuer die Auswertung als PDF) */
const zeitnachweisGruppen = (gruppen) => gruppen.filter((g) => g.quelle === 'zeitnachweis');

export function starte(p) {
  const state = {
    standort: standortById(speicher.get('standort') || 'segeberg').id,
    dateien: [],
    auswahl: null, // { id, nachweis }
    ansicht: 'nachweise', // oder 'stundenkonto', 'unterschriften'
    unterschriften: [], // hinterlegte Unterschriften {name, breite, hoehe, farbe, alpha}
    merkliste: [], // wer bei Nachweisen mit mehreren Fachkraeften betreut hat (siehe fachkraft.js)
    krankStunden: [], // von Hand eingetragene Stunden fuer Krankheitstage (siehe abwesenheit.js)
    maAuswahl: null, // Schluessel der gewaehlten Mitarbeiter-Gruppe
    beschaeftigt: false,
    zuletzt: null, // zuletzt gespeicherte Datei (fuer „Im Ordner zeigen“)
  };
  let naechsteId = 1;

  // ---------------------------------------------------------------- Status
  function status(text, fehler = false) {
    const s = $('status');
    s.textContent = text || '';
    s.title = text || '';
    s.classList.toggle('fehler', !!fehler);
  }
  function standardStatus(gruppen) {
    $('btn-zeigen').hidden = true;
    if (state.ansicht === 'unterschriften') {
      const k = state.unterschriften.length;
      return status(k ? anzahl(k, 'Unterschrift hinterlegt', 'Unterschriften hinterlegt') : '');
    }
    if (!state.dateien.length) return status('');
    if (state.ansicht === 'stundenkonto') {
      const g = gruppen || mitarbeiterGruppen(state.dateien, state.standort);
      if (!g.length) return status('');
      const leute = new Set(g.map((x) => x.fachkraft)).size;
      return status(`${anzahl(leute, 'Mitarbeiter', 'Mitarbeiter')} · zusammen ${DE.format(g.reduce((s, x) => s + x.indirekt, 0))} Std.`);
    }
    const fertig = nachweisZeilen().filter((z) => !istOffen(z));
    const zahl = (bedingung) => fertig.filter(bedingung).length;
    const bereit = zahl(({ d, n }) => n.status === 'bereit' && !d.gespeichert);
    const gespeichert = zahl(({ d, n }) => n.status === 'bereit' && d.gespeichert);
    const schon = zahl(({ n }) => n.status === 'bereitsErgaenzt');
    const ohneListe = zahl(({ n }) => listeFehlt(n));
    const ohneUnterschrift = zahl(({ n }) => unterschriftFehlt(n));
    status([
      bereit && anzahl(bereit, 'Nachweis bereit', 'Nachweise bereit'),
      gespeichert && `${gespeichert} gespeichert`,
      schon && `${schon} bereits ergänzt`,
      ohneListe && `${ohneListe} ohne Abwesenheitsliste`,
      ohneUnterschrift && `${ohneUnterschrift} ohne Unterschrift`,
    ].filter(Boolean).join(' · '));
  }

  /** eine Zeile je Nachweis (oder je Datei ohne erkannten Nachweis) */
  const nachweisZeilen = () => pdfDateien().flatMap((d) => (d.ergebnis.nachweise.length ? d.ergebnis.nachweise : [null]).map((n, i) => ({ d, n, i })));
  const istOffen = ({ n }) => offenePunkte(n, state.standort).length > 0;
  const unterschriftFehlt = (n) => !!n.unterschrift && n.unterschrift.status === 'fehlt';
  /** Krankheitstage koennen abgerechnet werden, aber die Abwesenheitsliste des Kindes ist nicht geladen */
  const listeFehlt = (n) => n.liste === 'fehlt' && n.status !== 'bereitsErgaenzt' && krankAbrechenbar();
  const krankAbrechenbar = () => Object.values(standortById(state.standort).krankTage).some((x) => x > 0);

  /** Link in der Fusszeile: wie viele Nachweise noch offen sind; ein Klick zeigt den naechsten */
  function renderOffen() {
    const k = state.ansicht === 'nachweise' ? nachweisZeilen().filter(istOffen).length : 0;
    $('btn-offen').hidden = !k;
    $('btn-offen').textContent = `${k} noch offen`;
  }

  function naechsterOffener() {
    const zeilen = nachweisZeilen();
    const hier = zeilen.findIndex(({ d, i }) => state.auswahl && d.id === state.auswahl.id && i === state.auswahl.nachweis);
    const z = [...zeilen.slice(hier + 1), ...zeilen.slice(0, hier + 1)].find(istOffen);
    if (!z) return;
    state.auswahl = { id: z.d.id, nachweis: z.i };
    renderListe();
    renderDetail();
    $('liste').querySelector('[aria-selected="true"]').scrollIntoView({ block: 'nearest' });
    const feld = $('detail-kopf').querySelector('.fehlt');
    if (feld) feld.focus();
  }

  // ---------------------------------------------------------------- Dateien
  const pdfDateien = () => state.dateien.filter((d) => d.art === 'nachweis');
  const abwesenheiten = () => state.dateien.flatMap((d) => (d.art === 'abwesenheit' ? d.listen : []));
  const optionen = () => ({
    unterschriften: state.unterschriften, merkliste: state.merkliste, krankStunden: state.krankStunden, abwesenheiten: abwesenheiten(),
    vergleich: pdfDateien().flatMap((d) => d.ergebnis.nachweise.map((n) => ({ name: n.name, eintraege: n.zeiten }))),
  });
  const LEER = { nachweise: [], ausgabe: null, fehler: null, eintragungen: [], entfernt: [], entfernteListen: [] };
  function lies(bytes) {
    try {
      return verarbeite(bytes, state.standort, optionen());
    } catch (_) {
      return { ...LEER, fehler: 'Unerwarteter Fehler beim Lesen dieser Datei.' };
    }
  }
  const gleicheBytes = (a, b) => (!a && !b) || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));

  /** Leistungsnachweise neu berechnen (z. B. nach neuen Unterschriften); „gespeichert“ bleibt, wenn sich nichts ändert */
  function neuBerechnen(betroffen = () => true) {
    for (const d of pdfDateien().filter(betroffen)) {
      const alt = d.ergebnis;
      d.ergebnis = lies(d.bytes);
      if (!gleicheBytes(alt.ausgabe, d.ergebnis.ausgabe)) d.gespeichert = null;
    }
    dokumente.clear();
  }

  /** Dateien hinzufuegen (Oeffnen-Dialog oder Ablegen); Fehler lassen die App nie im Zustand „beschäftigt“ */
  async function hinzufuegen(laden) {
    if (auswahlFertig) return; // erst die Auswahl beantworten
    if (state.beschaeftigt) return;
    state.beschaeftigt = true;
    let meldung = null;
    try {
      meldung = await dateienAufnehmen(laden);
    } catch (_) {
      meldung = { text: 'Beim Lesen der Dateien ist ein unerwarteter Fehler aufgetreten.', fehler: true };
    } finally {
      state.beschaeftigt = false;
    }
    renderAlles();
    if (meldung && meldung.text) status(meldung.text, meldung.fehler);
  }

  /** liest die Dateien ein; Rueckgabe: Meldung fuer die Statuszeile (oder null fuer den normalen Status) */
  async function dateienAufnehmen(laden) {
    status('Dateien werden gelesen …');
    let gelesen;
    try {
      gelesen = await laden({ bilderAusOrdnern: state.ansicht === 'unterschriften' });
    } catch (e) {
      return { text: e && e.message ? e.message : 'Die Dateien konnten nicht gelesen werden.', fehler: true };
    }
    if (!gelesen) return null;
    const meldungen = [];
    const fehler = [];
    // Bilder: Unterschriften hinterlegen (vor den Nachweisen, damit diese sie gleich bekommen)
    let neueBilder = 0;
    if (gelesen.bilder && gelesen.bilder.length) {
      status('Unterschriften werden aufbereitet …');
      const r = await bilderAufnehmen(gelesen.bilder);
      neueBilder = r.neu;
      fehler.push(...r.fehler);
      if (r.neu) {
        meldungen.push(r.neu === 1 ? `Unterschrift ${r.namen[0]} hinterlegt.` : `${r.neu} Unterschriften hinterlegt.`);
        neuBerechnen();
      }
    }
    const { eingaenge, fehler: entpackFehler, berichte } = entpacken(gelesen.dateien || []);
    fehler.push(...entpackFehler, ...(gelesen.fehler || []));
    let erste = null;
    let neueZeitnachweise = 0;
    let neueNachweise = 0;
    const neueListen = [];
    for (let i = 0; i < eingaenge.length; i++) {
      const e = eingaenge[i];
      if (eingaenge.length > 3) status(`Wird gelesen … ${i + 1} von ${eingaenge.length}`);
      let datei;
      if (e.art === 'zeitnachweis') {
        let zn;
        try { zn = leseZeitnachweis(e.bytes); } catch (_) { zn = { fehler: 'Die Excel-Datei konnte nicht gelesen werden.' }; }
        if (zn.fehler) { fehler.push(`${e.name}: ${zn.fehler}`); continue; }
        datei = {
          id: naechsteId++, art: 'zeitnachweis', name: e.name, bytes: e.bytes, quelle: e.quelle, schluessel: e.schluessel,
          zeitnachweis: zn, zn: berechneZeitnachweis(zn, state.standort), ergebnis: LEER, gespeichert: null,
        };
        neueZeitnachweise++;
      } else {
        const ergebnis = lies(e.bytes);
        datei = { id: naechsteId++, art: 'nachweis', name: e.name, bytes: e.bytes, quelle: e.quelle, schluessel: e.schluessel, ergebnis, gespeichert: null };
        if (ergebnis.abwesenheiten) {
          Object.assign(datei, { art: 'abwesenheit', listen: ergebnis.abwesenheiten });
          listenErsetzen(datei.listen);
          neueListen.push(...datei.listen);
        } else {
          neueNachweise++;
          if (!erste) erste = datei;
        }
      }
      const vorhanden = state.dateien.findIndex((d) => d.schluessel === e.schluessel);
      if (vorhanden >= 0) state.dateien[vorhanden] = datei;
      else state.dateien.push(datei);
      if (i % 4 === 3) await pause();
    }
    if (erste) state.auswahl = { id: erste.id, nachweis: 0 };
    // Krankheitstage: Die Reihenfolge von Nachweis und Abwesenheitsliste ist egal, deshalb zum Schluss noch einmal
    if (abwesenheiten().length) neuBerechnen((d) => d.ergebnis.nachweise.some((n) => n.liste !== 'fehlt' || neueListen.some((l) => gleichesKind(l.name, n.name))));
    if (neueListen.length && !neueNachweise) {
      const neu = abwesenheiten().filter((l) => neueListen.includes(l));
      const zugeordnet = neu.filter((l) => !ohneNachweis().includes(l)).length;
      if (zugeordnet === neu.length) meldungen.push(`${anzahl(zugeordnet, 'Abwesenheitsliste', 'Abwesenheitslisten')} zugeordnet.`);
      else if (zugeordnet) meldungen.push(`${zugeordnet} von ${neu.length} Abwesenheitslisten zugeordnet.`);
      else meldungen.push(neu.length === 1 ? 'Zur Abwesenheitsliste fehlt noch der Leistungsnachweis.' : 'Zu den Abwesenheitslisten fehlen noch die Leistungsnachweise.');
    }
    // nur eine Art abgelegt: deren Reiter zeigen
    const nachweisArt = neueNachweise || neueListen.length;
    if (neueZeitnachweise && !nachweisArt) state.ansicht = 'stundenkonto';
    if (nachweisArt && !neueZeitnachweise) state.ansicht = 'nachweise';
    if (neueBilder && !nachweisArt && !neueZeitnachweise) state.ansicht = 'unterschriften';
    const auswertungen = berichte ? `${berichte === 1 ? 'Eine Auswertung' : `${berichte} Auswertungen`} von Indirekte Zeit ${berichte === 1 ? 'wurde' : 'wurden'} übersprungen.` : '';
    if (fehler.length) return { text: [...meldungen, ...fehler, auswertungen].filter(Boolean).join(' '), fehler: true };
    if (!eingaenge.length && !neueBilder) return { text: auswertungen || 'Keine PDF-, Excel- oder ZIP-Dateien gefunden.', fehler: !auswertungen };
    if (meldungen.length || auswertungen) return { text: [...meldungen, auswertungen].filter(Boolean).join(' ') };
    return null;
  }

  // ---------------------------------------------------------------- Abwesenheitslisten
  /** eine neu geladene Liste ersetzt die aeltere desselben Kindes fuer denselben Zeitraum */
  function listenErsetzen(neu) {
    const gleich = (a, b) => gleichesKind(a.name, b.name) && a.von.key === b.von.key && a.bis.key === b.bis.key;
    for (const d of state.dateien) if (d.art === 'abwesenheit') d.listen = d.listen.filter((l) => !neu.some((x) => gleich(x, l)));
    state.dateien = state.dateien.filter((d) => d.art !== 'abwesenheit' || d.listen.length);
  }

  /** Listen, zu denen kein Leistungsnachweis geladen ist */
  const ohneNachweis = () => {
    const nachweise = nachweisZeilen().map((z) => z.n).filter((n) => n && n.von);
    return abwesenheiten().filter((l) => !nachweise.some((n) => gehoertZu(l, n)));
  };

  let zeigerUnten = false; // Maustaste gedrueckt
  window.addEventListener('pointerdown', () => { zeigerUnten = true; }, true);
  for (const art of ['pointerup', 'pointercancel']) window.addEventListener(art, () => { zeigerUnten = false; }, true);
  /** wartet, bis ein laufender Klick fertig ist: Wird vorher neu gezeichnet, geht er verloren */
  const nachKlick = () => (zeigerUnten ? new Promise((r) => {
    for (const art of ['pointerup', 'pointercancel']) window.addEventListener(art, () => setTimeout(r, 0), { once: true });
    setTimeout(r, 1000);
  }) : pause());

  /** Stunden eines Krankheitstags von Hand; leeres Feld = wieder automatisch */
  async function krankStundenSetzen(n, tag, feld) {
    const text = feld.value.trim();
    const minuten = DE.parseHourMinute(text);
    const centi = minuten !== null ? DE.centiFromMinutes(minuten) : DE.parseCenti(text);
    if (state.beschaeftigt || (text && (centi === null || centi < 0 || centi > 2400))) {
      feld.value = feld.defaultValue;
      if (!state.beschaeftigt) status(`${tag.mitWochentag}: Bitte die Stunden als Zahl eingeben, z. B. 3,50.`, true);
      return;
    }
    state.krankStunden = stundenMerken(state.krankStunden, n.name, tag, text ? centi : null);
    neuBerechnen((d) => d.ergebnis.nachweise.some((x) => gleichesKind(x.name, n.name)));
    renderSpeichern();
    await nachKlick(); // mit Tab springt der Fokus erst danach weiter
    const ziel = document.activeElement && document.activeElement.id;
    if (!state.beschaeftigt) renderAlles();
    const feldNeu = ziel && $(ziel);
    if (feldNeu) feldNeu.focus();
    if (feldNeu && feldNeu.select) feldNeu.select();
    await sichern('Die Stunden konnten');
  }

  // ---------------------------------------------------------------- Unterschriften
  let geladen = null; // Laden der gespeicherten Unterschriften; nach einem Fehler wieder null

  /** Gespeichertes laden (Unterschriften, Auswahl der Fachkraft, Stunden); inzwischen Hinzugefuegtes bleibt */
  function gespeichertesLaden() {
    if (geladen || !p.unterschriftenLaden) return geladen;
    geladen = (async () => {
      const text = await p.unterschriftenLaden();
      const liste = unterschriftenAusText(text);
      const { fachkraefte, krankStunden } = gemerktesAusText(text);
      if (!liste.length && !fachkraefte.length && !krankStunden.length) return;
      const schon = new Set(state.unterschriften.map((u) => namensSchluessel(u.name)));
      state.unterschriften = [...state.unterschriften, ...liste.filter((u) => !schon.has(namensSchluessel(u.name)))]
        .sort((a, b) => anzeigeName(a.name).localeCompare(anzeigeName(b.name), 'de'));
      state.merkliste = [...fachkraefte.filter((e) => !state.merkliste.some((x) => x.kind === e.kind && x.monat === e.monat)), ...state.merkliste];
      state.krankStunden = [...krankStunden.filter((e) => !state.krankStunden.some((x) => x.kind === e.kind && x.tag === e.tag)), ...state.krankStunden];
      if (state.dateien.length) neuBerechnen();
      renderAlles();
    })();
    geladen.catch(() => { geladen = null; });
    return geladen;
  }

  /** Unterschriften, Auswahl und Stunden auf dem Rechner speichern */
  async function sichern(was = 'Die Unterschriften konnten') {
    if (!p.unterschriftenSpeichern) return true;
    try {
      await gespeichertesLaden(); // nie schreiben, ohne gelesen zu haben: sonst waeren hinterlegte Unterschriften weg
      await p.unterschriftenSpeichern(unterschriftenAlsText(state.unterschriften, { fachkraefte: state.merkliste, krankStunden: state.krankStunden }));
      return true;
    } catch (e) {
      const grund = typeof e === 'string' ? e : e && e.message;
      status(`${was} nicht gespeichert werden${grund ? ` (${grund})` : ''}.`, true);
      return false;
    }
  }

  /** Bilder als Unterschriften hinterlegen; gleicher Name ersetzt die alte Unterschrift */
  async function bilderAufnehmen(bilder) {
    const neu = [];
    const fehler = [];
    for (const b of bilder) {
      const name = nameAusDatei(b.name);
      if (namensTeile(name).length < 2) {
        fehler.push(`${b.name}: Im Dateinamen müssen Vor- und Nachname stehen, z. B. „Anisimova Viktoriya.png“ oder „Viktoriya_Anisimova_Unterschrift.png“.`);
        continue;
      }
      try {
        const u = await unterschriftAusBild(b.bytes, b.name);
        neu.push({ ...u, name, datum: new Date().toISOString() });
      } catch (e) {
        fehler.push(`${b.name}: ${e && e.message ? e.message : 'Das Bild konnte nicht gelesen werden.'}`);
      }
    }
    for (const u of neu) {
      const k = namensSchluessel(u.name);
      const i = state.unterschriften.findIndex((x) => namensSchluessel(x.name) === k);
      if (i >= 0) state.unterschriften[i] = u;
      else state.unterschriften.push(u);
    }
    state.unterschriften.sort((a, b) => anzeigeName(a.name).localeCompare(anzeigeName(b.name), 'de'));
    if (neu.length) await sichern();
    return { neu: neu.length, namen: neu.map((u) => anzeigeName(u.name)), fehler };
  }

  async function unterschriftEntfernen(u) {
    if (state.beschaeftigt) return;
    state.unterschriften = state.unterschriften.filter((x) => x !== u);
    const ok = await sichern();
    neuBerechnen();
    renderAlles();
    if (ok) status(`Unterschrift ${anzeigeName(u.name)} entfernt.`);
  }

  /** mehrere Fachkraefte im Nachweis: merken, wer betreut hat; Unterschrift und Stundenkonto richten sich danach */
  async function fachkraftWaehlen(n, name) {
    if (state.beschaeftigt) return renderDetail();
    state.merkliste = fachkraftMerken(state.merkliste, auswahlFuer(n), name);
    neuBerechnen((d) => d.ergebnis.nachweise.some((x) => x.fachkraefte.length > 1));
    renderAlles();
    $('fachkraft-wahl').focus();
    return sichern('Die Auswahl konnte');
  }

  function standortSetzen(id) {
    if (state.standort === id) return;
    state.standort = id;
    speicher.set('standort', id);
    for (const d of state.dateien) if (d.art === 'zeitnachweis') d.zn = berechneZeitnachweis(d.zeitnachweis, id);
    neuBerechnen();
    renderAlles();
  }

  const ungespeichert = () => pdfDateien().filter((d) => d.ergebnis.ausgabe && !d.gespeichert);
  /** gespeichert wird nur, was fertig ist: Dateien mit offenen Fragen warten auf die Antwort */
  const speicherbar = () => ungespeichert().filter((d) => !d.ergebnis.nachweise.some((n) => offenePunkte(n, state.standort).some((x) => x.frage)));

  async function speichern() {
    const liste = speicherbar();
    if (!liste.length || state.beschaeftigt) return;
    state.beschaeftigt = true;
    $('btn-speichern').disabled = true;
    status('Wird gespeichert …');
    let r;
    try {
      r = await p.speichern(liste.map((d) => ({ datei: d, name: zielName(d.name), daten: d.ergebnis.ausgabe })));
    } catch (e) {
      r = { gespeichert: [], fehler: [{ text: (e && e.message) || String(e) }] };
    }
    state.beschaeftigt = false;
    if (!r) { renderAlles(); return; } // abgebrochen
    for (const g of r.gespeichert) g.datei.gespeichert = g.ziel || true;
    renderAlles();
    gespeichertMelden(r);
  }

  function gespeichertMelden(r) {
    const ok = r.gespeichert.length;
    if (r.fehler.length) {
      status(`${ok ? anzahl(ok, 'Datei', 'Dateien') + ' gespeichert. ' : ''}Nicht gespeichert: ${r.fehler.map((f) => f.text).join('; ')}`, true);
    } else {
      status(r.text || `${anzahl(ok, 'Datei', 'Dateien')} gespeichert.`);
      const letzte = r.gespeichert[r.gespeichert.length - 1];
      state.zuletzt = letzte && typeof letzte.ziel === 'string' ? letzte.ziel : null;
      $('btn-zeigen').hidden = !(p.zeigen && state.zuletzt);
    }
  }

  // ---------------------------------------------------------------- Auswertungen als PDF
  const monatVon = (g) => g.key.slice(g.key.lastIndexOf('|') + 1); // „2026-09“
  const programmText = () => (p.version ? `Indirekte Zeit ${p.version}` : 'Indirekte Zeit');

  /** ausfuehrliche Auswertung eines Mitarbeiters (ein Monat): Berechnung und alle Eintraege */
  const berichtFuer = (g, jetzt) => erstelleBericht({
    mitarbeiter: g.fachkraft, monatText: g.monatText, stichtag: g.stichtag, indirekt: g.indirekt,
    teile: g.zeitnachweise.map(({ d, zn }) => ({ dateiname: d.name, zeitnachweis: zn, ergebnis: d.zn })),
    standortId: state.standort, erstellt: jetzt, programm: programmText(),
  });

  /** Liste aller Mitarbeiter: nur Name, Zeitraum, Stichtag, Bemerkung und Buchungswert */
  const listeFuer = (gruppen, jetzt) => erstelleListe({
    zeilen: gruppen.map((g) => ({
      mitarbeiter: g.fachkraft, monat: monatVon(g), monatText: g.monatText, stichtag: g.stichtag, indirekt: g.indirekt,
      zeitraeume: g.zeitnachweise.map(({ zn }) => ({ von: zn.von, bis: zn.bis })),
    })),
    zeitnachweise: gruppen.reduce((s, g) => s + g.zeitnachweise.length, 0),
    standortId: state.standort, erstellt: jetzt, programm: programmText(),
  });

  // Auswahl bei mehreren Mitarbeitern: eine Liste (PDF) oder je Mitarbeiter eine Auswertung (ZIP)
  let auswahlFertig = null;
  function auswahlSchliessen(art) {
    if (!auswahlFertig) return;
    $('auswahl').hidden = true;
    const fertig = auswahlFertig;
    auswahlFertig = null;
    fertig(art);
  }
  function artWaehlen(text) {
    $('auswahl-text').textContent = text;
    $('auswahl').hidden = false;
    $(speicher.get('berichtArt') === 'zip' ? 'auswahl-zip' : 'auswahl-liste').focus();
    return new Promise((fertig) => { auswahlFertig = fertig; });
  }

  /** Auswertung der Zeitnachweise speichern (bei mehreren Mitarbeitern mit Auswahl) */
  async function berichteSpeichern() {
    const gruppen = zeitnachweisGruppen(mitarbeiterGruppen(state.dateien, state.standort));
    if (!gruppen.length || state.beschaeftigt || auswahlFertig) return;
    let art = 'einzeln';
    if (gruppen.length > 1) {
      const personen = new Set(gruppen.map((g) => g.fachkraft)).size;
      let text = `${personen} Mitarbeiter`;
      if (personen === 1) text = `${gruppen[0].fachkraft}, ${gruppen.length} Monate`;
      else if (personen < gruppen.length) text = `${personen} Mitarbeiter, ${gruppen.length} Buchungen`;
      art = await artWaehlen(text);
      if (!art) return;
      speicher.set('berichtArt', art);
    }
    state.beschaeftigt = true;
    $('btn-pdf').disabled = true;
    status(art === 'zip' ? 'PDFs werden erstellt …' : 'PDF wird erstellt …');
    await pause();
    let eintrag;
    let titel;
    try {
      const jetzt = new Date();
      const datei = gruppen[0].zeitnachweise[0].d;
      const monate = gruppen.map(monatVon);
      if (art === 'einzeln') {
        const g = gruppen[0];
        eintrag = { datei, name: berichtDateiname(g.fachkraft, monatVon(g)), daten: berichtFuer(g, jetzt) };
        titel = 'Auswertung als PDF speichern';
      } else if (art === 'liste') {
        eintrag = { datei, name: listeDateiname(monate), daten: listeFuer(gruppen, jetzt) };
        titel = 'Liste aller Mitarbeiter als PDF speichern';
      } else {
        const namen = eindeutigeNamen(gruppen.map((g) => berichtDateiname(g.fachkraft, monatVon(g))));
        const inhalt = {};
        gruppen.forEach((g, i) => { inhalt[namen[i]] = berichtFuer(g, jetzt); });
        eintrag = { datei, name: sammlungDateiname(monate), daten: zipSync(inhalt, { mtime: jetzt }) };
        titel = 'Auswertungen als ZIP speichern';
      }
    } catch (e) {
      state.beschaeftigt = false;
      renderAlles();
      status(`Die PDF konnte nicht erstellt werden${e && e.message ? ` (${e.message})` : ''}.`, true);
      return;
    }
    let r;
    try {
      r = await p.speichern([eintrag], { art: 'bericht', titel });
    } catch (e) {
      r = { gespeichert: [], fehler: [{ text: (e && e.message) || String(e) }] };
    }
    state.beschaeftigt = false;
    renderAlles();
    if (r) gespeichertMelden(r);
  }

  // ---------------------------------------------------------------- Darstellung
  function renderStandort() {
    const st = standortById(state.standort);
    for (const s of STANDORTE) $('st-' + s.id).setAttribute('aria-checked', String(s.id === st.id));
    $('regel').textContent = st.kurz;
  }

  function aktuell() {
    if (!state.auswahl) return {};
    const d = pdfDateien().find((x) => x.id === state.auswahl.id);
    if (!d) return {};
    return { d, n: d.ergebnis.nachweise[state.auswahl.nachweis] || null };
  }

  /** graue Zeile unter einem Nachweis: was schon erledigt ist und was fehlt, ohne dass die App es braucht */
  function notizen(n, d) {
    if (!n || n.status === 'fehler') return [];
    return [
      n.status === 'bereitsErgaenzt' ? 'Bereits ergänzt' : d.gespeichert && 'Gespeichert',
      // mehrere Fachkraefte im Nachweis: zeigen, wer ausgewaehlt ist, damit eine falsche Auswahl auffaellt
      n.fachkraefte.length > 1 && n.fachkraft && `Fachkraft: ${n.fachkraft}`,
      n.krankText && `Kind krank: ${tageKurz(n.krankheit.zusatz)} (${n.krankText} Std.)`,
      listeFehlt(n) && 'Abwesenheitsliste fehlt',
      unterschriftFehlt(n) && 'Unterschrift fehlt',
    ].filter(Boolean);
  }

  function renderListe() {
    const liste = $('liste');
    liste.replaceChildren();
    const zeilen = nachweisZeilen();
    const einzelneListen = ohneNachweis();
    if (!zeilen.length && !einzelneListen.length) liste.append(el('div', 'liste-hinweis', 'Keine Leistungsnachweise geladen. Die Zeitnachweise stehen unter „Stundenkonto“.'));
    for (const { d, n, i } of zeilen) {
      const z = el('button', 'zeile');
      z.type = 'button';
      z.setAttribute('role', 'option');
      z.setAttribute('aria-selected', String(!!state.auswahl && state.auswahl.id === d.id && state.auswahl.nachweis === i));
      const links = el('div', 'links');
      links.append(el('div', 'name', (n && n.name) || d.name));
      const info = el('div', 'info', [n && n.zeitraum, d.name].filter(Boolean).join(' · '));
      info.title = d.quelle && d.quelle.zip ? `${d.quelle.zip} → ${d.name}` : d.name;
      links.append(info);
      for (const punkt of offenePunkte(n, state.standort)) links.append(el('div', 'meldung fehler', punkt.text));
      const grau = notizen(n, d);
      if (grau.length) links.append(el('div', 'meldung', grau.join(' · ')));
      z.append(links);
      // nicht eingetragene (nur berechnete) Werte grau
      const leise = n && n.status === 'fehler' ? ' leise' : '';
      z.append(el('div', 'zahl direkt', n && n.direktText ? n.direktText : '–'));
      z.append(el('div', 'zahl' + leise, n && n.indirektText ? n.indirektText : '–'));
      z.append(el('div', 'zahl gesamt' + leise, n && n.gesamtText ? n.gesamtText : '–'));
      z.addEventListener('click', () => {
        state.auswahl = { id: d.id, nachweis: i };
        renderListe();
        renderDetail();
      });
      liste.append(z);
    }
    for (const l of einzelneListen) {
      const z = el('div', 'nur-liste');
      z.append(el('div', 'name', l.name), el('div', 'info', `Abwesenheitsliste ${l.von} - ${l.bis}`), el('div', 'info', 'Leistungsnachweis dazu fehlt'));
      liste.append(z);
    }
    renderSpeichern();
  }

  function renderSpeichern(gruppen) {
    const k = speicherbar().length;
    const btn = $('btn-speichern');
    btn.disabled = !k || state.beschaeftigt;
    btn.title = !k && ungespeichert().length ? 'Bitte zuerst die offenen Punkte klären (rot in der Liste).' : '';
    const punkte = p.speichernMitDialog ? ' …' : '';
    btn.textContent = (k > 1 ? `${k} Dateien speichern` : 'Speichern') + punkte;
    if (gruppen) {
      const n = zeitnachweisGruppen(gruppen).length;
      const pdf = $('btn-pdf');
      pdf.hidden = !n || state.ansicht !== 'stundenkonto';
      pdf.disabled = state.beschaeftigt;
      pdf.textContent = `PDF speichern${n > 1 ? ' …' : punkte}`;
    }
  }

  // ---------------------------------------------------------------- Reiter
  const REITER = ['nachweise', 'stundenkonto', 'unterschriften'];
  function renderReiterKopf(gruppen) {
    for (const a of REITER) $('tab-' + a).setAttribute('aria-selected', String(state.ansicht === a));
    const leer = !state.dateien.length;
    const zahlNachweise = pdfDateien().reduce((s, d) => s + Math.max(1, d.ergebnis.nachweise.length), 0);
    $('anz-nachweise').textContent = leer ? '' : String(zahlNachweise);
    $('anz-stundenkonto').textContent = leer ? '' : String(gruppen.length);
    $('anz-unterschriften').textContent = state.unterschriften.length ? String(state.unterschriften.length) : '';
  }

  function renderReiter() {
    const sk = state.ansicht === 'stundenkonto';
    $('liste-bereich').classList.toggle('stundenkonto', sk);
    const kopf = $('liste-kopf');
    kopf.replaceChildren();
    if (sk) kopf.append(el('span', null, 'Mitarbeiter'), el('span', null, 'Indirekt'));
    else kopf.append(el('span', null, 'Klient'), el('span', 'direkt', 'Direkt'), el('span', null, 'Indirekt'), el('span', null, 'Gesamt'));
    $('liste').setAttribute('aria-label', sk ? 'Stundenkonto je Mitarbeiter' : 'Leistungsnachweise');
    $('detail-kopf').hidden = sk;
    $('vorschau').hidden = sk;
    $('ma-detail').hidden = !sk;
  }

  function renderStundenkonto(gruppen) {
    if (!gruppen.some((g) => g.key === state.maAuswahl)) state.maAuswahl = gruppen.length ? gruppen[0].key : null;
    const liste = $('liste');
    liste.replaceChildren();
    const offen = ohneAuswahl(state.dateien);
    if (offen.length) {
      const hinweis = el('div', 'liste-hinweis', `${offen.length === 1 ? 'Ein Leistungsnachweis fehlt' : `${offen.length} Leistungsnachweise fehlen`} hier noch, weil darin mehrere Fachkräfte stehen. `);
      const link = el('button', 'link', 'Fachkraft auswählen');
      link.type = 'button';
      link.addEventListener('click', () => {
        state.auswahl = { id: offen[0].d.id, nachweis: offen[0].i };
        state.ansicht = 'nachweise';
        renderAlles();
        $('fachkraft-wahl').focus();
      });
      hinweis.append(link);
      liste.append(hinweis);
    } else if (!gruppen.length) liste.append(el('div', 'liste-hinweis', 'Für keinen Mitarbeiter konnte die indirekte Zeit berechnet werden.'));
    for (const g of gruppen) {
      const z = el('button', 'zeile');
      z.type = 'button';
      z.setAttribute('role', 'option');
      z.setAttribute('aria-selected', String(g.key === state.maAuswahl));
      const links = el('div', 'links');
      links.append(el('div', 'name', g.fachkraft));
      const herkunft = g.quelle === 'zeitnachweis'
        ? (g.zeitnachweise.length > 1 ? `aus ${g.zeitnachweise.length} Zeitnachweisen` : 'aus dem Zeitnachweis')
        : (g.nachweise.length > 1 ? `aus ${g.nachweise.length} Leistungsnachweisen` : 'aus dem Leistungsnachweis');
      links.append(el('div', 'info', `${g.monatText} · ${herkunft}`));
      z.append(links, el('div', 'zahl gesamt', DE.format(g.indirekt)));
      z.addEventListener('click', () => {
        state.maAuswahl = g.key;
        renderStundenkonto(gruppen);
      });
      liste.append(z);
    }

    const box = $('ma-detail');
    box.replaceChildren();
    const g = gruppen.find((x) => x.key === state.maAuswahl);
    if (!g) return;
    const herkunft = g.quelle === 'zeitnachweis'
      ? `Zeitnachweis ${g.zeitnachweise.map((x) => x.zn.zeitraum).join(', ')}`
      : (g.nachweise.length > 1 ? `${g.nachweise.length} Leistungsnachweise` : 'Leistungsnachweis');
    box.append(el('p', 'titel', g.fachkraft), el('p', 'leise', `${g.monatText} · ${herkunft}`));

    box.append(el('p', 'abschnitt', 'In Kilanka als manuelle Buchung eintragen'));
    box.append(el('p', 'leise', 'Mitarbeiter → Konten → Stundenkonto → Plus oben rechts'));
    const tabelle = el('table', 'buchung');
    const zeile = (label, wert, gross) => {
      const tr = el('tr');
      const k = el('button', 'link', 'Kopieren');
      k.type = 'button';
      k.addEventListener('click', () => kopieren(wert, k));
      const td = el('td');
      td.append(k);
      tr.append(el('th', null, label), el('td', gross ? 'wert gross' : 'wert', wert), td);
      tabelle.append(tr);
    };
    zeile('Stichtag', g.stichtag || '');
    zeile('Buchungswert', DE.format(g.indirekt), true);
    zeile('Bemerkung', `Indirekte Zeit ${g.monatText}`);
    box.append(tabelle);

    // So wurde gerechnet
    box.append(el('p', 'abschnitt', 'So berechnet'));
    const rechnung = el('table', 'rechnung');
    const posten = (titel, erklaerung, wert) => {
      const tr = el('tr');
      const td = el('td');
      td.append(el('div', null, titel));
      if (erklaerung) td.append(el('div', 'leise', erklaerung));
      tr.append(td, el('td', 'zahl', wert));
      rechnung.append(tr);
    };
    for (const { d } of g.zeitnachweise || []) {
      for (const k of d.zn.klienten) posten(k.name, k.formel, `${DE.format(k.indirekt)} Std.`);
    }
    for (const { d, n } of g.nachweise) {
      const nichtDrin = n.status === 'fehler' && 'in der PDF nicht eingetragen, hier trotzdem mitgezählt';
      const offen = n.krankheit && n.krankheit.offen.length && `ohne ${tageText(n.krankheit.offen)}, Stunden fehlen noch`;
      posten(n.name || d.name, [n.zeitraum, n.formel, nichtDrin, offen].filter(Boolean).join(' · '), `${n.indirektText} Std.`);
    }
    if (g.kappung) {
      posten('Obergrenze für den Mitarbeiter insgesamt', `zusammen ${DE.format(g.kappung.vorher)} Std., höchstens ${DE.format(g.kappung.grenze)} Std. (${g.kappung.text})`, `${DE.format(g.kappung.grenze)} Std.`);
    }
    box.append(rechnung);

    const notizen = [];
    for (const { d, zn } of g.zeitnachweise || []) {
      if (!d.zn.klienten.length) notizen.push(`${d.name}: keine Einträge mit Klient.`);
      if (d.zn.ohneKlient) notizen.push(`${anzahl(d.zn.ohneKlient, 'Eintrag', 'Einträge')} ohne Klient (z. B. Krank, Termine) ${d.zn.ohneKlient === 1 ? 'zählt' : 'zählen'} nicht${g.zeitnachweise.length > 1 ? ` (${d.name}, ${zn.zeitraum})` : ''}.`);
    }
    for (const { d, n, wie } of g.doppelt) {
      notizen.push(d.art === 'zeitnachweis'
        ? `${d.name} ist derselbe Zeitnachweis wie ${wie} und zählt nur einmal.`
        : `${n.name || d.name} in ${d.name} ist derselbe Nachweis wie in ${wie} und zählt nur einmal.`);
    }
    if (g.quelle === 'zeitnachweis') {
      if (g.ersetzt) notizen.push(`Für diesen Monat ${g.ersetzt === 1 ? 'ist auch ein Leistungsnachweis' : `sind auch ${g.ersetzt} Leistungsnachweise`} dieses Mitarbeiters geladen. Gezählt wird nur der Zeitnachweis, damit nichts doppelt gebucht wird.`);
    } else {
      if (g.fachkraft.startsWith('Ohne Angabe')) notizen.push('In diesen Nachweisen steht keine betreuende Fachkraft.');
      notizen.push('Grundlage ist die betreuende Fachkraft im Nachweis. Vertretungen stehen nicht in der PDF.');
    }
    for (const t of notizen) box.append(el('p', 'leise notiz', t));
  }

  /** „2026-10“ -> „Oktober 2026“ */
  const monatName = (m) => `${MONATE[+m.slice(5) - 1]} ${m.slice(0, 4)}`;

  /** mehrere Fachkraefte im Nachweis: Auswahl, wer betreut hat */
  function fachkraftWahl(n) {
    const teil = el('div');
    const label = el('label', n.fachkraft ? 'leise' : 'fehler', n.fachkraftAus
      ? `Auswahl aus ${monatName(n.fachkraftAus)} übernommen`
      : `${n.fachkraefte.length} Fachkräfte im Nachweis${n.fachkraft ? '' : '. Wer hat betreut?'}`);
    label.htmlFor = 'fachkraft-wahl';
    const wahl = el('select', n.fachkraft ? null : 'fehlt');
    wahl.id = 'fachkraft-wahl';
    for (const name of [...(n.fachkraft ? [] : ['']), ...n.fachkraefte]) {
      const o = el('option', null, name || 'Bitte auswählen');
      o.value = name;
      wahl.append(o);
    }
    wahl.value = n.fachkraft || '';
    wahl.addEventListener('change', () => { if (wahl.value) fachkraftWaehlen(n, wahl.value); });
    teil.append(wahl, label);
    return teil;
  }

  /** Krankheitstage des Kindes: abrechenbare Tage mit ihren Stunden (aenderbar), die uebrigen in einer Zeile */
  function krankheitsTeile(n) {
    if (listeFehlt(n)) return ['Abwesenheitsliste fehlt'];
    if (!n.krankheit) return [];
    const { tage, sgb, grenze } = n.krankheit;
    const teile = [];
    if (n.liste === 'teil') teile.push('Die Abwesenheitsliste deckt nicht den ganzen Zeitraum ab.');
    if (!tage.length) return ['keine', ...teile];
    if (!krankAbrechenbar()) return [`${tageKurz(tage)} (${tage.length === 1 ? 'zählt' : 'zählen'} in ${standortById(state.standort).name} nicht)`, ...teile];
    teile.unshift(`${sgb ? `SGB ${sgb}` : 'SGB unbekannt'}: ${anzahl(grenze, 'Tag', 'Tage')} im Monat abrechenbar`);
    const mitFeld = tage.filter((k) => k.zaehlt || k.art === 'hand');
    if (mitFeld.length) {
      const felder = el('div', 'krank-tage');
      for (const k of mitFeld) {
        const id = `krank-${k.tag.iso}`;
        const label = el('label', null, k.tag.mitWochentag);
        felder.append(label);
        if (k.art === 'nachweis') {
          felder.append(el('span', 'zahl', DE.format(k.centi)), el('span', 'leise', 'Std., stehen schon im Nachweis'));
          continue;
        }
        label.htmlFor = id;
        const feld = el('input', k.art === 'offen' ? 'fehlt' : null);
        Object.assign(feld, { id, type: 'text', inputMode: 'decimal', autocomplete: 'off', defaultValue: k.centi === null ? '' : DE.format(k.centi) });
        feld.addEventListener('change', () => krankStundenSetzen(n, k.tag, feld));
        const woher = { normal: () => `Std., wie ${k.wie.mitWochentag}`, hand: () => 'Std., von Hand', offen: () => `Std. bitte eintragen, ein normaler ${WOCHENTAGE[k.tag.wochentag]} zum Vergleich fehlt (0 = keine Begleitung geplant)` }[k.art]();
        felder.append(feld, el('span', k.art === 'offen' ? 'fehler' : 'leise', woher));
      }
      teile.push(felder);
    }
    const rest = tage.filter((k) => !mitFeld.includes(k));
    if (rest.length) teile.push(`nicht abrechenbar: ${tageKurz(rest)}`);
    return teile;
  }

  function renderDetail() {
    const { d, n } = aktuell();
    const kopf = $('detail-kopf');
    kopf.replaceChildren();
    kopf.hidden = !d;
    if (!d) {
      $('vorschau').replaceChildren();
      return;
    }
    kopf.append(el('p', 'titel', (n && n.name) || d.name));
    if (n && n.indirektText) {
      kopf.append(el('p', 'werte', `Direkt ${n.direktText} + Indirekt ${n.indirektText} = Gesamt ${n.gesamtText} Std.`));
    }
    if (!n) kopf.append(el('p', 'fehler', d.ergebnis.fehler || 'Kein Leistungsnachweis erkannt.'));
    else if (n.status === 'fehler') kopf.append(el('p', 'fehler', `Nicht in die PDF eingetragen: ${n.fehlertext}`));
    if (n && d.ergebnis.fehler) kopf.append(el('p', 'fehler', d.ergebnis.fehler));
    if (n && n.kreis && n.kreis !== state.standort) {
      const { name } = standortById(n.kreis);
      const hinweis = el('p', 'fehler', `Die Rechnung geht an Kreis ${name}. `);
      const link = el('button', 'link', `Auf ${name} umstellen`);
      link.type = 'button';
      link.addEventListener('click', () => standortSetzen(n.kreis));
      hinweis.append(link);
      kopf.append(hinweis);
    }

    const angaben = el('dl', 'angaben');
    const angabe = (titel, ...teile) => {
      const dd = el('dd');
      for (const t of teile.flat().filter(Boolean)) dd.append(typeof t === 'string' ? el('div', null, t) : t);
      if (dd.childNodes.length) angaben.append(el('dt', null, titel), dd);
    };
    if (n) {
      angabe('Zeitraum', n.zeitraum);
      angabe('Fachkraft', n.fachkraefte.length > 1 ? fachkraftWahl(n) : n.fachkraft);
      angabe('Krankheitstage', krankheitsTeile(n));
      if (n.krankheit && n.krankheit.konflikt.length) angabe('', el('div', 'fehler', `Am ${tageText(n.krankheit.konflikt)} steht „Krank“ in der Abwesenheitsliste, im Nachweis sind aber Stunden gebucht. Bitte in Kilanka prüfen.`));
      if (n.krankText) angabe('Summe', `${n.summeVorher} + ${n.krankText} Kind krank = ${n.direktText} Std.`);
      if (n.indirektText) angabe('Berechnung', n.formel);
      if (n.unterschrift) angabe('Unterschrift', n.unterschrift.text);
    }
    const { entfernt, entfernteListen } = d.ergebnis;
    if (entfernt.length) {
      const was = [entfernt.length > entfernteListen.length && 'Rechnung', entfernteListen.length && 'Abwesenheitsliste'].filter(Boolean).join(' und ');
      angabe('Weggelassen', entfernt.length > 1 ? `${was} (${entfernt.length} Seiten)` : was);
    }
    if (n) angabe('Hinweis', n.hinweise);
    if (n && n.status === 'bereitsErgaenzt') angabe('Speichern', d.ergebnis.ausgabe ? 'Die Stunden stehen schon in der Datei.' : 'nicht nötig, die Datei ist schon ergänzt');
    if (typeof d.gespeichert === 'string') angabe('Gespeichert', d.gespeichert);
    kopf.append(angaben);
    renderVorschau(d, n);
  }

  /** Ansicht „Unterschriften“: hinterlegte Bilder mit Namen */
  function renderUnterschriften() {
    const box = $('u-liste');
    box.replaceChildren();
    if (!state.unterschriften.length) {
      box.append(el('div', 'u-leer', 'Noch keine Unterschriften hinterlegt. Bilder hierher ziehen oder „Unterschriften hinzufügen …“ wählen.'));
      return;
    }
    // bei welcher Fachkraft und in wie vielen geladenen Nachweisen die Unterschrift eingesetzt wird
    const eingesetzt = new Map();
    for (const d of pdfDateien()) {
      for (const n of d.ergebnis.nachweise) {
        if (!n.unterschrift || n.unterschrift.status !== 'eingefuegt') continue;
        const e = eingesetzt.get(n.unterschrift.name) || { anzahl: 0, bei: new Set() };
        e.anzahl++;
        if (n.fachkraft) e.bei.add(n.fachkraft);
        eingesetzt.set(n.unterschrift.name, e);
      }
    }
    for (const u of state.unterschriften) {
      const z = el('div', 'u-zeile');
      z.setAttribute('role', 'listitem');
      const bild = el('div', 'u-bild');
      const img = el('img');
      img.alt = `Unterschrift ${anzeigeName(u.name)}`;
      if (!u.url) { try { u.url = vorschauUrl(u); } catch (_) { u.url = ''; } }
      if (u.url) img.src = u.url;
      bild.append(img);
      const text = el('div', 'u-text');
      text.append(el('div', 'name', anzeigeName(u.name)));
      const e = eingesetzt.get(u.name);
      if (e) text.append(el('div', 'info', `eingesetzt bei ${[...e.bei].join(', ')} (${anzahl(e.anzahl, 'Nachweis', 'Nachweise')})`));
      const weg = el('button', 'link', 'Entfernen');
      weg.type = 'button';
      weg.title = `Unterschrift ${anzeigeName(u.name)} entfernen`;
      weg.addEventListener('click', () => unterschriftEntfernen(u));
      z.append(bild, text, weg);
      box.append(z);
    }
  }

  function renderAlles() {
    const leer = state.dateien.length === 0;
    const us = state.ansicht === 'unterschriften';
    $('leer').hidden = !leer || us;
    $('arbeit').hidden = leer || us;
    $('unterschriften').hidden = !us;
    $('reiter').hidden = false;
    $('btn-oeffnen').hidden = leer;
    $('btn-leeren').hidden = leer || us;
    $('btn-speichern').hidden = leer || state.ansicht !== 'nachweise';
    $('btn-pdf').hidden = true;
    renderStandort();
    let gruppen = [];
    if (!leer) {
      gruppen = mitarbeiterGruppen(state.dateien, state.standort);
      if (!aktuell().d) {
        const erstePdf = pdfDateien()[0];
        state.auswahl = erstePdf ? { id: erstePdf.id, nachweis: 0 } : null;
      }
    }
    renderReiterKopf(gruppen);
    if (us) renderUnterschriften();
    else if (!leer) {
      renderReiter();
      if (state.ansicht === 'stundenkonto') renderStundenkonto(gruppen);
      else {
        renderListe();
        renderDetail();
      }
    }
    renderSpeichern(gruppen);
    renderOffen();
    standardStatus(gruppen);
  }

  // ---------------------------------------------------------------- Vorschau (pdf.js)
  let pdfjs = null;
  function pdfjsLaden() {
    if (!pdfjs) {
      pdfjs = (async () => {
        for (const q of p.pdfjsQuellen()) {
          try {
            const lib = await import(/* webpackIgnore: true */ q.lib);
            lib.GlobalWorkerOptions.workerSrc = q.worker;
            return lib;
          } catch (_) { /* naechste Quelle */ }
        }
        throw new Error('pdf.js nicht verfügbar');
      })();
      pdfjs.catch(() => { pdfjs = null; });
    }
    return pdfjs;
  }
  const dokumente = new Map(); // id -> Promise<PDFDocumentProxy>
  function dokument(lib, d) {
    let doc = dokumente.get(d.id);
    if (!doc || doc.ergebnis !== d.ergebnis) {
      const bytes = (d.ergebnis.ausgabe || d.bytes).slice();
      doc = { ergebnis: d.ergebnis, promise: lib.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: true }).promise };
      dokumente.set(d.id, doc);
    }
    return doc.promise;
  }

  let renderToken = 0;
  let letzteBreite = 0;
  async function renderVorschau(d, n) {
    const box = $('vorschau');
    const token = ++renderToken;
    const hinweis = el('div', 'hinweis', 'Vorschau wird geladen …');
    box.replaceChildren(hinweis);
    let lib, doc;
    try {
      lib = await pdfjsLaden();
    } catch (_) {
      if (token === renderToken) hinweis.textContent = 'Vorschau nicht verfügbar.';
      return;
    }
    try {
      doc = await dokument(lib, d);
    } catch (_) {
      if (token === renderToken) hinweis.textContent = 'Diese Datei kann nicht angezeigt werden.';
      return;
    }
    if (token !== renderToken) return;
    const breite = Math.max(260, Math.min(box.clientWidth - 34, 900));
    letzteBreite = box.clientWidth;
    const seiten = [];
    const frag = document.createDocumentFragment();
    for (let nr = 1; nr <= doc.numPages; nr++) {
      const page = await doc.getPage(nr);
      if (token !== renderToken) return;
      const vp = page.getViewport({ scale: breite / page.getViewport({ scale: 1 }).width });
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const wrap = el('div', 'seite');
      wrap.style.width = vp.width + 'px';
      wrap.style.height = vp.height + 'px';
      const canvas = el('canvas');
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = vp.width + 'px';
      canvas.style.height = vp.height + 'px';
      wrap.append(canvas);
      frag.append(wrap);
      seiten.push({ page, vp, canvas, dpr, wrap, index: nr - 1 });
    }
    box.replaceChildren(frag);
    // zur Summe des gewaehlten Nachweises scrollen
    const zielIndex = n && typeof n.seite === 'number' ? n.seite : 0;
    const ziel = seiten.find((s) => s.index === zielIndex) || seiten[0];
    if (ziel) {
      const marke = n ? d.ergebnis.eintragungen.find((e) => e.seite === zielIndex && e.text === n.indirektText) : null;
      const y = marke ? ziel.vp.convertToViewportPoint(0, marke.y)[1] : 0;
      box.scrollTop = Math.max(0, ziel.wrap.offsetTop - 16 + (marke ? y - box.clientHeight * 0.45 : 0));
    }
    const reihenfolge = ziel ? [ziel, ...seiten.filter((s) => s !== ziel)] : seiten;
    for (const s of reihenfolge) {
      if (token !== renderToken) return;
      try {
        await s.page.render({
          canvasContext: s.canvas.getContext('2d'), viewport: s.vp,
          transform: s.dpr !== 1 ? [s.dpr, 0, 0, s.dpr, 0, 0] : undefined,
        }).promise;
      } catch (_) { /* Seite auslassen */ }
    }
  }

  // ---------------------------------------------------------------- Bedienung
  $('version').textContent = p.versionText || '';
  // ein Knopf je Standort: ein neuer Eintrag in STANDORTE genuegt
  for (const s of STANDORTE) {
    const b = el('button', null, s.name);
    b.type = 'button';
    b.id = 'st-' + s.id;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => standortSetzen(s.id));
    $('standort').append(b);
  }
  $('standort').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const i = STANDORTE.findIndex((s) => s.id === state.standort);
    const n = STANDORTE[(i + (e.key === 'ArrowRight' ? 1 : STANDORTE.length - 1)) % STANDORTE.length];
    standortSetzen(n.id);
    $('st-' + n.id).focus();
  });
  const oeffnen = () => hinzufuegen(() => p.oeffnen());
  $('btn-oeffnen').addEventListener('click', oeffnen);
  $('btn-oeffnen-leer').addEventListener('click', oeffnen);
  const ansichtSetzen = (a) => {
    if (state.ansicht === a) return;
    state.ansicht = a;
    renderAlles();
  };
  for (const a of REITER) $('tab-' + a).addEventListener('click', () => ansichtSetzen(a));
  $('reiter').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const i = REITER.indexOf(state.ansicht);
    const a = REITER[(i + (e.key === 'ArrowRight' ? 1 : REITER.length - 1)) % REITER.length];
    ansichtSetzen(a);
    $('tab-' + a).focus();
  });
  $('btn-unterschrift').addEventListener('click', () => hinzufuegen(() => p.bilderOeffnen()));
  $('btn-speichern').addEventListener('click', speichern);
  $('btn-offen').addEventListener('click', naechsterOffener);
  $('btn-pdf').addEventListener('click', berichteSpeichern);
  $('auswahl-liste').addEventListener('click', () => auswahlSchliessen('liste'));
  $('auswahl-zip').addEventListener('click', () => auswahlSchliessen('zip'));
  $('auswahl-abbrechen').addEventListener('click', () => auswahlSchliessen(null));
  $('auswahl').addEventListener('mousedown', (e) => { if (e.target === $('auswahl')) auswahlSchliessen(null); });
  $('auswahl').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); auswahlSchliessen(null); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      $(document.activeElement === $('auswahl-liste') ? 'auswahl-zip' : 'auswahl-liste').focus();
    }
  });
  $('btn-leeren').addEventListener('click', () => {
    state.dateien = [];
    state.auswahl = null;
    dokumente.clear();
    renderAlles();
  });
  $('btn-zeigen').addEventListener('click', () => { if (state.zuletzt && p.zeigen) p.zeigen(state.zuletzt); });

  p.ziehenEinrichten({
    hinein: () => document.body.classList.add('ziehen'),
    hinaus: () => document.body.classList.remove('ziehen'),
    ablegen: (laden) => {
      document.body.classList.remove('ziehen');
      hinzufuegen(laden);
    },
  });

  window.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || auswahlFertig) return;
    const k = e.key.toLowerCase();
    if (k === 'o') { e.preventDefault(); oeffnen(); }
    if (k === 's') {
      e.preventDefault();
      if (state.ansicht === 'nachweise') speichern();
      else if (state.ansicht === 'stundenkonto') berichteSpeichern();
    }
  });

  if (window.ResizeObserver) {
    let t;
    new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => {
        const w = $('vorschau').clientWidth;
        if (w && Math.abs(w - letzteBreite) > 40 && !$('arbeit').hidden) {
          const { d, n } = aktuell();
          if (d) renderVorschau(d, n);
        }
      }, 250);
    }).observe($('vorschau'));
  }

  // Updates (nur Desktop)
  if (p.updatesEinrichten) {
    p.updatesEinrichten({
      anzeigen(text) {
        $('update-text').textContent = text;
        $('btn-update').hidden = false;
        $('btn-update').disabled = false;
        $('update').hidden = false;
      },
      fortschritt(text) {
        $('update-text').textContent = text;
        $('btn-update').hidden = true;
        $('update').hidden = false;
      },
      fehler(text) {
        $('update-text').textContent = text;
        $('btn-update').hidden = false;
        $('btn-update').disabled = false;
      },
      ungespeichert: () => ungespeichert().length,
      knopf: $('btn-update'),
    });
  }

  renderAlles();

  Promise.resolve(gespeichertesLaden()).catch(() => { /* beim naechsten Speichern noch einmal versuchen */ });

  return { hinzufuegen, state };
}
