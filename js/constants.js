/* ==========================================================================
   GlukoLog · Stammdaten & Konstanten
   Build-Kennung: identisch in index.html (meta), js/constants.js, sw.js, package.json
   ========================================================================== */

export const APP_VERSION = '0.9.1';
export const APP_BUILD = '0.9.1';
export const BACKUP_APP_ID = 'GLUKOLOG';
export const BACKUP_VERSION = 1;
export const IRONLOG_APP_ID = 'IRONLOG_GYM_TRACKER';
export const IRONLOG_MAX_VERSION = 10;

export const DAY_MS = 86400000;
export const MG_PER_MMOL = 18.016;

export const WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const MONTHS_SHORT = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];

/** Plausibilitätsgrenzen (großzügig, Abschnitt 3). */
export const LIMITS = {
  weightKg: [30, 350],
  heightCm: [120, 230],
  circumferenceCm: [10, 250],
  age: [14, 110],
  glucoseMgdl: [20, 600],       // außerhalb: Rückfrage
  glucoseHardMgdl: [10, 1000],  // außerhalb: nicht speicherbar
  hba1c: [3, 20],
  sys: [60, 260],
  dia: [30, 160],
  waterGoalMl: [0, 10000],
  stepsGoal: [0, 100000]
};

/** Module (alle an- und abschaltbar). */
export const MODULES = [
  { id: 'glucose', name: 'Blutzucker' },
  { id: 'nutrition', name: 'Ernährung' },
  { id: 'training', name: 'Krafttraining' },
  { id: 'body', name: 'Körper & Gewicht' },
  { id: 'sleep', name: 'Schlaf & Ruhepuls' },
  { id: 'activity', name: 'Schritte & Aktivität' },
  { id: 'water', name: 'Wasser' },
  { id: 'meds', name: 'Medikamente & Supplements' },
  { id: 'bp', name: 'Blutdruck' },
  { id: 'mood', name: 'Stimmung & Energie' }
];
export const MODULE_IDS = MODULES.map((m) => m.id);

/** Akzentfarben (Liquid Glass, wählbar). Werte in theme.css. */
export const ACCENTS = [
  { id: 'blau', name: 'Blau' },
  { id: 'indigo', name: 'Indigo' },
  { id: 'gruen', name: 'Grün' },
  { id: 'mint', name: 'Mint' },
  { id: 'orange', name: 'Orange' },
  { id: 'pink', name: 'Pink' },
  { id: 'lila', name: 'Lila' },
  { id: 'graphit', name: 'Graphit' }
];
export const APPEARANCES = [
  { id: 'auto', name: 'Automatisch (wie iPhone)', short: 'Auto' },
  { id: 'light', name: 'Hell', short: 'Hell' },
  { id: 'dark', name: 'Dunkel', short: 'Dunkel' }
];
export const THEME_KEY = 'glukolog_theme';

/** Herkunft eines Zielwertes – wird in Einstellungen und Bericht angezeigt. */
export const SOURCE_LABEL = {
  default: 'allgemeine Vorgabe (Time-in-Range-Konsens 2019), mit deinem Arzt abstimmen',
  self: 'selbst genannt, mit deinem Arzt abstimmen',
  doctor: 'mit dem Arzt abgestimmt'
};

/** Kurzform für Listenzeilen. */
export const SOURCE_SHORT = { default: 'allgemeine Vorgabe · mit deinem Arzt abstimmen', self: 'selbst genannt · mit deinem Arzt abstimmen', doctor: 'mit dem Arzt abgestimmt' };

export const HYPO_PLAN_HINT = 'Bitte mit deinem Arzt ein Vorgehen festlegen und hier eintragen.';
export const NOT_MEDICAL = 'Persönliches Tagebuch, kein Medizinprodukt.';

/** Steckbrief (Startwerte). Alles unter Mehr › Einstellungen änderbar. */
export const DEFAULT_SETTINGS = Object.freeze({
  name: '',
  sex: 'm',
  heightCm: 186,
  age: 44,
  ageAsOf: '2026-12-03',
  startWeightKg: 156,
  targetWeightKg: 120,
  diabetesType: '2',
  diagnosisDate: null,           // „vor etwa 2 Wochen“ – genaues Datum trägst du selbst ein
  glucoseUnit: 'mgdl',           // Anzeige: mgdl | mmol (intern immer mg/dL)
  targetLow: 70,
  targetHigh: 180,
  targetSource: 'default',
  hypoLimit: 70,
  hypoSource: 'default',
  hypoPlan: '',
  hba1cTarget: 7.0,
  hba1cTargetSource: 'self',
  bpTargetSys: null,
  bpTargetDia: null,
  bpTargetSource: null,
  waterGoalMl: 2500,
  stepsGoal: 6000,
  reportDays: 30,
  modules: Object.fromEntries(MODULE_IDS.map((id) => [id, true])),
  accent: 'blau',
  appearance: 'auto'
});

