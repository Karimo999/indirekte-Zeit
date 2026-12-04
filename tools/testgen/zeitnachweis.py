#!/usr/bin/env python3
"""Erzeugt Test-Zeitnachweise (Excel, Aufbau wie der Kilanka-Export) mit erfundenen Namen + erwartete Werte."""
import datetime, json, os
import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
ZIEL = os.path.join(HERE, '..', '..', 'test', 'faelle')
WT = ['Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.', 'So.']


def rhu(a, b):
    return (2 * a + b) // (2 * b)


def centi(minuten):
    return rhu(minuten * 100, 60)


def de(c):
    return f"{c // 100},{c % 100:02d}"


def minuten(von, bis):
    h1, m1 = map(int, von.split(':')); h2, m2 = map(int, bis.split(':'))
    return (h2 * 60 + m2) - (h1 * 60 + m1)


def erwartung(eintraege, von, bis):
    """eintraege: (datum, minuten, klient) im Zeitraum"""
    klienten = {}
    for d, m, k in eintraege:
        if k and m > 0 and von <= d <= bis:
            klienten.setdefault(k, []).append((d, m))
    tage_monat = (bis - von).days + 1
    voll = von.day == 1 and (bis + datetime.timedelta(days=1)).day == 1
    if voll:
        monate = (bis.year - von.year) * 12 + bis.month - von.month + 1
        grenze = 1302 * monate
    else:
        grenze = rhu(300 * tage_monat, 7)
        if tage_monat <= 31 and grenze > 1302:
            grenze = 1302
    seg = pin = 0
    for k, liste in klienten.items():
        seg += len(liste) * 20  # Segeberg: 12 Min. pro Eintrag mit Klient
        direkt = centi(sum(m for _, m in liste))
        pin += min(rhu(direkt, 5), grenze)  # Pinneberg: Grenze je Klient ...
    pin = min(pin, grenze)  # ... und fuer den Mitarbeiter insgesamt
    return {'segeberg': de(seg), 'pinneberg': de(pin)}


def fall1():
    """Kilanka-Format: Datum als Text, Stunden dezimal, mehrere Eintraege am selben Tag"""
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Zeitnachweis'
    ws['A1'] = 'Mitarbeiter:'; ws['C1'] = 'Muster, Mia'
    ws['A2'] = 'Von:'; ws['C2'] = '01.09.2026'
    ws['A3'] = 'Bis:'; ws['C3'] = '30.09.2026'
    for i, h in enumerate(['Datum', 'Arbeitszeit', 'Nachtanteil', 'Pause', 'Stunden', 'Klient', 'Kommentar']):
        ws.cell(row=5, column=i + 1, value=h)
    daten = [
        (1, '08:00', '12:30', 'Kind, Anton', ''), (2, '08:00', '13:15', 'Kind, Anton', ''),
        (3, None, 4.494, '', 'Krank'), (4, '08:00', '11:00', 'Kind, Berta', ''),
        (7, '08:00', '12:00', 'Kind, Anton', ''), (7, '13:00', '15:30', 'Kind, Anton', 'Nachmittag'),
        (8, '08:00', '12:00', 'Kind, Anton', ''), (8, '13:00', '16:00', 'Kind, Berta', ''),
        (9, None, 5.35, '', 'SB Termin'), (10, '08:10', '13:05', 'Kind, Berta', ''),
        (11, '15:00', '17:00', '', 'Freizeitassistenz'), (14, '08:00', '14:00', 'Kind, Anton', ''),
    ]
    eintraege = []
    r = 6
    for tag, von, bis, klient, kommentar in daten:
        d = datetime.date(2026, 9, tag)
        ws.cell(row=r, column=1, value=f"{d:%d.%m.%Y} {WT[d.weekday()]}")
        if von:
            m = minuten(von, bis)
            ws.cell(row=r, column=2, value=f"{von}-{bis}")
            ws.cell(row=r, column=5, value=m / 60)
        else:
            m = round(bis * 60)
            ws.cell(row=r, column=5, value=bis)
        ws.cell(row=r, column=6, value=klient)
        ws.cell(row=r, column=7, value=kommentar)
        eintraege.append((d, m, klient))
        r += 1
    ws.cell(row=r, column=5, value=f'=SUM(E6:E{r - 1})')
    ws.cell(row=r + 2, column=1, value='Übersicht')
    ws.cell(row=r + 3, column=1, value='Ist-Stunden'); ws.cell(row=r + 3, column=2, value=12.5)
    ws.cell(row=r + 6, column=1, value='Unterschrift')
    ws.cell(row=r + 9, column=1, value='29.10.2026, Muster, Mia')
    name = 'zeitnachweis_muster_mia_2026-09.xlsx'
    wb.save(os.path.join(ZIEL, name))
    e = erwartung(eintraege, datetime.date(2026, 9, 1), datetime.date(2026, 9, 30))
    return name, {'mitarbeiter': 'Muster, Mia', 'zeitraum': '01.09.2026 - 30.09.2026', 'klienten': 2, **e}


