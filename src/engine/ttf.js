// TrueType-Teilmenge zum Einbetten in eine PDF: nicht benutzte Glyphen werden geleert.
// Die Glyphnummern bleiben gleich (die PDF adressiert Glyphen direkt ueber ihre Nummer).

const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const i16 = (b, o) => { const v = u16(b, o); return v & 0x8000 ? v - 0x10000 : v; };
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
function setze32(b, o, v) {
  b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255;
}
const auf4 = (n) => (n + 3) & ~3;

function pruefsumme(b, start, laenge) {
  let s = 0;
  const ende = start + auf4(laenge);
  for (let o = start; o < ende; o += 4) {
    const w = ((b[o] || 0) << 24 | (b[o + 1] || 0) << 16 | (b[o + 2] || 0) << 8 | (b[o + 3] || 0)) >>> 0;
    s = (s + w) >>> 0;
  }
  return s;
}

/**
 * @param {Uint8Array} ttf vollstaendige TrueType-Datei (glyf/loca)
 * @param {Iterable<number>} benutzt Glyphnummern, die gebraucht werden
 * @returns {Uint8Array} TrueType-Datei, in der nur diese Glyphen (und ihre Bestandteile) Umrisse haben
 */
export function ttfTeilmenge(ttf, benutzt) {
  const anzahlTabellen = u16(ttf, 4);
  const tabellen = [];
  for (let i = 0; i < anzahlTabellen; i++) {
    const o = 12 + i * 16;
    tabellen.push({
      tag: String.fromCharCode(ttf[o], ttf[o + 1], ttf[o + 2], ttf[o + 3]),
      offset: u32(ttf, o + 8),
      laenge: u32(ttf, o + 12),
    });
  }
  const t = Object.fromEntries(tabellen.map((x) => [x.tag, x]));
  if (!t.head || !t.loca || !t.glyf || !t.maxp) throw new Error('keine TrueType-Schrift mit glyf-Tabelle');
  const langeLoca = i16(ttf, t.head.offset + 50) === 1;
  const anzahl = u16(ttf, t.maxp.offset + 4);
  const loca = (g) => (langeLoca ? u32(ttf, t.loca.offset + 4 * g) : u16(ttf, t.loca.offset + 2 * g) * 2);

  // zusammengesetzte Glyphen (z. B. ä = a + ¨) brauchen ihre Bestandteile
  const behalten = new Set([0]);
  const offen = [];
  for (const g of benutzt) if (g >= 0 && g < anzahl && !behalten.has(g)) { behalten.add(g); offen.push(g); }
  offen.push(0);
  while (offen.length) {
    const g = offen.pop();
    const a = loca(g);
    const e = loca(g + 1);
    if (e <= a) continue;
    const p = t.glyf.offset + a;
    if (i16(ttf, p) >= 0) continue; // einfache Glyphe
    let q = p + 10;
    for (let n = 0; n < 64; n++) {
      const flags = u16(ttf, q);
      const teil = u16(ttf, q + 2);
      if (teil < anzahl && !behalten.has(teil)) { behalten.add(teil); offen.push(teil); }
      q += 4 + (flags & 0x0001 ? 4 : 2);
      if (flags & 0x0008) q += 2;
      else if (flags & 0x0040) q += 4;
      else if (flags & 0x0080) q += 8;
      if (!(flags & 0x0020)) break;
    }
  }

  // neue glyf- und loca-Tabelle (Glyphen werden unveraendert kopiert, Ausrichtung bleibt erhalten)
  const neueLoca = new Array(anzahl + 1);
  let glyfLaenge = 0;
  for (let g = 0; g < anzahl; g++) {
    neueLoca[g] = glyfLaenge;
    if (behalten.has(g)) glyfLaenge += Math.max(0, loca(g + 1) - loca(g));
  }
  neueLoca[anzahl] = glyfLaenge;
  const glyf = new Uint8Array(glyfLaenge);
  for (let g = 0; g < anzahl; g++) {
    if (!behalten.has(g)) continue;
    const a = loca(g);
    const e = loca(g + 1);
    if (e > a) glyf.set(ttf.subarray(t.glyf.offset + a, t.glyf.offset + e), neueLoca[g]);
  }
  const locaDaten = new Uint8Array((anzahl + 1) * (langeLoca ? 4 : 2));
  for (let g = 0; g <= anzahl; g++) {
    if (langeLoca) setze32(locaDaten, 4 * g, neueLoca[g]);
    else { locaDaten[2 * g] = (neueLoca[g] >> 9) & 255; locaDaten[2 * g + 1] = (neueLoca[g] >> 1) & 255; }
  }

  // Datei zusammensetzen: Verzeichnis, dann die Tabellen (je auf 4 Bytes ausgerichtet)
  const daten = tabellen.map((x) => {
    if (x.tag === 'glyf') return glyf;
    if (x.tag === 'loca') return locaDaten;
    return ttf.slice(x.offset, x.offset + x.laenge);
  });
  const kopf = 12 + 16 * anzahlTabellen;
  const gesamt = daten.reduce((s, d) => s + auf4(d.length), kopf);
  const out = new Uint8Array(gesamt);
  out.set(ttf.subarray(0, 12), 0);
  let pos = kopf;
  let headOffset = -1;
  tabellen.forEach((x, i) => {
    const d = daten[i];
    if (x.tag === 'head') {
      setze32(d, 8, 0); // checkSumAdjustment wird unten neu berechnet
      headOffset = pos;
    }
    out.set(d, pos);
    const o = 12 + i * 16;
    out.set(ttf.subarray(o, o + 4), o);
    setze32(out, o + 4, pruefsumme(out, pos, d.length));
    setze32(out, o + 8, pos);
    setze32(out, o + 12, d.length);
    pos += auf4(d.length);
  });
  if (headOffset >= 0) setze32(out, headOffset + 8, (0xB1B0AFBA - pruefsumme(out, 0, out.length)) >>> 0);
  return out;
}