/** Bereiche der Datenbank. */
export const RECORD_STORES = ['glucose', 'vitals', 'medlog', 'daily', 'exercises', 'machines', 'splits', 'sessions'];
export const META_KEYS = [
  'settings', 'medications', 'nutriFoods', 'nutriLog', 'nutriGoals', 'nutriTemplates', 'bodyWeights', 'bodyProfile',
  'weightGoals', 'labValues', 'drafts', 'volumeTargets', 'lastBackupAt', 'seenChangelog', 'preUpdateSnapshot', 'appBuild'
];
/** Meta-Schlüssel, die ins Backup gehören (Schnappschuss und Zeitstempel nicht). */
export const BACKUP_META_KEYS = META_KEYS.filter((k) => !['preUpdateSnapshot', 'lastBackupAt', 'seenChangelog', 'appBuild'].includes(k));

export const STORE_LABELS = {
  glucose: 'Blutzuckerwerte', vitals: 'Blutdruckwerte', medlog: 'Einnahmen', daily: 'Tageswerte',
  exercises: 'Übungen', machines: 'Geräte', splits: 'Trainingstage', sessions: 'Trainingseinheiten',
  nutriFoods: 'Lebensmittel', nutriLog: 'Ernährungseinträge', bodyWeights: 'Körper-Check-ins',
  medications: 'Medikamente', labValues: 'Laborwerte', nutriTemplates: 'Mahlzeiten-Vorlagen'
};

