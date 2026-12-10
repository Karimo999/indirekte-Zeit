// Unterschrift aus einem Bild (Scan oder Handyfoto) aufbereiten: Papier wird durchsichtig, der leere Rand
// wird abgeschnitten, große Bilder werden verkleinert. Ergebnis: eine Tintenfarbe und die Deckkraft je Pixel
// (alpha) – so setzt die App die Unterschrift in die PDF.

const MAX_EINGABE = 2000; // längste Kante beim Einlesen
const MAX_BREITE = 900; // gespeicherte Größe (reicht für ca. 4 cm Breite in hoher Auflösung)
const MAX_HOEHE = 320;

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

/** Bilddateien, die als Unterschrift angenommen werden */
export const istBild = (name) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(name || '');

/** Name aus dem Dateinamen: „Anisimova_Viktoriya.png“ -> „Anisimova Viktoriya“ */
export const nameAusDatei = (datei) => String(datei || '').split(/[\\/]/).pop()
  .replace(/\.[^.]+$/, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();

function leinwand(b, h) {
  const c = document.createElement('canvas');
  c.width = b;
  c.height = h;
  return c;
}

async function bildLaden(bytes, name) {
  const endung = ((/\.([a-z]+)$/i.exec(name || '') || [])[1] || '').toLowerCase();
  const url = URL.createObjectURL(new Blob([bytes], MIME[endung] ? { type: MIME[endung] } : {}));
  try {
    const img = new Image();
    await new Promise((ok, fehler) => {
      img.onload = ok;
      img.onerror = fehler;
      img.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('leer');
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Helligkeit des Papiers je Pixel: je Block das 90-%-Quantil, dazwischen weich übergeblendet (Schatten bei Fotos) */
function papierHelligkeit(hell, b, h) {
  const B = Math.max(16, Math.round(Math.max(b, h) / 32));
  const gb = Math.ceil(b / B), gh = Math.ceil(h / B);
  const gitter = new Float32Array(gb * gh);
  const werte = [];
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gb; bx++) {
      werte.length = 0;
      for (let y = by * B; y < Math.min(h, (by + 1) * B); y += 2) {
        for (let x = bx * B; x < Math.min(b, (bx + 1) * B); x += 2) werte.push(hell[y * b + x]);
      }
      werte.sort((p, q) => p - q);
      gitter[by * gb + bx] = werte.length ? werte[Math.floor(werte.length * 0.9)] : 255;
    }
  }
  const papier = new Float32Array(b * h);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / B - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < b; x++) {
      const gx = Math.min(gb - 1, Math.max(0, (x + 0.5) / B - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(gb - 1, x0 + 1), fx = gx - x0;
      const oben = gitter[y0 * gb + x0] * (1 - fx) + gitter[y0 * gb + x1] * fx;
      const unten = gitter[y1 * gb + x0] * (1 - fx) + gitter[y1 * gb + x1] * fx;
      papier[y * b + x] = oben * (1 - fy) + unten * fy;
    }
  }
  return papier;
}

/**
 * Bereich der Unterschrift: zusammenhängende Tintenflächen; kleine Flecken abseits (Staub, Schmutz auf dem Foto)
 * fallen weg, kleine Teile nahe der Unterschrift (i-Punkte) bleiben.
 */
function tintenBereich(alpha, b, h) {
  const n = b * h;
  const marke = new Int32Array(n);
  const stapel = new Int32Array(n);
  const flaechen = [];
  for (let i = 0; i < n; i++) {
    if (alpha[i] <= 40 || marke[i]) continue;
    const f = { nr: flaechen.length + 1, groesse: 0, x0: b, y0: h, x1: 0, y1: 0 };
    let sp = 0;
    stapel[sp++] = i;
    marke[i] = f.nr;
    while (sp) {
      const j = stapel[--sp];
      const x = j % b, y = (j - x) / b;
      f.groesse++;
      if (x < f.x0) f.x0 = x;
      if (x > f.x1) f.x1 = x;
      if (y < f.y0) f.y0 = y;
      if (y > f.y1) f.y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= b || yy >= h) continue;
          const k = yy * b + xx;
          if (alpha[k] > 40 && !marke[k]) { marke[k] = f.nr; stapel[sp++] = k; }
        }
      }
    }
    flaechen.push(f);
  }
  if (!flaechen.length) return null;
  const groesste = Math.max(...flaechen.map((f) => f.groesse));
  const rahmen = (liste) => ({
    x0: Math.min(...liste.map((f) => f.x0)), y0: Math.min(...liste.map((f) => f.y0)),
    x1: Math.max(...liste.map((f) => f.x1)), y1: Math.max(...liste.map((f) => f.y1)),
  });
  const kern = rahmen(flaechen.filter((f) => f.groesse >= 0.02 * groesste));
  const m = Math.max(8, 0.25 * (kern.y1 - kern.y0 + 1));
  const behalten = flaechen.filter((f) => f.groesse >= 0.02 * groesste
    || (f.x1 >= kern.x0 - m && f.x0 <= kern.x1 + m && f.y1 >= kern.y0 - m && f.y0 <= kern.y1 + m));
  const nummern = new Set(behalten.map((f) => f.nr));
  for (let i = 0; i < n; i++) if (marke[i] && !nummern.has(marke[i])) alpha[i] = 0;
  return rahmen(behalten);
}

/**
 * Unterschrift aus einer Bilddatei.
 * @returns {Promise<{breite:number, hoehe:number, farbe:number[], alpha:Uint8Array}>}
 */
