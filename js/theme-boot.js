/* GlukoLog · Start-Skript: Farbschema VOR dem ersten Zeichnen setzen (kein Aufblitzen).
   Klassisches Skript (kein Modul), damit es blockierend vor dem CSS läuft. */
(function () {
  try {
    var t = JSON.parse(localStorage.getItem('glukolog_theme') || '{}');
    var r = document.documentElement;
    if (t.appearance === 'light' || t.appearance === 'dark') r.setAttribute('data-theme', t.appearance);
    if (t.accent) r.setAttribute('data-accent', String(t.accent).replace(/[^a-z]/g, ''));
  } catch (e) { /* Standard */ }
})();
