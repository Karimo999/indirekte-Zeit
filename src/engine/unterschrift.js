// Unterschrift der Fachkraft in den Leistungsnachweis setzen:
// Feld „die Richtigkeit bestätigt“ mit der Linie darüber finden, eine vorhandene Unterschrift erkennen,
// Platz und Größe wie bei Kilanka bestimmen (Kilanka setzt die Unterschrift ca. 28 pt hoch, 1,75 pt über die Linie).
import { zlibSync, unzlibSync } from 'fflate';

export const UNTERSCHRIFT = {
  hoehe: 28, // hoechste Hoehe der Unterschrift (pt)
  abstand: 1.75, // Abstand ueber der Linie (pt)
  reserve: 32, // so viel Platz ueber der Linie bleibt frei (auch fuer eine Unterschrift von Hand)
  mindestens: 14, // kleiner wird keine Unterschrift gesetzt
};

const istFeldText = (n) => n.startsWith('die richtigkeit bestatigt') || n.startsWith('richtigkeit bestatigt')
  || /^unterschrift (der )?(betreuenden? )?fachkraft/.test(n);

/**
 * Unterschriftsfeld eines Nachweises: Beschriftung („die Richtigkeit bestätigt:“) und die Linie darüber
 * (als Strich oder, wie bei Kilanka, als schmale Fläche).
 * @param {object} seite Text und Grafik einer Seite (seitenDaten)
 * @param {number} [unterhalb] nur Beschriftungen unterhalb dieser y-Koordinate (z. B. unter der Summenzeile)
 * @returns {{seite:number, x1:number, x2:number, y:number}|null} y = Oberkante der Linie
 */
export function unterschriftsFeld(seite, unterhalb = Infinity) {
  for (const l of seite.lines) {
    for (const label of l.runs) {
      if (!istFeldText(label.normalized) || !(label.y < unterhalb)) continue;
      const mitte = (label.minX + label.maxX) / 2;
      const s = label.size || 9;
      let best = null;
      for (const g of seite.grafik) {
        let x1, x2, y;
        if (g.art === 'linie' && !g.kurve && Math.abs(g.y1 - g.y2) < 0.3) {
          x1 = Math.min(g.x1, g.x2); x2 = Math.max(g.x1, g.x2); y = Math.max(g.y1, g.y2) + (g.lw || 0) / 2;
        } else if (g.art === 'flaeche' && g.y2 - g.y1 <= 1.6) {
          x1 = g.x1; x2 = g.x2; y = g.y2;
        } else continue;
        if (x2 - x1 < 30 || mitte < x1 || mitte > x2) continue;
        const abstand = y - label.y;
        if (abstand < 0.4 * s || abstand > 3.2 * s) continue;
        if (!best || y < best.y) best = { x1, x2, y };
      }
      if (best) return { seite: label.page, ...best };
    }
  }
  return null;
}

/** Bereich über der Linie, der für die Unterschrift frei bleibt */
export const unterschriftsBereich = (feld) => ({
  seite: feld.seite, x1: feld.x1, x2: feld.x2, y1: feld.y, y2: feld.y + UNTERSCHRIFT.reserve,
});

/** Steht im Feld schon eine Unterschrift (Bild oder von Hand gezeichnete Linien)? */
export function hatUnterschrift(seite, feld) {
  const b = unterschriftsBereich(feld);
  const drin = (g) => Math.min(g.x1, g.x2) < b.x2 && Math.max(g.x1, g.x2) > b.x1
    && Math.min(g.y1, g.y2) < b.y2 && Math.max(g.y1, g.y2) > b.y1 + 0.3;
  if (seite.grafik.some((g) => g.art === 'bild' && drin(g))) return true;
  return seite.grafik.filter((g) => g.art === 'linie' && g.kurve && drin(g)).length >= 3;
}

/**
 * Position der Unterschrift: mittig über der Linie, so hoch wie bei Kilanka (höchstens 28 pt), nie breiter als
 * die Linie und nie in Text oder Linien darüber.
 * @param {object} seite Text und Grafik der Seite
 * @param {{x1:number, x2:number, y:number, seite:number}} feld
 * @param {{breite:number, hoehe:number}} bild Größe des Bildes in Pixeln (nur das Seitenverhältnis zählt)
 * @param {{x1:number, x2:number, y1:number, y2:number}[]} [hindernisse] weitere belegte Bereiche (z. B. neue Zeilen)
 * @returns {{seite:number, x:number, y:number, breite:number, hoehe:number}|null}
 */
