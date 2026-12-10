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
const FUELLWOERTER = new Set([
  'unterschrift', 'unterschriften', 'signatur', 'signature', 'sign', 'scan', 'bild', 'foto', 'img', 'image',
  'dr', 'prof', 'frau', 'herr', 'png', 'jpg', 'jpeg',
]);

/** Bestandteile eines Namens, klein und ohne Sonderzeichen: „Anisimova, Viktoriya“ -> [anisimova, viktoriya] */
export function namensTeile(text) {
  return umschreiben(String(text || '').replace(/\.(png|jpe?g|gif|webp|bmp|tiff?)$/i, '')).toLowerCase()
    .split(/[^a-z]+/).filter((t) => t.length >= 2 && !FUELLWOERTER.has(t));
}

/** Vergleichsschluessel: Reihenfolge egal („Viktoriya Anisimova“ = „Anisimova, Viktoriya“) */
export const namensSchluessel = (text) => namensTeile(text).sort().join(' ');

/**
 * Passende Unterschrift zur Fachkraft im Nachweis: gleicher Name (Reihenfolge egal). Sonst eine Unterschrift,
 * deren Name (mindestens Vor- und Nachname) ganz im Namen der Fachkraft steckt, aber nur, wenn das eindeutig ist.
 * @param {{name:string}[]} liste
 */
export function unterschriftZu(fachkraft, liste) {
  const teile = namensTeile(fachkraft);
  if (!teile.length || !liste || !liste.length) return null;
  const schluessel = [...teile].sort().join(' ');
  const genau = liste.filter((u) => namensSchluessel(u.name) === schluessel);
  if (genau.length) return genau[genau.length - 1];
  const menge = new Set(teile);
  const enthalten = liste.filter((u) => {
    const t = namensTeile(u.name);
    return t.length >= 2 && t.every((x) => menge.has(x));
  });
  return enthalten.length === 1 ? enthalten[0] : null;
}