def fall2():
    """Datum als Excel-Datum, Stunden als h:mm-Text, Teilzeitraum, Eintrag ausserhalb des Zeitraums"""
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Tabelle1'
    ws['A1'] = 'Mitarbeiterin'; ws['B1'] = 'Beispiel, Ben'
    ws['A2'] = 'Von'; ws['B2'] = datetime.date(2026, 9, 15); ws['B2'].number_format = 'DD.MM.YYYY'
    ws['A3'] = 'Bis'; ws['B3'] = datetime.date(2026, 9, 30); ws['B3'].number_format = 'DD.MM.YYYY'
    for i, h in enumerate(['Datum', 'Stunden', 'Klient/in', 'Bemerkung']):
        ws.cell(row=5, column=i + 1, value=h)
    eintraege = []
    r = 6
    for tag, hm in [(14, '5:00'), (15, '6:00'), (16, '6:00'), (17, '6:00'), (18, '6:00'), (21, '6:00'), (22, '6:00')]:
        d = datetime.date(2026, 9, tag)
        c = ws.cell(row=r, column=1, value=d); c.number_format = 'DD.MM.YYYY'
        ws.cell(row=r, column=2, value=hm)
        ws.cell(row=r, column=3, value='Kind, Carla')
        h, m = map(int, hm.split(':'))
        eintraege.append((d, h * 60 + m, 'Kind, Carla'))
        r += 1
    name = 'zeitnachweis_beispiel_ben_teilmonat.xlsx'
    wb.save(os.path.join(ZIEL, name))
    e = erwartung(eintraege, datetime.date(2026, 9, 15), datetime.date(2026, 9, 30))
    return name, {'mitarbeiter': 'Beispiel, Ben', 'zeitraum': '15.09.2026 - 30.09.2026', 'klienten': 1, **e}


def fall3():
    """gleicher Mitarbeiter und Monat wie ein Leistungsnachweis (Vorrang des Zeitnachweises in der Ansicht)"""
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Zeitnachweis'
    ws['A1'] = 'Mitarbeiter:'; ws['C1'] = 'Schulbegleiter, Max'
    ws['A2'] = 'Von:'; ws['C2'] = '01.09.2026'
    ws['A3'] = 'Bis:'; ws['C3'] = '30.09.2026'
    for i, h in enumerate(['Datum', 'Arbeitszeit', 'Nachtanteil', 'Pause', 'Stunden', 'Klient', 'Kommentar']):
        ws.cell(row=5, column=i + 1, value=h)
    eintraege = []
    for r, tag in enumerate([1, 2, 3], start=6):
        d = datetime.date(2026, 9, tag)
        ws.cell(row=r, column=1, value=f"{d:%d.%m.%Y} {WT[d.weekday()]}")
        ws.cell(row=r, column=2, value='08:00-13:00')
        ws.cell(row=r, column=5, value=5.0)
        ws.cell(row=r, column=6, value='Begleitkind, Maxime')
        eintraege.append((d, 300, 'Begleitkind, Maxime'))
    name = 'zeitnachweis_schulbegleiter_max_2026-09.xlsx'
    wb.save(os.path.join(ZIEL, name))
    e = erwartung(eintraege, datetime.date(2026, 9, 1), datetime.date(2026, 9, 30))
    return name, {'mitarbeiter': 'Schulbegleiter, Max', 'zeitraum': '01.09.2026 - 30.09.2026', 'klienten': 1, **e}


def fall4():
    """zwei Klienten mit vielen Stunden: Pinneberg-Grenze fuer den Mitarbeiter insgesamt greift"""
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Zeitnachweis'
    ws['A1'] = 'Mitarbeiter:'; ws['C1'] = 'Viel, Volker'
    ws['A2'] = 'Von:'; ws['C2'] = '01.10.2026'
    ws['A3'] = 'Bis:'; ws['C3'] = '31.10.2026'
    for i, h in enumerate(['Datum', 'Arbeitszeit', 'Nachtanteil', 'Pause', 'Stunden', 'Klient', 'Kommentar']):
        ws.cell(row=5, column=i + 1, value=h)
    eintraege = []
    r = 6
    tag = datetime.date(2026, 10, 1)
    while tag.month == 10:
        if tag.weekday() < 5:
            for von, bis, klient in [('07:30', '12:30', 'Kind, Dora'), ('13:00', '16:00', 'Kind, Emil')]:
                ws.cell(row=r, column=1, value=f"{tag:%d.%m.%Y} {WT[tag.weekday()]}")
                ws.cell(row=r, column=2, value=f"{von}-{bis}")
                m = minuten(von, bis)
                ws.cell(row=r, column=5, value=m / 60)
                ws.cell(row=r, column=6, value=klient)
                eintraege.append((tag, m, klient))
                r += 1
        tag += datetime.timedelta(days=1)
    name = 'zeitnachweis_viel_volker_2026-10.xlsx'
    wb.save(os.path.join(ZIEL, name))
    e = erwartung(eintraege, datetime.date(2026, 10, 1), datetime.date(2026, 10, 31))
    return name, {'mitarbeiter': 'Viel, Volker', 'zeitraum': '01.10.2026 - 31.10.2026', 'klienten': 2, **e}


