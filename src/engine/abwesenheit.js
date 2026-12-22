// Abwesenheitsliste eines Kindes aus Kilanka lesen und Krankheitstage bewerten:
// Je nach Standort darf ein Teil der Tage abgerechnet werden, obwohl das Kind krank war.
import { DE, Tag } from './werte.js';
import { gleichesKind, kindKennung } from './namen.js';

// ---------------------------------------------------------------- Liste lesen

const SPALTEN = ['von', 'bis', 'tage', 'grund', 'kommentar'];

/** Spalten der Tabelle, wenn die Zeile ihr Kopf ist („Von | Bis | Tage | Grund | Kommentar“) */
function tabellenKopf(line) {
  const spalten = SPALTEN.map((name) => ({ name, run: line.runs.find((r) => r.normalized === name) })).filter((s) => s.run);
  return ['von', 'bis', 'grund'].every((x) => spalten.some((s) => s.name === x)) ? spalten.map((s) => ({ name: s.name, x: s.run.minX })) : null;
}

/** Text der Zeile je Spalte */
function zellen(line, spalten) {
  const out = {};
  for (const r of line.runs) {
    const s = spalten.filter((x) => x.x <= r.minX + 3).pop();
    if (s) out[s.name] = out[s.name] ? `${out[s.name]} ${r.text}` : r.text;
  }
  return out;
}

/** Seite einer Abwesenheitsliste (auch Folgeseite ohne Titel) */
export const istAbwesenheitsSeite = (seite) => seite.lines.some((l) => tabellenKopf(l));

/**
 * Abwesenheitslisten aus den Seiten einer PDF: je Kind Name, Zeitraum und Eintraege (Von, Bis, Grund, Kommentar).
 * @returns {{name:string, von:Tag, bis:Tag, eintraege:{von:Tag, bis:Tag, grund:string, kommentar:string}[]}[]}
 */
export function abwesenheitslisten(seiten) {
  const listen = [];
  for (const { lines } of seiten) {
    const k = lines.findIndex((l) => tabellenKopf(l));
    if (k < 0) continue;
    const spalten = tabellenKopf(lines[k]);
    // Titel: „Name … 01.12.2026 bis 31.12.2026“; ohne Titel geht die Liste der vorigen Seite weiter
    for (const l of lines.slice(0, k)) {
      const zeitraum = l.runs.map((r) => Tag.parseRange(r.text)).find(Boolean);
      const name = l.runs.find((r) => !Tag.parseRange(r.text));
      if (zeitraum && name) listen.push({ name: name.text, von: zeitraum[0], bis: zeitraum[1], eintraege: [] });
    }
    const liste = listen[listen.length - 1];
    if (!liste) continue;
    let y = null;
    for (const l of lines.slice(k + 1)) {
      const z = zellen(l, spalten);
      const von = z.von ? Tag.parseAtStart(z.von) : null;
      const size = l.runs[0].size;
      if (von) {
        liste.eintraege.push({ von, bis: (z.bis && Tag.parseAtStart(z.bis)) || von, grund: z.grund || '', kommentar: z.kommentar || '' });
        y = l.y;
      } else if (y !== null && y - l.y <= 2.2 * size) {
        // Text laeuft in der Zelle weiter
        const e = liste.eintraege[liste.eintraege.length - 1];
        for (const s of ['grund', 'kommentar']) if (z[s]) e[s] = `${e[s]} ${z[s]}`.trim();
        y = l.y;
      }
    }
  }
  return listen;
}

// ---------------------------------------------------------------- Krankheitstage

/** „Krank SGB VIII“, „§ 35a SGB VIII“, „SGB 8“ -> 'VIII'; ebenso 'IX'; sonst null */
export function sgbAus(text) {
  const m = /\bSGB\s*(VIII|IX|8|9)(?![IVX\d])/i.exec(text || '');
  return m ? { 8: 'VIII', 9: 'IX' }[m[1]] || m[1].toUpperCase() : null;
}

/**
 * Schultage (Montag bis Freitag), an denen das Kind krank war, aufsteigend. Steht das SGB nur in einem Teil der
 * Eintraege, gilt es fuer alle.
 * @returns {{tag:Tag, sgb:string|null}[]}
 */
