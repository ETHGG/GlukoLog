# GlukoLog – Änderungen

In der App: **Mehr › Was ist neu?**

## 0.9.1 – 04.12.2026 · Pro-Max-Prüfung
- Alle Seiten und Sheets bei 402, 430 und 440 pt (17 Pro, 15 Pro Max, 16/17 Pro Max) mit nachgestellten
  Safe Areas (Dynamic Island oben, Home-Leiste unten), hell und dunkel, als Bildschirmfotos geprüft.
- Tageskarte: „Unterzuckerungen“ mit weicher Trennung – stieß bei 440 pt in drei Spalten an den Kachelrand.
- Ausprobiert und verworfen: schmalere Kacheln (drei Spalten ab 402 pt) – Werte wie „−0,84 kg/Woche“ brachen dann
  mitten im Wort.

## 0.9.0 – 04.12.2026 · Design: Diagramme, kleine iPhones, Einführung
Grundlage: Prüfung aller Hauptseiten und Sheets als Bildschirmfotos (375 pt hell, 320 pt dunkel/hell, 440 pt mit
135 % Schrift) und die Regeln für Datengrafiken (eine y-Achse, 2-px-Linien, Punkte ≥ 8 px mit Ring, Haarlinien-Raster,
gestrichelt nur für Grenzen, Text in Textfarbe, Antippen zeigt den Wert).
- Diagramme (js/charts.js, css/charts.css neu zusammengefasst): Breite = Kartenbreite, Schrift 12 px in echter Größe,
  `niceTicks` (runde Achsenwerte passend zur Nachkommastelle), Endwert-Beschriftung, Ziellinie mit Hof,
  Balken ≤ 24 px mit runder Oberkante, Zeit-im-Ziel-Balken mit 2-px-Lücken. Antippen/Zeigen: Hilfslinie und
  Wertanzeige (`initChartTips`), Scrollen oder Tippen daneben blendet aus.
- Keine zweite y-Achse mehr: `pairLineSvg` (Blutdruck sys/dia auf einer Achse, ● und ◆) und `stackSvg`
  (Zusammenhänge: zwei Felder übereinander, gemeinsame Zeitachse, „Unten vom Vortag“). `dualSvg` entfällt.
- Farben (css/theme.css): eigene Tokens für Reihen (`--ser-1/2`) und Einordnung (`--mk-low/in/high`), hell und dunkel
  getrennt gewählt und mit dem Paletten-Prüfer auf Farbfehlsichtigkeit getestet; Zeichen bleiben zweite Kodierung.
- Layout: Tab-Beschriftung passt bei 320 pt, Seitenende frei vom +-Knopf, ⓘ-Knöpfe ohne eigenen Umbruch,
  Datum auf „Heute“ im laufenden Jahr ohne Jahr, kurze Quellenangaben in Einstellungen, keine automatische
  Silbentrennung in Werten und Untertiteln, Zusammenhänge-Auswahl untereinander, Mahlzeiten-Liste erst fünf Einträge.
- Einführung: Blatt behält beim Blättern die Höhe (in rem, wächst mit der Schrift), Wischen blättert, Symbol je Seite,
  drei Beispielwerte gegen die eigenen Zielwerte, kürzere Quellenangabe.
- Tests: niceTicks, pairLineSvg/stackSvg (Tipps, Escaping, kein NaN); Browser-Tests „Diagramme“ (Schriftgröße,
  Antippen, keine zweite Achse) und erweiterte Einführung (gleiche Höhe, Beispiele, Wischen).

## 0.8.0 – 04.12.2026 · Einführung, Hilfe, Apple-Health-Kurzbefehl
- Einführung (js/view-intro.js, css/intro.css): fünf Seiten beim allerersten Start – Willkommen mit „kein
  Medizinprodukt“, Home-Bildschirm (erkennt, ob schon installiert), eigene Zielwerte mit Sprung in die Zielwerte und
  das eigene Vorgehen, Eintragen über „+“ und die Tabs, Sichern/Mitnehmen/Arztbericht, optional Beispieldaten.
  Wiederholbar unter Mehr › Einführung. Wer GlukoLog schon nutzt, bekommt auf „Heute“ einmal einen ausblendbaren Hinweis.
- Hilfe & Anleitungen (Mehr): acht aufklappbare Antworten mit Sprüngen zu den passenden Stellen.
- Apple Health: „Aus Zwischenablage holen“ (liest direkt im Tipp, iOS fragt „Einsetzen“) im Plus-Menü und unter
  Gesundheit; neue Anleitung „Kurzbefehl einrichten“ mit Aktionen, Tabelle Typ → Zeilenanfang → nach Tag gruppieren.
