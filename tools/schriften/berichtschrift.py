#!/usr/bin/env python3
"""Erzeugt src/engine/berichtSchrift.js: Lato 2.015 Regular und Bold fuer die PDF-Auswertung der Zeitnachweise.

Enthalten sind Latein (mit Erweiterungen), Griechisch, Kyrillisch und uebliche Satzzeichen, dazu die
Unterschneidungen (Kerning) fuer die haeufigen Zeichen. Die App bettet davon nur die benutzten Glyphen ein.

Aufruf (im Projektordner):
    pip install fonttools
    python3 tools/schriften/berichtschrift.py
"""
import base64
import io
import json
import os
import zlib

from fontTools import subset
from fontTools.ttLib import TTFont

HIER = os.path.dirname(os.path.abspath(__file__))
WURZEL = os.path.dirname(os.path.dirname(HIER))
QUELLE = os.path.join(WURZEL, 'tools', 'testgen', 'fonts')
ZIEL = os.path.join(WURZEL, 'src', 'engine', 'berichtSchrift.js')

BEREICHE = [
    (0x20, 0x7E), (0xA0, 0x24F),          # Latein, Latein-1, Latein erweitert A/B
    (0x370, 0x3FF), (0x400, 0x52F),       # Griechisch, Kyrillisch
    (0x1E00, 0x1EFF),                     # Latein erweitert (Vietnamesisch u. a.)
    (0x2010, 0x203A), (0x2044, 0x2044),   # Satzzeichen
    (0x20AC, 0x20AC), (0x2116, 0x2116), (0x2122, 0x2122),
    (0x2190, 0x2193), (0x2212, 0x2212), (0x2260, 0x2265),
]
# Unterschneidungen nur fuer diese Zeichen (deckt deutsche Texte ab)
KERN_ZEICHEN = [chr(c) for c in range(0x21, 0x7F)] + list('ÄÖÜäöüßÀÁÂÉÈÊÓÒÔÚÙÛàáâãåçéèêëíìîïñóòôõúùûýÿ„“”‘’‚–—…€«»')
KERN_MIN = 20  # kleinere Werte (1 % der Geviertbreite) weglassen

SCHNITTE = [('normal', 'Lato-normal.ttf'), ('fett', 'Lato-bold.ttf')]


def kern_paare(font, zeichen):
    """Paare aus der GPOS-Tabelle (Merkmal kern), Werte in Font-Einheiten."""
    cmap = font.getBestCmap()
    gpos = font['GPOS'].table
    lookups = sorted({i for fr in gpos.FeatureList.FeatureRecord if fr.FeatureTag == 'kern' for i in fr.Feature.LookupListIndex})
    zu_zeichen = {}
    for c in zeichen:
        g = cmap.get(ord(c))
        if g:
            zu_zeichen.setdefault(g, []).append(c)
    paare = {}

    def setze(ga, gb, v):
        if not v:
            return
        for ca in zu_zeichen.get(ga, []):
            for cb in zu_zeichen.get(gb, []):
                paare.setdefault(ca + cb, v)

    for li in lookups:
        lk = gpos.LookupList.Lookup[li]
        tabellen = [s.ExtSubTable for s in lk.SubTable] if lk.LookupType == 9 else lk.SubTable
        for st in tabellen:
            if st.Format == 1:
                for i, ga in enumerate(st.Coverage.glyphs):
                    if ga not in zu_zeichen:
                        continue
                    for pvr in st.PairSet[i].PairValueRecord:
                        setze(ga, pvr.SecondGlyph, getattr(pvr.Value1, 'XAdvance', 0) if pvr.Value1 else 0)
            elif st.Format == 2:
                k1 = st.ClassDef1.classDefs
                k2 = st.ClassDef2.classDefs
                for ga in st.Coverage.glyphs:
                    if ga not in zu_zeichen:
                        continue
                    zeile = st.Class1Record[k1.get(ga, 0)].Class2Record
                    for gb in zu_zeichen:
                        rec = zeile[k2.get(gb, 0)]
                        setze(ga, gb, getattr(rec.Value1, 'XAdvance', 0) if rec.Value1 else 0)
    return {k: v for k, v in paare.items() if abs(v) >= KERN_MIN}


def main():
    fonts = {name: TTFont(os.path.join(QUELLE, datei)) for name, datei in SCHNITTE}
    # nur Zeichen, die beide Schnitte haben
    gemeinsam = None
    for f in fonts.values():
        cm = set(f.getBestCmap())
        gemeinsam = cm if gemeinsam is None else gemeinsam & cm
    codes = [c for a, b in BEREICHE for c in range(a, b + 1) if c in gemeinsam]

    ausgabe = {}
    for name, datei in SCHNITTE:
        original = fonts[name]
        kern = kern_paare(original, KERN_ZEICHEN)
        f = TTFont(os.path.join(QUELLE, datei))
        opt = subset.Options()
        opt.layout_features = []
        opt.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
        opt.hinting = False
        opt.notdef_outline = True
        opt.glyph_names = False
        opt.drop_tables += ['GSUB', 'GPOS', 'GDEF', 'kern', 'DSIG', 'hdmx', 'LTSH', 'VDMX']
        s = subset.Subsetter(opt)
        s.populate(unicodes=codes)
        s.subset(f)
        puffer = io.BytesIO()
        f.save(puffer)
        ttf = puffer.getvalue()
        f = TTFont(io.BytesIO(ttf))
        cmap = f.getBestCmap()
        reihenfolge = f.getGlyphOrder()
        gid = {g: i for i, g in enumerate(reihenfolge)}
        hmtx = f['hmtx']
        zeichen = ''.join(chr(c) for c in codes)
        head = f['head']
        os2 = f['OS/2']
        ausgabe[name] = {
            'name': f['name'].getDebugName(6),
            'upm': head.unitsPerEm,
            'bbox': [head.xMin, head.yMin, head.xMax, head.yMax],
            'ascent': os2.sTypoAscender,
            'descent': os2.sTypoDescender,
            'capHeight': os2.sCapHeight,
            'stemV': 80 if name == 'normal' else 150,
            'zeichen': zeichen,
            'gids': [gid[cmap[c]] for c in codes],
            'breiten': [hmtx[cmap[c]][0] for c in codes],
            'kern': '\n'.join(f'{k}{v}' for k, v in sorted(kern.items())),
            'ttfLaenge': len(ttf),
            'ttf': base64.b64encode(zlib.compress(ttf, 9)).decode('ascii'),
        }
        print(f"{name}: {len(codes)} Zeichen, {len(reihenfolge)} Glyphen, {len(kern)} Paare, TTF {len(ttf)} Bytes")

    kopf = ('// Erzeugt von tools/schriften/berichtschrift.py – nicht von Hand bearbeiten.\n'
            '// Lato 2.015 von Łukasz Dziedzic, SIL Open Font License 1.1 (assets/fonts/OFL-Lato.txt).\n'
            '// ttf: TrueType-Datei, zlib-komprimiert, Base64. Breiten und Kerning in Font-Einheiten (upm).\n')
    with open(ZIEL, 'w', encoding='utf-8') as out:
        out.write(kopf)
        out.write('export const BERICHT_SCHRIFTEN = ')
        out.write(json.dumps(ausgabe, ensure_ascii=False, separators=(',', ':')))
        out.write(';\n')
    print('geschrieben:', os.path.relpath(ZIEL, WURZEL), os.path.getsize(ZIEL), 'Bytes')


if __name__ == '__main__':
    main()