export function krankeSchultage(listen) {
  const tage = new Map();
  for (const e of listen.flatMap((l) => l.eintraege)) {
    if (!/\bkrank\b/i.test(e.grund)) continue;
    const sgb = sgbAus(e.grund) || sgbAus(e.kommentar);
    for (let t = e.von; t.key <= e.bis.key; t = t.naechster) {
      if (t.wochentag > 4) continue;
      const alt = tage.get(t.key);
      tage.set(t.key, { tag: t, sgb: (alt && alt.sgb) || sgb });
    }
  }
  const bekannt = new Set([...tage.values()].map((k) => k.sgb).filter(Boolean));
  const einziges = bekannt.size === 1 ? [...bekannt][0] : null;
  return [...tage.values()].map((k) => ({ ...k, sgb: k.sgb || einziges })).sort((a, b) => a.tag.key - b.tag.key);
}

/**
 * Welche Krankheitstage duerfen abgerechnet werden? Die Grenze gilt je Kalendermonat, die ersten Tage zaehlen.
 * Ein Tag ohne Schulbegleitung (0 Std.) verbraucht sie nicht. Ist das SGB unbekannt, gilt der kleinere Wert.
 * @param {{tag:Tag, sgb:string|null}[]} tage aufsteigend
 * @param {{VIII:number, IX:number}} grenzen Tage je Monat
 * @param {(tag:Tag) => number|null} stunden Stunden (centi) an diesem Tag, null = unbekannt
 */
export function bewerteKrankheit(tage, grenzen, stunden) {
  const verbraucht = new Map();
  return tage.map((k) => {
    const monat = k.tag.year * 100 + k.tag.month;
    const n = verbraucht.get(monat) || 0;
    const grenze = k.sgb ? grenzen[k.sgb] : Math.min(...Object.values(grenzen));
    const zaehlt = n < grenze && stunden(k.tag) !== 0;
    if (zaehlt) verbraucht.set(monat, n + 1);
    return { ...k, zaehlt };
  });
}

/** an diesem Tag war alles wie geplant: Taetigkeit „Schulbegleitung“ ohne „Abweichende Zeit“ */
const istNormal = (inhalt) => /^schulbegleit/i.test(inhalt || '') && !/abweich/i.test(inhalt);

/** Stunden (centi) eines Eintrags im Nachweis */
export const stundenVon = (e) => (e.stunden !== null ? e.stunden : e.minuten !== null ? DE.centiFromMinutes(e.minuten) : 0);

/**
 * Stunden, die an diesem Tag geplant waren: wie am gleichen Wochentag, an dem alles normal lief. Tage ohne Bemerkung
 * gehen vor, dann der haeufigste Wert, dann der naechstgelegene Tag.
 * @param {Tag} tag
 * @param {{tag:Tag, stunden:number|null, minuten:number|null, inhalt:string, bemerkung:string}[]} eintraege
 * @returns {{centi:number, wie:Tag}|null}
 */
export function normaleStunden(tag, eintraege) {
  const tage = new Map();
  for (const e of eintraege) {
    if (e.tag.wochentag !== tag.wochentag) continue;
    const d = tage.get(e.tag.key) || { tag: e.tag, centi: 0, normal: true, bemerkung: false };
    d.centi += stundenVon(e);
    d.normal = d.normal && istNormal(e.inhalt);
    d.bemerkung = d.bemerkung || !!e.bemerkung;
    tage.set(e.tag.key, d);
  }
  let k = [...tage.values()].filter((d) => d.normal && d.centi > 0);
  if (k.some((d) => !d.bemerkung)) k = k.filter((d) => !d.bemerkung);
  if (!k.length) return null;
  const wieOft = (d) => k.filter((x) => x.centi === d.centi).length;
  const abstand = (d) => Math.abs(d.tag.ordinal - tag.ordinal);
  k.sort((a, b) => wieOft(b) - wieOft(a) || abstand(a) - abstand(b));
  return { centi: k[0].centi, wie: k[0].tag };
}

/** Abwesenheitsliste gehoert zum Nachweis: gleiches Kind, Zeitraum ueberschneidet sich */
export const gehoertZu = (liste, { name, von, bis }) => gleichesKind(liste.name, name) && liste.von.key <= bis.key && liste.bis.key >= von.key;