- Kurzbefehl-Leser toleranter: Datum TT.MM.JJ(JJ), „3. Dez. 2026 um 07:10“, ISO mit Zeitzone, „Uhr“, AM/PM;
  Werte mit Einheit (kg/lb, mmol/L, kJ, „7 Std. 20 Min.“); Health-Namen deutsch/englisch; Blutdruck aus getrennten
  Zeilen systolisch/diastolisch; mehrere Zeilen je Tag addiert (Schritte, aktive kcal, Schlaf) bzw. gemittelt
  (Ruhepuls); nicht lesbare Zeilen mit Text in der Vorschau.
- Sheets können einen veränderlichen Titel haben.
- Tests: tests/shortcut.test.mjs (4), drei neue Browser-Tests (Einführung/Hilfe, Hinweis für bestehende Nutzer,
  Zwischenablage-Import); die Browser-Tests überspringen die Einführung beim Öffnen einer leeren Datenbank.

## 0.7.0 – 03.12.2026 · Etappe 7: Feinschliff & unabhängige Prüfung
Zwei Prüf-Agenten ohne Vorwissen über den Code (A: Daten und Rechenlogik, B: Regeln, Darstellung, Barrierefreiheit,
Sicherheit). Jeder bestätigte Befund ist behoben und mit einem Test abgesichert (tests/polish.test.mjs, 11 Tests;
neuer Browser-Test „Feinschliff“).
- Daten: Check-ins am selben Datum werden feldweise zusammengeführt (normWeightList/mergeCheckins, unbekannte
  Felder bleiben) – vorher verlor z. B. ein Health-Gewicht die Maße desselben Tages.
- Medikamente: Planänderungen (Uhrzeiten, Wochentage, pausiert) schreiben einen Verlauf `history` (gültig bis
  gestern); dueOn und die Einnahme-Statistik nutzen den Plan, der am Tag galt. Schema nur erweitert.
- Sensor-CSV: „LO/Low/niedrig“ → 39 mg/dL, „HI/High/hoch“ → 401 mg/dL mit Hinweis im Eintrag und Zeile in der Vorschau.
- mmol/L: unverändert gesicherte Werte (Messwert, Zielbereich, Unterzucker-Grenze) behalten ihren mg/dL-Wert.
- Zahlen: kcal/Gramm mit Tausenderpunkt, „0.450“ nicht als 450, Kurzbefehl „7,450“ Schritte, Schlaf „7.30“ = 7:30.
- Training: Blutzucker-Fenster und Tageskurve korrekt an Tagen der Zeitumstellung; Verbrauch je Einheit mit dem
  Gewicht, das am Tag der Einheit galt. Kennungen (uid) mit Zähler – keine Dubletten bei Massenimport.
- Zurücksetzen räumt offene „Rückgängig“-Hinweise ab.
- Blutdruck gegen das eigene Ziel (● unter deinem Ziel / ▲ nicht unter deinem Ziel, immer mit Text); ohne Ziel keine Einordnung.
- Einordnung Blutzucker mit ▼ ● ▲ (wie Kurven und Bericht), getrennt von den Trendpfeilen.
- Unterzucker-Hinweis als ruhiger Status (role="status") statt Alarm.
- Info mit Formel und Quelle: Unterzuckerungen, Standardabweichung, Durchschnitte; Quellen ergänzt (Mittelwert,
  fettfreie Masse, Blutdruck-Schnitte, Serie). Arztbericht: Abschnitt „Berechnungen“, Legende zum Zielbereich-Balken,
  Bildunterschrift zum Tagesprofil.
- Veröffentlichung: GitHub Pages über GitHub Actions – nur von main und nur, wenn Logik- und Browser-Tests grün
  sind; vorher prüft der Schritt, dass jede Datei aus der Offline-Liste (ASSETS) dabei ist.
- Layout: keine Worttrennung mitten in Zahlen/Daten (break-word + Silbentrennung, geschütztes Leerzeichen vor
  Einheiten); Kennzahlen im Bericht auf schmalen Bildschirmen paarweise untereinander.

## 0.6.0 – 03.12.2026 · Etappe 6: Statistik & Arztbericht
- Statistik-Bereiche Blutzucker · Training · Ernährung · Körper · Gesundheit (nur eingeschaltete Module),
  Zeitraum 14/30/90 Tage für Ernährung, Körper, Gesundheit.