export async function unterschriftAusBild(bytes, dateiname) {
  let img;
  try {
    img = await bildLaden(bytes, dateiname);
  } catch (_) {
    throw new Error('Das Bild konnte nicht gelesen werden.');
  }
  const f = Math.min(1, MAX_EINGABE / Math.max(img.naturalWidth, img.naturalHeight));
  const b = Math.max(1, Math.round(img.naturalWidth * f));
  const h = Math.max(1, Math.round(img.naturalHeight * f));
  const c = leinwand(b, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff'; // durchsichtige Bilder auf weißes Papier legen
  ctx.fillRect(0, 0, b, h);
  ctx.drawImage(img, 0, 0, b, h);
  const px = ctx.getImageData(0, 0, b, h).data;
  const n = b * h;
  const hell = new Float32Array(n);
  for (let i = 0; i < n; i++) hell[i] = 0.299 * px[4 * i] + 0.587 * px[4 * i + 1] + 0.114 * px[4 * i + 2];
  const papier = papierHelligkeit(hell, b, h);

  // wie viel dunkler als das Papier? Die dunkelsten Striche bestimmen die Tinte
  const diff = new Float32Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const d = Math.max(0, papier[i] - hell[i]);
    diff[i] = d;
    hist[Math.min(255, Math.round(d))]++;
  }
  let tinte = 0;
  for (let v = 0, s = 0; v < 256; v++) {
    s += hist[v];
    if (s >= 0.999 * n) { tinte = v; break; }
  }
  if (tinte < 45) throw new Error('Auf dem Bild ist keine Unterschrift zu erkennen.');
  const t0 = Math.max(14, tinte * 0.12);
  const t1 = Math.max(t0 + 10, tinte * 0.65);
  let alpha = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = (diff[i] - t0) / (t1 - t0);
    alpha[i] = a <= 0 ? 0 : a >= 1 ? 255 : Math.round(a * 255);
  }
  // einzelne Punkte (Rauschen) entfernen
  const sauber = alpha.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < b; x++) {
      const i = y * b + x;
      if (!alpha[i]) continue;
      let nachbarn = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && x + dx >= 0 && x + dx < b && y + dy >= 0 && y + dy < h && alpha[i + dy * b + dx] > 30) nachbarn++;
        }
      }
      if (!nachbarn) sauber[i] = 0;
    }
  }
  alpha = sauber;

  // Tintenfarbe: Mittel der kräftigen Pixel
  let r = 0, g = 0, bl = 0, k = 0;
  for (let i = 0; i < n; i++) {
    if (alpha[i] >= 220) { r += px[4 * i]; g += px[4 * i + 1]; bl += px[4 * i + 2]; k++; }
  }
  const farbe = k ? [Math.round(r / k), Math.round(g / k), Math.round(bl / k)] : [0, 0, 0];

  // zuschneiden (mit 3 Pixel Rand)
  const bereich = tintenBereich(alpha, b, h);
  if (!bereich) throw new Error('Auf dem Bild ist keine Unterschrift zu erkennen.');
  const { x0, x1, y0, y1 } = bereich;
  const rand = 3;
  const ax = Math.max(0, x0 - rand), ay = Math.max(0, y0 - rand);
  const ex = Math.min(b - 1, x1 + rand), ey = Math.min(h - 1, y1 + rand);
  const cb = ex - ax + 1, ch = ey - ay + 1;
  if (cb < 8 || ch < 4) throw new Error('Auf dem Bild ist keine Unterschrift zu erkennen.');
  let breite = cb, hoehe = ch;
  let neu = new Uint8Array(cb * ch);
  for (let y = 0; y < ch; y++) neu.set(alpha.subarray((ay + y) * b + ax, (ay + y) * b + ax + cb), y * cb);

  // verkleinern
  const s = Math.min(1, MAX_BREITE / cb, MAX_HOEHE / ch);
  if (s < 1) {
    const quelle = leinwand(cb, ch);
    const q = quelle.getContext('2d');
    const daten = q.createImageData(cb, ch);
    for (let i = 0; i < cb * ch; i++) {
      daten.data[4 * i] = farbe[0]; daten.data[4 * i + 1] = farbe[1]; daten.data[4 * i + 2] = farbe[2]; daten.data[4 * i + 3] = neu[i];
    }
    q.putImageData(daten, 0, 0);
    breite = Math.max(1, Math.round(cb * s));
    hoehe = Math.max(1, Math.round(ch * s));
    const ziel = leinwand(breite, hoehe);
    const z = ziel.getContext('2d', { willReadFrequently: true });
    z.imageSmoothingEnabled = true;
    z.imageSmoothingQuality = 'high';
    z.drawImage(quelle, 0, 0, breite, hoehe);
    const kl = z.getImageData(0, 0, breite, hoehe).data;
    neu = new Uint8Array(breite * hoehe);
    for (let i = 0; i < neu.length; i++) neu[i] = kl[4 * i + 3];
  }
  return { breite, hoehe, farbe, alpha: neu };
}

/** Vorschau als Bild (PNG, data:-URL) */
export function vorschauUrl(u) {
  const c = leinwand(u.breite, u.hoehe);
  const ctx = c.getContext('2d');
  const daten = ctx.createImageData(u.breite, u.hoehe);
  for (let i = 0; i < u.alpha.length; i++) {
    daten.data[4 * i] = u.farbe[0]; daten.data[4 * i + 1] = u.farbe[1]; daten.data[4 * i + 2] = u.farbe[2]; daten.data[4 * i + 3] = u.alpha[i];
  }
  ctx.putImageData(daten, 0, 0);
  return c.toDataURL('image/png');
}
