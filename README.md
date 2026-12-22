# Indirekte Zeit

Desktop-App für Mac und Windows. Sie trägt in Kilanka-Leistungsnachweise (PDF) die **indirekten Stunden**
und die **Gesamtstunden** ein. Fehlen die beiden Zeilen in der PDF (heutiger Kilanka-Stand mit nur
„Summe“), fügt die App sie unter „Summe“ im Stil der Tabelle ein. Ist für die betreuende Fachkraft eine
**Unterschrift** hinterlegt, setzt die App sie über die Linie „die Richtigkeit bestätigt“. Beim „Bericht“
aus Kilanka (Rechnung + Leistungsnachweis) lässt sie die **Rechnungsseite** weg. War das Kind krank, rechnet sie
mit der **Abwesenheitsliste** die Tage dazu, die trotzdem abgerechnet werden dürfen.

Die Leistungsnachweise werden nur auf dem eigenen Rechner verarbeitet. Es wird nichts hochgeladen.

## Herunterladen

- **Windows:** [Indirekte-Zeit-Windows.exe](https://github.com/Karimo999/indirekte-Zeit/releases/latest/download/Indirekte-Zeit-Windows.exe)
  herunterladen und öffnen. Falls Windows warnt: „Weitere Informationen“ → „Trotzdem ausführen“.
- **Mac:** [Indirekte-Zeit-Mac.dmg](https://github.com/Karimo999/indirekte-Zeit/releases/latest/download/Indirekte-Zeit-Mac.dmg)
  herunterladen, öffnen und „Indirekte Zeit“ in den Ordner „Programme“ ziehen. Beim ersten Start:
  Systemeinstellungen → Datenschutz & Sicherheit → „Dennoch öffnen“.

Die Links laden immer die neueste Version. Danach kommen Updates automatisch.

## Berechnung

| Standort | Indirekte Stunden |
|---|---|
| Segeberg | 12 Minuten pro Anwesenheitstag (Tag mit gebuchten Stunden; mehrere Einträge am selben Tag zählen als ein Tag) |
| Pinneberg | 20 % der direkten Stunden, höchstens 3 Std. pro Woche und höchstens 13,02 Std. im Monat – die Grenze gilt je Klient und zusätzlich für den Mitarbeiter insgesamt |

Gesamtstunden = direkte Stunden aus dem Nachweis + indirekte Stunden. Alle Werte in Dezimalstunden mit
zwei Nachkommastellen, kaufmännisch gerundet.

**Kind krank:** So viele Krankheitstage dürfen im Kalendermonat trotzdem abgerechnet werden (die ersten im Monat):

| Standort | SGB VIII | SGB IX |
|---|---|---|
| Segeberg | 0 | 0 |
| Pinneberg | 2 Tage | 1 Tag |

- Krankheitstage sind die Tage (Montag bis Freitag) mit „Krank“, „Krank SGB VIII“ oder „Krank SGB IX“ als Grund in der
  Abwesenheitsliste. Fehlt dort das SGB, gilt das von der Rechnung. Steht es nirgends, gilt der kleinere Wert.
- Stunden eines Krankheitstags: wie am gleichen Wochentag, an dem im Nachweis nur „Schulbegleitung“ steht (ohne
  „Abweichende Zeit“), sonst aus einem anderen geladenen Nachweis des Kindes. Gibt es keinen solchen Tag, fragt die App.
- Diese Stunden kommen zur Summe dazu und zählen auch für die indirekte Zeit. Im Nachweis ändert sich nur die Zahl bei
  „Summe“, die Krankheitstage stehen nicht darin. Welche Tage es sind, zeigt die App.
- Ferien und Feiertage kennt die App nicht: Steht dort „Krank“, 0 Stunden eintragen.

## Bedienung

1. Oben den **Standort** wählen.
2. Dateien ins Fenster ziehen oder **Dateien öffnen …**: Leistungsnachweise oder Berichte (PDF),
   Abwesenheitslisten der Kinder (PDF), Zeitnachweise der Mitarbeiter (Excel), ganze Ordner oder die ZIP-Datei
   aus Kilanka. Die Reihenfolge ist egal.
3. Reiter **Leistungsnachweise**: Werte prüfen (rechts die Vorschau), dann **Speichern …**. Bei einer Datei
   öffnet sich „Speichern unter“, bei mehreren wählst du den Ordner. Die ergänzten Dateien heißen
   `…_ergaenzt.pdf`; gibt es eine Datei dort schon, fragt die App vor dem Ersetzen. Das Original wird nie
   überschrieben.
   - Rot steht, was noch zu klären ist. **„… noch offen“** unten links springt zum nächsten offenen Nachweis. Dateien,
     bei denen die App noch eine Antwort braucht (Stunden, Fachkraft), werden erst danach gespeichert.
   - Geht die Rechnung an einen anderen Kreis als den gewählten Standort, weist die App darauf hin.
   - **Abwesenheitslisten** ordnet die App über Name und Zeitraum zu. In der Liste steht unter dem Kind, an welchen
     Tagen es krank war und wie viele Stunden dazukommen, rechts lassen sich die Stunden je Tag ändern (leer = wieder
     automatisch). Eingetragene Stunden merkt sich die App auf dem Rechner, ohne den Namen des Kindes. Stehen an einem
     nicht abrechenbaren Krankheitstag Stunden im Nachweis, meldet die App das.
   - Kilanka-„Bericht“ (Rechnung vor dem Nachweis, auch mehrere hintereinander): die Rechnungsseiten
     erkennt die App am Inhalt (Rechnungsnummer, Positionstabelle) und speichert nur die Leistungsnachweise.
     Die neue Datei enthält nichts mehr von der Rechnung.
4. Reiter **Unterschriften**: Bilder der Unterschriften (PNG oder JPG, Scan oder Handyfoto) hineinziehen
   oder **Unterschriften hinzufügen …**. Im Dateinamen stehen Vor- und Nachname der Fachkraft, z. B.
   `Anisimova Viktoriya.png` oder `Viktoriya_Anisimova_Unterschrift.jpg`; weitere Wörter, Reihenfolge, Komma,
   Unterstriche, Groß-/Kleinschreibung und Umlaute sind egal. Passen zwei verschiedene Unterschriften gleich
   gut, nimmt die App keine und sagt Bescheid. Die App macht das Papier durchsichtig, schneidet den Rand ab und
   speichert die Unterschriften auf dem Rechner (bleiben bei Updates).
   - Passt der Name zur „Betreuenden Fachkraft“ im Nachweis, kommt die Unterschrift über die Linie
     „die Richtigkeit bestätigt“: mittig, höchstens 28 pt hoch (wie in Kilanka), nie breiter als die Linie.
   - Steht dort schon eine Unterschrift (z. B. aus der Kilanka-App), bleibt sie unverändert.
   - Damit über der Linie Platz bleibt, gehen eingefügte Zeilen dort nur bis zur Stundenspalte.
   - Stehen im Nachweis **mehrere Fachkräfte** (Kilanka nennt manchmal auch ehemalige), fragt die App „Wer hat
     betreut?“. Erst nach der Auswahl kommt die Unterschrift dieser Person hinein. Die App merkt sich die Auswahl
     je Kind auf dem Rechner (der Name des Kindes steht dabei nicht lesbar in der Datei): Sie gilt ab diesem Monat
     weiter, bis im Nachweis eine neue Person steht, und lässt sich jederzeit ändern. In der Liste steht unter dem
     Kind, wer ausgewählt ist.
5. Reiter **Stundenkonto**: die indirekte Zeit je Mitarbeiter und Monat, mit Stichtag, Buchungswert und
   Bemerkung zum Kopieren. In Kilanka als manuelle Buchung eintragen: **Mitarbeiter → Konten →
   Stundenkonto → Plus**.
   - Aus Zeitnachweisen (Excel) zählen alle Einträge mit Klient (ein Eintrag mit Klient ist ein
     Klienteneinsatz). Segeberg: 12 Min. pro Eintrag mit Klient. Pinneberg: 20 % je Klient,
     Obergrenze je Klient und für den Mitarbeiter insgesamt.
   - Aus Leistungsnachweisen zählt die betreuende Fachkraft im Nachweis, bei mehreren die ausgewählte. Ohne
     Auswahl zählt der Nachweis für niemanden und die App weist darauf hin. Ist für denselben Mitarbeiter und
     Monat auch ein Zeitnachweis geladen, zählt nur der Zeitnachweis. Derselbe Nachweis in mehreren Dateien
     zählt einmal.
   - **PDF speichern …** (unten rechts, nur bei Zeitnachweisen) erstellt eine Auswertung als PDF: Ergebnis
     mit den Buchungswerten, Berechnung je Klient und alle Einträge des Zeitnachweises (Einträge ohne Klient
     grau). Name: `Indirekte_Zeit_<Mitarbeiter>_<Jahr-Monat>.pdf`.
   - Bei mehreren Mitarbeitern fragt die App, wie gespeichert wird: **Eine PDF mit allen Mitarbeitern**
     (Liste mit Name, Zeitraum, Stichtag, Bemerkung und Buchungswert, ohne Einzelaufstellung;
     `Indirekte_Zeit_Liste_<Jahr-Monat>.pdf`) oder **Je Mitarbeiter eine PDF, als ZIP** (die ausführlichen
     Auswertungen; `Indirekte_Zeit_Auswertungen_<Jahr-Monat>.zip`). Solche Auswertungen liest die App beim Öffnen nicht
     als Leistungsnachweis ein.

Kilanka lässt von außen keine Buchungen zu (API und Applets können nur lesen), deshalb ist dieser Schritt
manuell: eine Buchung pro Mitarbeiter und Monat.

Die Originaldatei bleibt unverändert. Die ergänzte Datei enthält das Original Byte für Byte plus eine
angehängte Ergänzung (auch eine wegen Krankheitstagen angepasste Summe steht darin). Nur beim Bericht mit Rechnung
schreibt die App eine neue Datei mit den unveränderten Seiten des Leistungsnachweises. Vor dem Speichern liest die App
das Ergebnis noch einmal und prüft die Werte und die Unterschrift; bei angepasster Summe auch, dass der übrige Text
der Seite gleich geblieben ist.

## Installieren

Die Installer liegen unter **Releases** (rechts auf der GitHub-Seite):

- **Windows:** `Indirekte.Zeit_<Version>_x64-setup.exe` herunterladen und starten. Beim ersten Mal
  meldet Windows evtl. „Der Computer wurde durch Windows geschützt“: **Weitere Informationen → Trotzdem ausführen**.
- **Mac:** `Indirekte.Zeit_<Version>_universal.dmg` öffnen und die App in **Programme** ziehen. Beim ersten
  Start meldet macOS, dass die App nicht geprüft werden kann: **Systemeinstellungen → Datenschutz &
  Sicherheit → Dennoch öffnen**. Meldet macOS stattdessen „beschädigt“, einmal im Terminal ausführen:
  `xattr -cr "/Applications/Indirekte Zeit.app"`

Die Warnungen kommen nur beim ersten Installieren, weil die App nicht mit einem kostenpflichtigen
Entwicklerzertifikat signiert ist. Updates laufen danach ohne Rückfrage.

## Updates

Jede installierte App prüft beim Start und danach alle drei Stunden, ob es ein neues Release gibt. Dann
erscheint oben „Version … ist verfügbar“ und **Jetzt aktualisieren** installiert es und startet neu.

**Neue Version veröffentlichen:**

1. `version` in `package.json` erhöhen (z. B. `1.1.0` → `1.2.0`) und committen.
2. Tag pushen: `git tag v1.2.0 && git push origin v1.2.0`
   (oder auf GitHub: **Actions → Release → Run workflow**).
3. GitHub baut die Installer für Mac und Windows (ca. 15 Minuten) und veröffentlicht das Release.
   Ab dann bieten alle installierten Apps das Update an.

Für das Signieren der Updates braucht das Repository zwei Secrets (**Settings → Secrets and variables →
Actions**): `TAURI_SIGNING_PRIVATE_KEY` (Inhalt der Schlüsseldatei) und
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Der Schlüssel gehört nicht ins Repository. Geht er verloren,
können installierte Apps keine Updates mehr annehmen und müssen einmal neu installiert werden.

## Entwicklung

```bash
npm install
npm test          # Rechnung, PDF-Eintragung und Auswertungen an allen Testfällen (beide Standorte)
npm run build     # Oberfläche -> dist/desktop (App) und dist/artefakt.html (Testversion im Browser)
npm run tauri dev # App lokal starten (braucht Rust)
```

| Pfad | Inhalt |
|---|---|
| `src/engine/` | PDF lesen, Nachweise erkennen, **Regeln (`STANDORTE` in `nachweis.js`)**, Eintragen per inkrementellem Update, Selbstprüfung, Rechnungsseiten entfernen (`seiten.js`), Unterschrift setzen (`unterschrift.js`, Namen vergleichen in `namen.js`), mehrere Fachkräfte im Nachweis (`fachkraft.js`), Abwesenheitslisten und Krankheitstage (`abwesenheit.js`), Zeitnachweise (`zeitnachweis.js`), Auswertung als PDF (`bericht.js`) |
| `src/app/` | Oberfläche (`ui.js`), Unterschrift aus Bild aufbereiten (`bild.js`), Anbindung an die Desktop-App (`desktop.js`) und Testversion (`artefakt.js`) |
| `src-tauri/` | Desktop-Rahmen (Tauri): Dateien lesen und schreiben, Unterschriften im Datenordner der App, Updates |
| `test/` | Testfälle (Nachbauten des Kilanka-Layouts) und erwartete Werte |
| `tools/testgen/` | Erzeugt die Testfälle mit Typst |
| `tools/schriften/` | Erzeugt die Schrift für die Auswertungen (`src/engine/berichtSchrift.js`, Lato, Teilmenge) |
| `.github/` | Tests bei jedem Push, Release (Installer, Signaturen, `latest.json`) und die einfachen Downloads mit festem Namen |
| `.github/workflows/` | Tests und Release-Build |

Neuer Standort: in `STANDORTE` einen Eintrag mit `id`, `name` (wie in „Kreis …“ auf der Rechnung), `kurz`, `krankTage`
(abrechenbare Krankheitstage im Monat je SGB) und `berechne(n, direktCenti)` ergänzen, Testfall ergänzen, `npm test`.
Der Knopf in der App kommt von selbst.
