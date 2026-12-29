// backend/src/utils/itineraryPlanner.js
//
// Fase A · D13 — Planificación pura de un itinerario multi-profesional.
// Sin acceso a base de datos: recibe ventanas de atención y citas ocupadas
// por profesional en milisegundos y ubica cada servicio a continuación del
// anterior (encadenado), saltando a la primera hora libre si el profesional
// está ocupado.

'use strict';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 20;

/**
 * Valida y normaliza la lista de items del itinerario.
 * `professional_id` puede venir null/omitido/"any" → “Cualquiera disponible”.
 */
function normalizarItemsItinerario(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: 'Debes indicar al menos un servicio para el itinerario.' };
  }
  if (raw.length > MAX_ITEMS) {
    return { ok: false, error: `Máximo ${MAX_ITEMS} servicios por itinerario.` };
  }
  const items = [];
  const vistos = new Set();
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i] || {};
    const serviceId = String(it.service_id ?? it.serviceId ?? '').trim().toLowerCase();
    if (!UUID_RE.test(serviceId)) {
      return { ok: false, error: `Servicio inválido en la posición ${i + 1}.` };
    }
    if (vistos.has(serviceId)) {
      return { ok: false, error: 'Un servicio no puede repetirse en el itinerario.' };
    }
    vistos.add(serviceId);

    let professionalId = null;
    const rawPro = it.professional_id ?? it.professionalId ?? it.provider_id ?? it.providerId;
    const textoPro = String(rawPro ?? '').trim().toLowerCase();
    if (textoPro !== '' && textoPro !== 'any' && textoPro !== 'cualquiera' && textoPro !== 'null') {
      const n = Number(rawPro);
      if (!Number.isSafeInteger(n) || n <= 0 || n > 2147483647) {
        return { ok: false, error: `Profesional inválido en la posición ${i + 1}.` };
      }
      professionalId = n;
    }
    items.push({ serviceId, requestedProfessionalId: professionalId });
  }
  return { ok: true, items };
}

function redondearPaso(t, base, stepMs) {
  if (t <= base) return base;
  return base + Math.ceil((t - base) / stepMs) * stepMs;
}

/**
 * Primer hueco libre para un servicio de `durationMinutes` a partir de `desdeMs`.
 * @returns {{startMs:number, endMs:number}|null}
 */
function encontrarHueco({ durationMinutes, windows, busy, desdeMs, stepMin = 5 }) {
  const dur = Number(durationMinutes);
  if (!Number.isFinite(dur) || dur <= 0) return null;
  const durMs = Math.round(dur * 60000);
  const stepMs = Math.max(1, Number(stepMin) || 5) * 60000;
  const ventanas = (windows || []).filter((w) => w && w.endMs > w.startMs)
    .slice().sort((a, b) => a.startMs - b.startMs);
  const ocupados = (busy || []).filter((b) => b && b.endMs > b.startMs)
    .slice().sort((a, b) => a.startMs - b.startMs);

  for (const w of ventanas) {
    let t = redondearPaso(Math.max(Number(desdeMs) || 0, w.startMs), w.startMs, stepMs);
    for (let intento = 0; intento < 300; intento++) {
      if (t + durMs > w.endMs) break;
      const choque = ocupados.find((b) => t < b.endMs && t + durMs > b.startMs);
      if (!choque) return { startMs: t, endMs: t + durMs };
      t = redondearPaso(Math.max(t + stepMs, choque.endMs), w.startMs, stepMs);
    }
  }
  return null;
}

module.exports = { normalizarItemsItinerario, encontrarHueco };
