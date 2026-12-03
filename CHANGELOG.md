# GlukoLog – Änderungen

In der App: **Mehr › Was ist neu?**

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