def fall5():
    """Sonderzeichen, Nacht und Pause, lange Kommentare (mehrseitige Auswertung), Eintrag mit Klient ohne Stunden,
    Uebersicht mit Excel-Datumswerten"""
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Zeitnachweis'
    ws['A1'] = 'Mitarbeiter:'; ws['C1'] = 'Şahin-Nguyễn, Łucja'
    ws['A2'] = 'Von:'; ws['C2'] = '01.11.2026'
    ws['A3'] = 'Bis:'; ws['C3'] = '30.11.2026'
    for i, h in enumerate(['Datum', 'Arbeitszeit', 'Nachtanteil', 'Pause', 'Stunden', 'Klient', 'Kommentar']):
        ws.cell(row=5, column=i + 1, value=h)
    klienten = ['Müßig, Jördis', 'Đorđević, Ana', 'Ковальчук, Олена']
    kommentare = [
        '', 'Ausflug zum Tierpark – 50 % Begleitung durch die Schule 👍',
        'Sehr langer Kommentar: Heute war die Klasse auf einem Ausflug, deshalb begann der Einsatz früher.\nNach der Rückkehr gab es noch ein Gespräch mit der Lehrkraft über die nächsten Wochen und den Förderplan.',
        'Übergabe an die Nachmittagsbetreuung\t(Hort) erledigt', 'Termin mit Eltern 日本', '',
    ]
    eintraege = []
    r = 6
    tag = datetime.date(2026, 11, 2)
    n = 0
    while tag.month == 11:
        if tag.weekday() < 5:
            for von, bis in [('07:45', '12:15'), ('12:45', '15:00')]:
                klient = klienten[n % 3] if n % 7 != 6 else ''
                ws.cell(row=r, column=1, value=f"{tag:%d.%m.%Y} {WT[tag.weekday()]}")
                ws.cell(row=r, column=2, value=f"{von}-{bis}")
                m = minuten(von, bis)
                if n == 9:
                    m = 0  # Eintrag mit Klient, aber ohne Stunden
                ws.cell(row=r, column=3, value=0.25 if n % 5 == 0 else None)
                ws.cell(row=r, column=4, value=0.5 if von == '12:45' else None)
                ws.cell(row=r, column=5, value=m / 60)
                ws.cell(row=r, column=6, value=klient)
                ws.cell(row=r, column=7, value=kommentare[n % len(kommentare)])
                eintraege.append((tag, m, klient))
                r += 1
                n += 1
        tag += datetime.timedelta(days=1)
    ws.cell(row=r, column=5, value=f'=SUM(E6:E{r - 1})')
    ws.cell(row=r + 2, column=1, value='Übersicht')
    for i, d in enumerate([datetime.date(2026, 10, 31), datetime.date(2026, 11, 30)]):
        c = ws.cell(row=r + 2, column=2 + i, value=d); c.number_format = 'DD.MM.YYYY'
    ws.cell(row=r + 2, column=4, value='Differenz')
    for k, (name, a, b) in enumerate([('Ist-Stunden', 512.25, 640.5), ('Soll-Stunden', -500.0, -620.0), ('Saldo', 12.25, 20.5)]):
        ws.cell(row=r + 3 + k, column=1, value=name)
        ws.cell(row=r + 3 + k, column=2, value=a)
        ws.cell(row=r + 3 + k, column=3, value=b)
        ws.cell(row=r + 3 + k, column=4, value=b - a)
    ws.cell(row=r + 8, column=1, value='Unterschrift')
    ws.cell(row=r + 10, column=1, value='01.12.2026, Şahin-Nguyễn, Łucja')
    name = 'zeitnachweis_sonderzeichen_lucja_2026-11.xlsx'
    wb.save(os.path.join(ZIEL, name))
    e = erwartung(eintraege, datetime.date(2026, 11, 1), datetime.date(2026, 11, 30))
    return name, {'mitarbeiter': 'Şahin-Nguyễn, Łucja', 'zeitraum': '01.11.2026 - 30.11.2026', 'klienten': 3, **e}


if __name__ == '__main__':
    erwartet = dict([fall1(), fall2(), fall3(), fall4(), fall5()])
    with open(os.path.join(ZIEL, 'erwartet_zeitnachweis.json'), 'w') as f:
        json.dump(erwartet, f, ensure_ascii=False, indent=1)
    print(json.dumps(erwartet, ensure_ascii=False, indent=1))