- Ernährung: KH je Tag (Säulen, eigenes Ziel gestrichelt), Ø KH/kcal/Eiweiß/Fett/Ballaststoffe je erfasstem Tag,
  größte KH-Quellen, Blutzucker rund um Mahlzeiten.
- Körper: Gewicht mit geglättetem Trend, Veränderung im Zeitraum, BMI und Taille ÷ Größe, Umfänge mit Delta.
- Gesundheit: Schlaf (Säulen) und Ruhepuls, Schritte mit eigenem Tagesziel, Blutdruck systolisch/diastolisch
  (zwei Skalen, Linienart + Punktform), Einnahmen (erst ab Anlegen des Plans), Stimmung, Energie, Wasser.
- Zusammenhänge: zwei wählbare Tagesreihen (14 Reihen je nach Modul), Versatz „vom Vortag“, Pearson-r ab
  7 gemeinsamen Tagen mit neutralen Worten, Hinweis „Gemeinsamer Verlauf beweist keine Ursache.“
- Arztbericht: eine druckbare Seite (window.print, „Als PDF sichern“), Vorgabe aus den Einstellungen, 14/30/90 Tage;
  Kopf, Blutzucker-Kennzahlen, Zeit im Zielbereich als Balken, Tagesprofil, Unterzuckerungen, Labor-HbA1c,
  Gewicht und Taille, Blutdruck, Medikamente und Einnahme, Schritte, Training je Woche, KH je Tag; Fußzeile mit
  Zeitraum, Datum und „kein Medizinprodukt“. Druck immer hell, nur der Bericht.
- Neue Diagramme barSvg und dualSvg; tests/stats.test.mjs (6), zwei neue Browser-Tests bei 320 pt.

## 0.5.0 – 03.12.2026 · Etappe 5: Körper & Gesundheit
- Mehr › Körper & Gewicht: Check-ins (Meta „bodyWeights“, IRONLOG-Format) mit Gewicht 30–350 kg und Umfängen
  bis 250 cm (Hals; Brust, Schultern, Taille, Hüfte, Arme, Beine entspannt/angespannt, Gliedmaßen optional L/R).
  Bearbeiten ändert nur sichtbare Felder, unbekannte Felder bleiben erhalten; gleicher Tag wird zusammengeführt.
- Zielgewicht (Meta „weightGoals“, ohne eigene Ziele aus dem Steckbrief) mit Zwischenzielen alle 5 kg,
  Fortschritt, erreichten Etappen mit Datum; Trend (28 Tage, geglättet), Prognose nach Hall et al. 2011 als Spanne,
  Hinweise bei wenigen Daten, Stillstand, falscher Richtung, Plateau.
- Kennzahlen mit Info-Knopf (Formel, Quelle): BMI, Taille ÷ Größe (Stufen ①–④ nach Ashwell & Hsieh, ohne
  Bewertung), Körperfett US-Navy, fettfreie Masse, Grundumsatz (Katch-McArdle bzw. Mifflin-St Jeor);
  Energiebilanz (Kalman-geglättet) rein informativ. Figur-SVG mit Zeichen + Text je Zone.
- Mehr › Gesundheit: Medikamente & Supplements (Meta „medications“, Store „medlog“) – Plan mit eigenem Mengentext,
  Uhrzeiten, Wochentagen, pausieren; Abhaken/Auslassen je Zeitpunkt, Einnahmen außer Plan, Serie. Keine Dosis-
  berechnung, keine Vorschläge.
- Tageswerte im Store „daily“: Schlaf (Minuten), Schlafqualität 1–5, Ruhepuls, Schritte, aktive kcal.
  Blutdruck-Schnitte morgens (4–12 Uhr) und abends (ab 17 Uhr), Löschen mit Rückgängig.
- Apple Health: Kurzbefehl-Text (Art; Datum[ Zeit]; Wert) oder export.zip/export.xml. Eigener ZIP-Leser
  (Zentralverzeichnis, ZIP64, DecompressionStream „deflate-raw“), XML Stück für Stück mit Fortschritt und Abbrechen.
  Mehrere Quellen je Tag nicht addiert, Schlaf als Vereinigung der Schlafphasen (Aufwachtag), lb/mmol umgerechnet.
  Vorschau mit Zeitraum, Arten, neu/übersprungen; vorhandene Werte werden nie überschrieben.
- Heute: Kacheln Medikamente, Schlaf · Ruhepuls, Gewicht; Schnellerfassung mit Medikament und Gewicht.
- Tests: tests/body.test.mjs (19), zwei neue Browser-Tests bei 320 pt; Ansichten-Test prüft auch die neuen Seiten.

