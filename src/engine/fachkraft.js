// Betreuende Fachkraft: Namen aus dem Feld im Nachweis trennen.
// Kilanka nennt dort alle zustaendigen Mitarbeiter, manchmal auch ehemalige.
import { namensSchluessel, kindKennung } from './namen.js';

/** Vergleichsschluessel; Schriften ohne Umschrift (z. B. Arabisch) werden woertlich verglichen */
const schluessel = (name) => namensSchluessel(name) || name.toLowerCase();

const TRENNER = /\s*[;/|•·]\s*|\s+(?:und|&)\s+/;
const kommas = (t) => (t.match(/,/g) || []).length;

/**
 * „Müller, Anna, Schmidt, Jonas“ (auch mit Zeilenumbruch) -> je zwei Teile sind ein Name.
 * Geht das nicht auf: „Anna Müller, Jonas Schmidt, Max Muster“ -> jeder Teil ist ein Name, sonst null.
 */
function aufzaehlung(zeilen) {
  const teile = zeilen.join(' ').split(',').map((t) => t.trim()).filter(Boolean);
  if (teile.length % 2) return teile.every((t) => t.includes(' ')) ? teile : null;
  const namen = [];
  for (let i = 0; i < teile.length; i += 2) namen.push(`${teile[i]}, ${teile[i + 1]}`);
  return namen;
}

/** ein Name je Zeile; eine Zeile ohne Komma oder nach einem Komma am Ende setzt den Namen davor fort */
function jeZeile(zeilen) {
  const namen = [];
  for (const z of zeilen) {
    const letzter = namen[namen.length - 1];
    if (letzter !== undefined && (letzter.endsWith(',') || !letzter.includes(',') || !z.includes(','))) namen[namen.length - 1] = `${letzter} ${z}`;
    else namen.push(z);
  }
  return namen;
}

/**
 * Namen aus dem Feld „Betreuende Fachkraft“ („Nachname, Vorname“). Mehrere stehen je Zeile oder durchlaufend mit
 * Komma, Semikolon oder Schrägstrich; lange Namen können umbrechen. Dieselbe Person zählt einmal.
 * @param {string[]} zeilen Textzeilen im Feld
 * @returns {string[]}
 */
export function namenTrennen(zeilen) {
  const z = zeilen.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const text = z.join(' ');
  let namen;
  if (TRENNER.test(text)) namen = text.split(TRENNER);
  else {
    const durchlaufend = z.some((t, i) => kommas(t) > 1 || (i < z.length - 1 && t.endsWith(',')));
    namen = (durchlaufend && aufzaehlung(z)) || jeZeile(z);
  }
  const gesehen = new Set();
  return namen.map((n) => n.replace(/^[\s,]+|[\s,]+$/g, '')).filter((n) => {
    if (!n || gesehen.has(schluessel(n))) return false;
    gesehen.add(schluessel(n));
    return true;
  });
}

// ---------------------------------------------------------------- Auswahl bei mehreren Namen

/**
 * Gemerkte Auswahl fuer einen Nachweis, in dem mehrere Fachkraefte stehen. Sie gilt fuer den Monat, in dem sie getroffen
 * wurde, und danach weiter, bis im Nachweis eine neue Person steht. Fuer fruehere Monate gilt sie nicht.
 * @param {{kind:string, monat:string, name:string, namen:string[]}[]} merkliste
 * @param {{kind:string, monat:string, namen:string[]}} nachweis Name des Kindes, Monat „JJJJ-MM“, Namen im Nachweis
 * @returns {{name:string, aus:string|null}|null} aus: Monat, aus dem die Auswahl uebernommen ist
 */
export function gemerkteFachkraft(merkliste, { kind, monat, namen }) {
  const k = kindKennung(kind);
  const eigene = merkliste.filter((e) => e.kind === k);
  const imNachweis = (name) => namen.find((n) => schluessel(n) === schluessel(name));
  const genau = eigene.find((e) => e.monat === monat);
  const quelle = genau || eigene.filter((e) => e.monat && e.monat < monat).sort((x, y) => y.monat.localeCompare(x.monat))[0];
  const name = quelle && imNachweis(quelle.name);
  if (!name) return null;
  if (genau) return { name, aus: null };
  const bekannt = new Set(quelle.namen.map(schluessel));
  return namen.every((n) => bekannt.has(schluessel(n))) ? { name, aus: quelle.monat } : null;
}

/** merkt sich, wer im Nachweis betreut hat; ersetzt die Auswahl fuer dasselbe Kind und denselben Monat */
export function fachkraftMerken(merkliste, { kind, monat, namen }, name) {
  const k = kindKennung(kind);
  return [...merkliste.filter((e) => e.kind !== k || e.monat !== monat), { kind: k, monat, name, namen: [...namen] }];
}
