# GlukoLog – Änderungen

In der App: **Mehr › Was ist neu?**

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
