/* ==========================================================================
   GlukoLog · Bestwert-Effekt (Druckwelle + Marke), aus IRONLOG übernommen.
   Bei „Bewegung reduzieren“ bleibt es bei Meldung und Vibration.
   ========================================================================== */

import { prefersReducedMotion } from './utils.js';

/**
 * Löst eine sichtbare OLED-Schockwelle + Trophy-Label über dem abgehakten Satz aus.
 */
export function triggerPrBurst(anchorEl, label = 'NEUER PR!', fallbackPoint = null) {
  if (typeof document === 'undefined' || prefersReducedMotion()) return;
  // Klappt die Übung nach dem letzten Satz zu, ist der Haken nicht mehr sichtbar – dann gilt die Stelle des Antippens
  const rect = anchorEl && anchorEl.isConnected ? anchorEl.getBoundingClientRect() : null;
  const visible = rect && (rect.width || rect.height);
  if (!visible && !fallbackPoint) return;
  const cx = Math.round(visible ? rect.left + rect.width / 2 : fallbackPoint.x);
  const cy = Math.round(visible ? rect.top + rect.height / 2 : fallbackPoint.y);

  const ring = document.createElement('span');
  ring.className = 'pr-burst-ring';
  ring.style.left = `${cx}px`;
  ring.style.top = `${cy}px`;

  const badge = document.createElement('span');
  badge.className = 'pr-burst-label';
  badge.style.left = `${Math.min(window.innerWidth - 80, Math.max(70, cx))}px`;
  badge.style.top = `${Math.max(44, cy - 18)}px`;
  badge.textContent = `★ ${label}`;

  document.body.append(ring, badge);
  setTimeout(() => {
    ring.remove();
    badge.remove();
  }, 1150);
}