export function unterschriftPlatz(seite, feld, bild, hindernisse = []) {
  const unten = feld.y + UNTERSCHRIFT.abstand;
  let oben = unten + UNTERSCHRIFT.hoehe;
  let blockiert = false;
  const pruefe = (x1, x2, y1, y2) => {
    if (!(x1 < feld.x2 && x2 > feld.x1)) return; // nicht ueber der Linie
    if (y2 <= unten) return; // darunter (Linie, Beschriftung)
    if (y1 < unten + 0.5) { blockiert = true; return; } // reicht durch den Bereich hindurch
    if (y1 - 2 < oben) oben = y1 - 2;
  };
  for (const g of seite.glyphs) {
    if (!g.text || !g.text.trim()) continue;
    pruefe(Math.min(g.x, g.x2), Math.max(g.x, g.x2), g.y - 0.22 * g.size, g.y + 0.78 * g.size);
  }
  const [mx1, my1, mx2, my2] = seite.mediaBox || [0, 0, 595, 842];
  const seitenFlaeche = Math.abs((mx2 - mx1) * (my2 - my1));
  for (const g of seite.grafik) {
    const lw = g.lw ? g.lw / 2 : 0;
    const x1 = Math.min(g.x1, g.x2) - lw, x2 = Math.max(g.x1, g.x2) + lw;
    const y1 = Math.min(g.y1, g.y2) - lw, y2 = Math.max(g.y1, g.y2) + lw;
    if (g.art === 'flaeche' && (x2 - x1) * (y2 - y1) > 0.25 * seitenFlaeche) continue; // Seitenhintergrund
    pruefe(x1, x2, y1, y2);
  }
  for (const h of hindernisse) pruefe(h.x1, h.x2, h.y1, h.y2);
  if (blockiert || oben - unten < UNTERSCHRIFT.mindestens) return null;
  const verhaeltnis = bild.breite / bild.hoehe;
  let h = oben - unten;
  let w = h * verhaeltnis;
  const maxBreite = feld.x2 - feld.x1;
  if (w > maxBreite) {
    w = maxBreite;
    h = w / verhaeltnis;
  }
  return { seite: feld.seite, x: (feld.x1 + feld.x2) / 2 - w / 2, y: unten, breite: w, hoehe: h };
}

// ---------------------------------------------------------------- Speichern

function zuBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function ausBase64(text) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/**
 * Unterschriften als Text (JSON) zum Speichern: Name, Größe, Tintenfarbe und Deckkraft je Pixel (komprimiert).
 * Dazu, was in der App ausgewählt oder eingetragen wurde: Fachkraft bei mehreren Namen (fachkraft.js) und Stunden
 * für Krankheitstage (abwesenheit.js).
 * @param {{name:string, breite:number, hoehe:number, farbe:number[], alpha:Uint8Array, datum?:string}[]} liste
 * @param {{fachkraefte?:object[], krankStunden?:object[]}} [gemerkt]
 */
export function unterschriftenAlsText(liste, { fachkraefte = [], krankStunden = [] } = {}) {
  return JSON.stringify({
    version: 1,
    unterschriften: liste.map((u) => ({
      name: u.name, breite: u.breite, hoehe: u.hoehe, farbe: u.farbe, datum: u.datum || null,
      alpha: zuBase64(zlibSync(u.alpha, { level: 9 })),
    })),
    fachkraefte, krankStunden,
  });
}

/** Liste aus dem gespeicherten Text; leer, wenn er fehlt oder kaputt ist */
function gespeicherteListe(text, feld) {
  try {
    const daten = JSON.parse(text);
    return daten && Array.isArray(daten[feld]) ? daten[feld] : [];
  } catch (_) {
    return [];
  }
}

/** Gespeicherte Unterschriften lesen; kaputte Einträge werden ausgelassen */
export function unterschriftenAusText(text) {
  const out = [];
  for (const u of gespeicherteListe(text, 'unterschriften')) {
    try {
      const breite = Math.round(u.breite), hoehe = Math.round(u.hoehe);
      if (!u.name || !(breite > 0) || !(hoehe > 0)) continue;
      const alpha = unzlibSync(ausBase64(u.alpha));
      if (alpha.length !== breite * hoehe) continue;
      const farbe = Array.isArray(u.farbe) && u.farbe.length >= 3
        ? u.farbe.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(x) || 0))) : [0, 0, 0];
      out.push({ name: String(u.name), breite, hoehe, farbe, alpha, datum: u.datum || null });
    } catch (_) { /* Eintrag auslassen */ }
  }
  return out;
}
/** Gespeicherte Auswahl der Fachkräfte und Stunden für Krankheitstage lesen; kaputte Einträge werden ausgelassen */
export function gemerktesAusText(text) {
  const istText = (...x) => x.every((t) => typeof t === 'string');
  return {
    fachkraefte: gespeicherteListe(text, 'fachkraefte')
      .filter((e) => e && istText(e.kind, e.monat, e.name) && Array.isArray(e.namen) && istText(...e.namen))
      .map(({ kind, monat, name, namen }) => ({ kind, monat, name, namen })),
    krankStunden: gespeicherteListe(text, 'krankStunden')
      .filter((e) => e && istText(e.kind, e.tag) && Number.isInteger(e.centi) && e.centi >= 0)
      .map(({ kind, tag, centi }) => ({ kind, tag, centi })),
  };
}
