// Namen umschreiben und vergleichen (Umlaute, Akzente, Sonderbuchstaben, Kyrillisch).
// Gebraucht fuer Dateinamen der Auswertungen und um Unterschriften der richtigen Fachkraft zuzuordnen.

// Buchstaben, die sich nicht in Grundbuchstabe + Akzent zerlegen lassen, und Kyrillisch
export const UMSCHRIFT = {
  Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ð: 'D', ð: 'd',
  Ø: 'O', ø: 'o', Æ: 'Ae', æ: 'ae', Œ: 'Oe', œ: 'oe', ı: 'i', Þ: 'Th', þ: 'th', Ħ: 'H', ħ: 'h',
  Ё: 'Yo', ё: 'yo', Є: 'Ye', є: 'ye', І: 'I', і: 'i', Ї: 'Yi', ї: 'yi', Ґ: 'G', ґ: 'g',
};
'A B V G D E Zh Z I Y K L M N O P R S T U F Kh Ts Ch Sh Shch - Y - E Yu Ya'.split(' ').forEach((l, i) => {
  const gross = String.fromCharCode(0x410 + i); // А bis Я
  UMSCHRIFT[gross] = l === '-' ? '' : l;
  UMSCHRIFT[gross.toLowerCase()] = l === '-' ? '' : l.toLowerCase();
});

// kombinierende Akzente (U+0300 bis U+036F)
const AKZENTE = new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`, 'g');

/** Text in lateinische Grundbuchstaben umschreiben: „Łucja Müller“ -> „Lucja Mueller“ */
export function umschreiben(text) {
  return [...String(text || '').normalize('NFC')].map((c) => UMSCHRIFT[c] ?? c).join('')
    .normalize('NFD').replace(AKZENTE, '');
}

// Woerter, die oft in Dateinamen von Unterschriften stehen, aber nicht zum Namen gehoeren
// (nur Woerter, die kaum als Nachname vorkommen; „Unterschrift…“ und „Signatur…“ in allen Formen)
const FUELL_ANFANG = ['unterschr', 'signat'];
const FUELLWOERTER = new Set([
  'sign', 'signed', 'scan', 'scans', 'gescannt', 'foto', 'photo', 'img', 'image', 'kopie', 'copy', 'final',
  'version', 'datei', 'png', 'jpg', 'jpeg', 'dr', 'prof', 'frau', 'herr',
]);
const istFuellwort = (t) => FUELLWOERTER.has(t) || FUELL_ANFANG.some((a) => t.startsWith(a));
const ENDUNG = /\.(png|jpe?g|gif|webp|bmp|tiff?)$/i;

/** alle Woerter eines Namens oder Dateinamens, klein, ohne Sonderzeichen; „AnisimovaViktoriya“ wird getrennt */
function woerter(text) {
  return umschreiben(String(text || '').replace(ENDUNG, '')).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
    .split(/[^a-z]+/).filter((t) => t.length >= 2);
}

/** Bestandteile eines Namens ohne Füllwörter: „Anisimova_Viktoriya_Unterschrift“ -> [anisimova, viktoriya] */
export const namensTeile = (text) => woerter(text).filter((t) => !istFuellwort(t));

/** Vergleichsschluessel: Reihenfolge egal („Viktoriya Anisimova“ = „Anisimova, Viktoriya“) */
export const namensSchluessel = (text) => namensTeile(text).sort().join(' ');

const kindName = (name) => String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();

/** ist das dasselbe Kind? Kilanka schreibt den Namen in allen Dateien gleich */
export const gleichesKind = (a, b) => !!kindName(a) && kindName(a) === kindName(b);

/** Kennung eines Kindes zum Speichern. Sein Name steht damit nicht lesbar in der Datei der App. */
export function kindKennung(name) {
  let a = 2166136261, b = 5381;
  for (const c of new TextEncoder().encode(kindName(name))) {
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = (Math.imul(b, 33) ^ c) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Name zum Anzeigen: ohne Endung, Füllwörter und Nummern („Unterschrift_Anisimova_Viktoriya (2).png“ -> „Anisimova Viktoriya“) */
export function anzeigeName(name) {
  const teile = String(name || '').replace(ENDUNG, '').replace(/([a-zäöüß])([A-ZÄÖÜ])/g, '$1 $2')
    .split(/[\s_]+/).filter(Boolean);
  const bleiben = teile.filter((w) => {
    const t = woerter(w);
    return t.length && !t.every(istFuellwort);
  });
  return (bleiben.length ? bleiben : teile).join(' ').replace(/^[\s,;.\-–]+|[\s,;.\-–]+$/g, '');
}

/**
 * Unterschriften, die zur Fachkraft im Nachweis passen. Im Dateinamen müssen der Nachname und mindestens ein
 * Vorname vollständig stehen; weitere Wörter (z. B. „Unterschrift“), Reihenfolge, Unterstriche, Groß- und
 * Kleinschreibung und Umlaute sind egal. Kilanka schreibt die Fachkraft als „Nachname, Vorname“.
 * Am besten passt die Unterschrift mit den wenigsten zusätzlichen Wörtern. Passen mehrere verschiedene
 * gleich gut, wird keine genommen (lieber keine Unterschrift als die falsche).
 * @param {{name:string}[]} liste
 * @returns {{treffer: object|null, mehrdeutig: object[]}}
 */
export function unterschriftSuchen(fachkraft, liste) {
  const leer = { treffer: null, mehrdeutig: [] };
  if (!fachkraft || !liste || !liste.length) return leer;
  const text = String(fachkraft);
  const komma = text.indexOf(',');
  const nach = komma >= 0 ? namensTeile(text.slice(0, komma)) : [];
  const vor = komma >= 0 ? namensTeile(text.slice(komma + 1)) : [];
  const alle = komma >= 0 ? [...nach, ...vor] : namensTeile(text);
  if (!alle.length) return leer;
  const kandidaten = [];
  for (const u of liste) {
    const roh = new Set(woerter(u.name));
    const teile = namensTeile(u.name);
    let passt = nach.length && vor.length
      ? nach.every((t) => roh.has(t)) && vor.some((t) => roh.has(t))
      : alle.length >= 2 && alle.every((t) => roh.has(t));
    // Name der Unterschrift (mind. 2 Teile) steckt ganz im Namen der Fachkraft (z. B. ohne zweiten Vornamen)
    if (!passt && teile.length >= 2 && teile.every((t) => alle.includes(t))) passt = true;
    if (!passt) continue;
    kandidaten.push({ u, extra: teile.filter((t) => !alle.includes(t)).length, fehlend: alle.filter((t) => !roh.has(t)).length });
  }
  if (!kandidaten.length) return leer;
  kandidaten.sort((a, b) => a.extra - b.extra || a.fehlend - b.fehlend);
  const beste = kandidaten.filter((k) => k.extra === kandidaten[0].extra && k.fehlend === kandidaten[0].fehlend);
  if (new Set(beste.map((k) => namensSchluessel(k.u.name))).size > 1) return { treffer: null, mehrdeutig: beste.map((k) => k.u) };
  return { treffer: beste[beste.length - 1].u, mehrdeutig: [] }; // dieselbe Person mehrfach: die zuletzt hinzugefuegte
}

/** passende Unterschrift oder null */
export const unterschriftZu = (fachkraft, liste) => unterschriftSuchen(fachkraft, liste).treffer;