export const CHANGELOG = [
  {
    v: '0.9.1',
    date: '2026-12-04',
    items: [
      'Geprüft auf iPhone Pro Max (430 und 440 pt, hell und dunkel): „Unterzuckerungen“ in der Tageskarte trennt jetzt sauber statt an den Rand zu stoßen.'
    ]
  },
  {
    v: '0.9.0',
    date: '2026-12-04',
    items: [
      'Diagramme neu: größere Schrift, ruhigere Achsen mit runden Zahlen, Endwert direkt an der Linie. Antippen zeigt Datum und Wert mit einer Hilfslinie.',
      'Blutdruck und Zusammenhänge ohne zweite y-Achse: Blutdruck auf einer gemeinsamen Achse (● sys, ◆ dia), Zusammenhänge als zwei übereinanderliegende Felder mit gemeinsamer Zeitachse.',
      'Farben für unter/im/über dem Zielbereich neu abgestimmt und auf Farbfehlsichtigkeit geprüft – die Zeichen ▼ ● ▲ bleiben.',
      'Kleine iPhones: Tab „Ernährung“ nicht mehr abgeschnitten, das Datum auf „Heute“ ohne Jahr, ⓘ-Knöpfe bleiben beim Text, der +-Knopf verdeckt das Seitenende nicht mehr, keine Trennungen wie „Blut-zucker“.',
      'Ernährung: die Liste „Wie dein Blutzucker auf Mahlzeiten reagiert“ zeigt erst fünf Einträge, der Rest auf Tipp.',
      'Einführung: gleich hohes Blatt beim Blättern, Wischen zum Blättern, ein Symbol je Seite und die Einordnung an drei Beispielwerten.'
    ]
  },
  {
    v: '0.8.0',
    date: '2026-12-04',
    items: [
      'Neu: Einführung – fünf kurze Seiten beim ersten Start (Was ist GlukoLog, Home-Bildschirm, Zielwerte, Eintragen, Sichern). Jederzeit unter Mehr › Einführung.',
      'Neu: Hilfe & Anleitungen unter Mehr – Installieren, Sichern und Umziehen, Sensor-CSV, Apple Health, Arztbericht als PDF, Datenschutz.',
      'Apple Health per Kurzbefehl: ausführliche Anleitung mit den Aktionsnamen der Kurzbefehle-App und „Aus Zwischenablage holen“ – im Plus-Menü („Health holen“) und unter Gesundheit.',
      'Der Kurzbefehl-Text darf jetzt das iPhone-Datumsformat („3. Dez. 2026 um 07:10“), Werte mit Einheit („84,2 kg“, „6,9 mmol/L“) und Health-Namen („Ruheherzfrequenz“, „Blutdruck systolisch“) enthalten. Nicht lesbare Zeilen werden angezeigt.'
    ]
  },
  {
    v: '0.7.0',
    date: '2026-12-03',
    items: [
      'Feinschliff nach zwei unabhängigen Prüfungen: Gewicht und Maße am selben Tag (z. B. aus Apple Health oder einer Sicherung) werden zusammengeführt statt überschrieben.',
      'Medikamentenplan: Änderungen gelten ab heute – frühere Tage behalten den Plan, der damals galt.',
      'Sensor-CSV: Werte „LO“/„HI“ außerhalb des Messbereichs werden mit Hinweis übernommen statt verworfen.',
      'Blutdruck: Hast du ein Ziel eingetragen, werden Messungen und Schnitte dagegen eingeordnet (● / ▲ mit Text).',
      'Mehr Erklärungen mit Formel und Quelle (Unterzuckerungen, Standardabweichung, Durchschnitte) und ein Abschnitt „Berechnungen“ im Arztbericht.',
      'Darstellung: Zahlen, Daten und Einheiten brechen auf kleinen iPhones nicht mehr mitten im Wort um; einheitliche Zeichen ▼ ● ▲ für die Einordnung.',
      'Kleinigkeiten: Tausenderpunkt bei kcal und Gramm, Schlaf „7.30“ als 7:30, englische Tausender im Kurzbefehl, mmol/L-Werte bleiben beim bloßen Sichern unverändert.'
    ]
  },
  {
    v: '0.6.0',
    date: '2026-12-03',
    items: [
      'Statistik in fünf Bereichen: Blutzucker, Training, Ernährung, Körper und Gesundheit – mit Zeitraum 14, 30 oder 90 Tage.',
      'Ernährung: Kohlenhydrate je Tag als Säulen (mit deinem Ziel), Durchschnitte je erfasstem Tag, größte KH-Quellen, Blutzucker rund um Mahlzeiten.',
      'Körper: Gewichtsverlauf mit Trend, Umfänge mit Veränderung im Zeitraum. Gesundheit: Schlaf, Ruhepuls, Schritte, Blutdruck, Einnahmen, Stimmung und Wasser.',
      'Zusammenhänge: zwei Reihen frei wählbar (z. B. Schlaf und Blutzucker), wahlweise vom Vortag, mit Kennzahl r – gemeinsamer Verlauf beweist keine Ursache.',
      'Neu: Arztbericht (Mehr › Arztbericht oder aus der Statistik) – eine druckbare Seite für 14, 30 oder 90 Tage, auch als PDF, komplett offline.'
    ]
  },
  {
    v: '0.5.0',
    date: '2026-12-03',
    items: [
      'Neu: Mehr › Körper & Gewicht – Check-ins mit Gewicht und Umfängen (entspannt/angespannt, Arme und Beine wahlweise links/rechts), Veränderung zum Vorwert, Löschen mit Rückgängig.',
      'Zielgewicht aus deinem Steckbrief mit Zwischenzielen alle 5 kg, Fortschritt und Prognose als Spanne (Modell nach Hall et al.) – oder ein klarer Hinweis, wenn es noch keine gibt.',
      'Kennzahlen mit Formel und Quelle: BMI, Taille ÷ Größe, Körperfett nach US-Navy, fettfreie Masse, Grundumsatz; Energiebilanz aus deinen Einträgen – rein informativ.',
      'Figur nach deinen Maßen, Zonen immer mit Zeichen und Text.',
      'Neu: Mehr › Gesundheit – Medikamente & Supplements als Plan (Name und Menge als dein eigener Text, Uhrzeiten, Wochentage) zum Abhaken, mit Serie; Einnahmen außer Plan.',
      'Schlaf, Schlafqualität, Ruhepuls, Schritte und aktive Kalorien je Tag; Blutdruck-Schnitte morgens und abends (7 und 30 Tage).',
      'Apple Health: Text aus einem Kurzbefehl einfügen oder export.zip/export.xml wählen – auch große Exporte, Stück für Stück. Zeitraum und Arten wählbar, Vorhandenes wird nicht überschrieben.',
      'Heute zeigt Medikamente, Schlaf und Gewicht; „+“ hat Medikament und Gewicht.'
    ]
  },
  {
    v: '0.4.0',
    date: '2026-12-03',
    items: [
      'Neu: Tab Training – Wochenleiste mit Zeichen (✓ Training, • Entwurf, P Pause, – geskippt, K krank), Trainingstag aus deinem Plan, Sätze mit Gewicht oder Pin-Stufe, Wiederholungen, Teilwiederholungen, Aufwärm- und Drop-Sätzen.',
      'Vorwerte stehen grau in den Feldern – leer abhaken übernimmt sie. Beim Nachtragen oder Bearbeiten zählen nur frühere Einheiten.',
      'Bestwerte (Gewicht, e1RM, Pin-Stufe) mit Effekt und Meldung; die erste Einheit an einem Gerät ist der Ausgangswert.',
      'Timer startet mit dem ersten Satz und hält nach 3,5 Stunden an; angefangene Einheiten bleiben auch nach dem Schließen der App erhalten.',
      'Pause, geskippt oder krank eintragen; Einheiten löschen mit Rückgängig.',
      'Blutzucker rund ums Training: letzter Wert davor, Knopf für den Wert danach – nur beschreibend.',
      'Workout-Recap als Bild (3 Stile, Blutzucker vor/nach wahlweise) zum Teilen oder Speichern.',
      'Mehr › Trainingsplan (Wochentage, Übungen per Ziehen sortieren, Ziel-Sätze, Wochenziele) und Übungen & Geräte (Grundausstattung, Einstellnotizen).',
      'Statistik › Training: Konsistenz, Muskel-Heatmap, Verteilung der Sätze, Verlauf je Übung, Werte vor/nach Training, letzte Einträge mit geschätztem Verbrauch – jeweils mit Erklärung und Quelle.',
      'IRONLOG-Backups mit Trainingsdaten werden vollständig übernommen.',
      'Behoben: ein Fenster, das sofort wieder schloss, konnte kurz unsichtbar über der App liegen bleiben.'
    ]
  },
  {
    v: '0.3.2',
    date: '2026-12-03',
    items: ['Barcode: Kam die Antwort von Open Food Facts sehr schnell, öffnete sich manchmal kein Prüf-Dialog. Behoben.']
  },
  {
    v: '0.3.1',
    date: '2026-12-03',
    items: ['Statistik: Labor-HbA1c mit Datum passt jetzt auch auf schmale iPhones (320 pt) ohne seitliches Verrutschen.']
  },
  {
    v: '0.3.0',
    date: '2026-12-03',
    items: [
      'Ernährung: Tagessumme mit Kohlenhydraten im Fokus, Ziele für Ruhe- und Trainingstage (gültig ab Datum), Tagesansicht nach Mahlzeiten mit Blutzucker davor und danach.',
      'Lebensmittel und Gerichte je 100 g inkl. Zucker, bis zu 12 Portionen; Suche nach Name oder Marke, oft genutzte zuerst. Fehlende Werte bleiben leer statt 0.',
      'Barcode-Scanner (läuft auf dem Gerät, Kamera geht immer aus) und Open Food Facts – nur auf deinen Tipp, Werte vor dem Sichern prüfen.',
      'Eintragen in Gramm oder Portionen mit Live-Vorschau „danach heute“; Schnell eintragen, Vortag übernehmen, Mahlzeiten-Vorlagen.',
      'Netto-Analyse für Selbstgekochtes (Zutaten roh, Endgewicht) – der Entwurf bleibt gesichert.',
      'Restbudget: welche deiner Lebensmittel noch ins Tagesziel passen, rein rechnerisch.',
      'Statistik: „Rund um Mahlzeiten“ (Wert davor, höchster Wert in 3 Stunden danach).'
    ]
  },
  {
    v: '0.2.0',
    date: '2026-12-03',
    items: [
      'Heute: Blutzucker eintragen mit Situation und Notiz, Tageskurve mit Zielband und Markierungen für Essen, Training und Medikamente, Tag vor- und zurückblättern.',
      'Jeder Wert wird nur an deinen eigenen Zielen eingeordnet: ▼ unter, ● im, ▲ über dem Zielbereich.',
      'Unter deiner Unterzucker-Grenze erscheint ruhig dein eigenes Vorgehen.',
      'Kennzahlen für Heute, 7, 14, 30 und 90 Tage: Zielbereich, Mittelwert, Schwankung, GMI (nur mit genug Sensordaten), Labor-HbA1c – jede mit Erklärung und Quelle.',
      'Statistik: Tagesprofil und Liste der Unterzuckerungen.',
      'Neuer „+“-Knopf: Blutzucker, Blutdruck, Stimmung und Wasser mit wenigen Tipps.',
      'Sensordaten aus CSV importieren (LibreView, Dexcom Clarity und ähnliche) – nur ergänzen, Dubletten werden übersprungen.',
      'Beispieldaten zum Ausprobieren in den Einstellungen.'
    ]
  },
  {
    v: '0.1.0',
    date: '2026-12-03',
    items: [
      'Erste Fassung: Gerüst mit Tabs Heute, Ernährung, Training, Statistik und Mehr im Liquid-Glass-Stil, hell und dunkel automatisch, Akzentfarbe wählbar.',
      'Einstellungen mit deinem Steckbrief, Zielwerten (mit Herkunft gekennzeichnet) und Modulen zum An- und Abschalten.',
      'Backup sichern (Teilen-Menü oder Download) und einspielen mit Vorschau – auch IRONLOG-Backups. Vor jedem Update ein automatischer Schnappschuss.',
      'Läuft komplett offline; alle Daten bleiben auf deinem Gerät.'
    ]
  }
];