## 0.4.0 – 03.12.2026 · Etappe 4: Training
- Tab Training (aus IRONLOG übernommen und angepasst): Wochenleiste mit Zeichen statt nur Farbe (✓ • P – K),
  Trainingstag aus dem Plan (Wochentage je Tag), Übungskarten mit Gerät (kg/Pin), Einstellnotiz, „Zuletzt“,
  Sätzen (Gewicht, Wdh., Teilwiederholungen, Aufwärm-/Drop-Sätze), Fortschrittsring.
- Vorwerte als Platzhalter, leer abhaken übernimmt sie; strikt nie von später (gleicher Tag: nur vorher gespeichert).
- Bestwerte: Gewichts-/Stufen-PR und e1RM-PR (Brzycki ≤ 10 Wdh., Epley darüber, Schwelle 0,15 kg bzw. 0,5 %),
  erste Einheit = Ausgangswert, Aufwärmsätze zählen nicht, gleiche Leistung im selben Training nur einmal.
- Timer: Start mit erstem Satz, anhalten, von Hand, Kappung bei 3,5 h; Entwürfe in Meta „drafts“ (Schlüssel
  JJJJ-MM-TT_splitId), gesichert beim Wechsel in den Hintergrund.
- Pause/geskippt/krank, Löschen mit Rückgängig, Bearbeiten gespeicherter Einheiten mit Speichern/Verwerfen.
- Blutzucker-Karte im Training (letzter Wert mit Symbol, Hypo-Hinweis mit eigenem Text), Knöpfe mit Kontext
  „vor/nach Sport“.
- Abschluss-Sheet (Sätze, Übungen, Dauer, Verbrauch ≈ (MET − 1) × kg × h, neue Bestwerte), Recap 1080 × 1350
  in drei Stilen, Teilen direkt im Tippen, ein Export pro Tippen, sonst Download.
- Mehr › Trainingsplan und › Übungen & Geräte; Sortieren per Ziehen; Wochenziele je Muskelgruppe.
- Statistik › Training: Konsistenz (12 Wochen), Muskel-Heatmap, Drücken/Ziehen und Ober-/Unterkörper,
  Verlauf je Übung (e1RM bzw. höchste Stufe), Werte vor/nach Training (auch im Bereich Blutzucker), Verlauf.
- Schema nur erweitert (Split-Feld „weekdays“ optional); IRONLOG-Backups bleiben importierbar.
- Korrektur: Sheets, die vor dem ersten Bild geschlossen werden, bekommen kein „open“ mehr (kein Geister-Sheet).
- Tests: tests/training.test.mjs (e1RM, PR-Regeln, Vorwerte, Wochentage inkl. Sommerzeit, Verbrauch, Timer,
  Entwürfe, Konsistenz, Blutzucker rund ums Training, IRONLOG-Rundreise) und zwei Browser-Tests (320 pt dunkel).

## 0.3.2 – 03.12.2026 · Korrektur
- Barcode: sehr schnelle Antwort von Open Food Facts kam an, bevor das Warte-Sheet als „offen“ markiert war, und wurde verworfen. Der Zustand wird jetzt über onClose verfolgt.

## 0.3.1 – 03.12.2026 · Korrektur
- Statistik: Labor-HbA1c-Zeile (Wert + Datum) lief bei 320 pt über die Breite; Datum jetzt in eigener Zeile.
- Browser-Tests rechnen mit breiterer Schrift (wie auf dem CI-Rechner) und prüfen das Layout auch nach einem Labor-Eintrag.

## 0.3.0 – 03.12.2026 · Etappe 3: Ernährung
- Tab Ernährung: Tag vor/zurück, Tagessumme (KH groß, kcal, Eiweiß, Fett, Ballaststoffe, Zucker) gegen eigene Ziele;
  unbekannte Werte werden als „Mindestwert“ gekennzeichnet; Mahlzeiten (Frühstück … Spät) mit Blutzucker davor
  (≤ 60 min) und höchstem Wert in 3 Std. danach, nur beschreibend.
- Lebensmittel/Gerichte je 100 g (kcal, KH, Zucker, Eiweiß, Fett, Ballaststoffe), bis 12 Portionen, Suche nach
  Name/Marke (Umlaute egal), oft genutzte zuerst; Bearbeiten ändert frühere Einträge nicht.
- Barcode-Scanner: ZXing lokal bzw. BarcodeDetector, Rückkamera, Dauer-Autofokus/leichter Zoom, Makro-Kamera auf
  dem iPhone Pro, Licht; Kamera stoppt bei Treffer, Schließen und Wechsel in den Hintergrund; Nummer von Hand.