/**
 * Krankheitstage zu einem Nachweis: welche zaehlen, mit wie vielen Stunden, und was auffaellt.
 * @param {{name:string, von:Tag, bis:Tag, eintraege:object[]}} nachweis
 * @param {object[]} listen Abwesenheitslisten (auch die anderer Kinder)
 * @param {{VIII:number, IX:number}} grenzen abrechenbare Tage je Monat
 * @param {{sgbRechnung?:string|null, vergleich?:{name:string, eintraege:object[]}[], krankStunden?:object[]}} [opt]
 *   vergleich: Eintraege aus anderen Nachweisen, krankStunden: von Hand eingetragen
 * @returns {{liste:string, krankheit:object|null}} liste: 'da', 'teil' (deckt nicht den ganzen Zeitraum ab) oder 'fehlt'
 */
export function krankheitFuer(nachweis, listen, grenzen, { sgbRechnung = null, vergleich = [], krankStunden = [] } = {}) {
  const { name, von, bis, eintraege } = nachweis;
  const passend = listen.filter((l) => gehoertZu(l, nachweis));
  if (!passend.length) return { liste: 'fehlt', krankheit: null };
  const eigene = listen.filter((l) => gleichesKind(l.name, name)); // auch andere Zeitraeume: die Grenze gilt je Monat
  const kranke = krankeSchultage(eigene).map((k) => ({ ...k, sgb: k.sgb || sgbRechnung }));
  const krankKeys = new Set(kranke.map((k) => k.tag.key));
  const ohneKranke = eintraege.filter((e) => !krankKeys.has(e.tag.key));
  const andere = vergleich.filter((v) => gleichesKind(v.name, name)).flatMap((v) => v.eintraege).filter((e) => !krankKeys.has(e.tag.key));
  const stunden = new Map(kranke.map(({ tag }) => {
    const imNachweis = eintraege.filter((e) => e.tag.key === tag.key).reduce((s, e) => s + stundenVon(e), 0);
    const hand = gemerkteStunden(krankStunden, name, tag);
    if (imNachweis) return [tag.key, { centi: imNachweis, art: 'nachweis', wie: null }];
    if (hand !== null) return [tag.key, { centi: hand, art: 'hand', wie: null }];
    const normal = normaleStunden(tag, ohneKranke) || normaleStunden(tag, andere);
    return [tag.key, normal ? { ...normal, art: 'normal' } : { centi: null, art: 'offen', wie: null }];
  }));
  const tage = bewerteKrankheit(kranke, grenzen, (t) => stunden.get(t.key).centi)
    .filter((k) => k.tag.key >= von.key && k.tag.key <= bis.key)
    .map((k) => ({ ...k, ...stunden.get(k.tag.key) }));
  const sgb = tage.length ? tage[0].sgb : null;
  return {
    liste: passend.some((l) => l.von.key <= von.key && l.bis.key >= bis.key) ? 'da' : 'teil',
    krankheit: {
      tage,
      sgb,
      grenze: sgb ? grenzen[sgb] : Math.min(...Object.values(grenzen)),
      zusatz: tage.filter((k) => k.zaehlt && k.art !== 'nachweis' && k.centi).map(({ tag, centi }) => ({ tag, centi })),
      offen: tage.filter((k) => k.zaehlt && k.art === 'offen'),
      konflikt: tage.filter((k) => !k.zaehlt && k.art === 'nachweis'),
    },
  };
}

// ---------------------------------------------------------------- Stunden von Hand

/** von Hand eingetragene Stunden (centi) fuer einen Krankheitstag, sonst null */
export function gemerkteStunden(liste, kind, tag) {
  const e = liste.find((x) => x.kind === kindKennung(kind) && x.tag === tag.iso);
  return e ? e.centi : null;
}

/** merkt sich die Stunden fuer einen Krankheitstag; null = wieder automatisch */
export function stundenMerken(liste, kind, tag, centi) {
  const k = kindKennung(kind), t = tag.iso;
  const rest = liste.filter((x) => x.kind !== k || x.tag !== t);
  return centi === null ? rest : [...rest, { kind: k, tag: t, centi }];
}