- Open Food Facts nur auf Tipp („Online suchen“ / Barcode), Hinweis was gesendet wird; Werte inkl. Zucker,
  Portionen „Portion“ und „Packung“; Prüf-Dialog vor dem Sichern; fehlende Werte leer.
- Eintragen in Gramm oder Portionen mit Live-Vorschau „danach heute: … g KH / … kcal“; Schnell eintragen (Werte je
  Portion, gleiche Formel), Vortag übernehmen (mit Rückgängig), Mahlzeiten-Vorlagen.
- Netto-Analyse (Zutaten roh, Endgewicht → je 100 g; Entwurf in drafts.netAnalysis gesichert).
- Restbudget: Mengen eigener Lebensmittel, die weder offene kcal noch offene KH überschreiten.
- Ziele (kcal, Eiweiß, KH, Fett, Ballaststoffe) ab Datum, optional eigene Werte für Trainingstage.
- Statistik: „Rund um Mahlzeiten“. Unterzuckerungen zeigen KH der 4 Std. davor.
- Fix: Neu gezeichnete Formulare behalten Getipptes auch in Feldern ohne Fokus.
- Code: gemeinsamer Kern (core.js), Ernährungslogik (nutrition.js), Scanner (scanner.js), Ansicht (view-food.js).

## 0.2.0 – 03.12.2026 · Etappe 2: Heute & Blutzucker
- Heute: Blutzucker eintragen (Wert, Datum, Uhrzeit, Situation, Notiz; ungewöhnliche Werte werden nachgefragt),
  bearbeiten und löschen; Tageskurve 0–24 Uhr mit Zielband, Unterzucker-Linie und Markierungen (Essen, Training,
  Medikament); Tag vor/zurück; Wertliste; Tageskarte mit Zielbereich, Mittelwert, Unterzuckerungen, KH/kcal,
  Wasser (+250/+500 mit Rückgängig), Schritte, Blutdruck, Stimmung/Energie.
- Einordnung nur gegen die eigenen Ziele mit Form und Text (▼ unter · ● im · ▲ über), nie nur über Farbe.
- Unterzucker-Hinweis: ruhig, zeigt nur das selbst eingetragene Vorgehen.
- Kennzahlen (Heute/7/14/30/90 Tage): TIR/TBR/TAR inkl. <54 und >250 (Battelino 2019), Mittelwert, SD, CV,
  GMI nur ab 14 Tagen und 70 % Sensorabdeckung (Bergenstal 2018), Labor-HbA1c; Info-Knopf mit Formel und Quelle.
- Statistik: Tagesprofil (Median, 25–75 %, 5–95 %), Liste der Unterzuckerungen.
- „+“-Schnellerfassung: Blutzucker, Blutdruck, Stimmung/Energie, Wasser (Module werden beachtet).
- CSV-Import für Sensordaten (LibreView de/en, Dexcom Clarity, generisch; Komma/Semikolon/Tab; mg/dL oder
  mmol/L; Datumsreihenfolge wählbar, wenn mehrdeutig); nur ergänzen, Dubletten (±60 s) werden übersprungen.
- Beispieldaten (14 Tage, alle 15 min) ein- und ausschaltbar.

## 0.1.0 – 03.12.2026 · Etappe 1: Gerüst
- Tabs Heute, Ernährung, Training, Statistik, Mehr im Liquid-Glass-Stil (schwebende Tab-Leiste, Glas nur für
  Bedienelemente), hell und dunkel automatisch, acht Akzentfarben; „Transparenz reduzieren“, „Kontrast erhöhen“
  und „Bewegung reduzieren“ werden beachtet.
- Einstellungen: Steckbrief (Größe, Alter, Gewicht, Ziel), Zielwerte mit Herkunft (allgemeine Vorgabe / selbst /
  vom Arzt), Vorgehen bei Unterzucker, Blutdruck-Ziel, Tagesziele Wasser und Schritte, Einheit mg/dL oder mmol/L,
  alle zehn Module an- und abschaltbar, Alles zurücksetzen (doppelt bestätigt).
- Daten: IndexedDB „GlukoLogDB“ Version 1; Backup über Teilen-Menü oder Download; Laden aus Datei oder Text mit
  Vorschau, Ergänzen oder Ersetzen, vorher Schnappschuss; liest IRONLOG-Backups bis Version 10.
- Offline-fähig über Service Worker; neue Versionen laden im Hintergrund, „Neu starten“ sichert vorher einen
  Schnappschuss.
- Tests: Logik (node --test) und Browser (Playwright, 320/390/440 pt, hell/dunkel), ESLint no-undef.
