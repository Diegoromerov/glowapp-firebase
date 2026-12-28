// backend/src/services/salonNameService.js
//
// Reglas del "nombre comercial visible" del salón:
//   · editable por el dueño con límites (2 cambios aprobados cada 365 días)
//   · 3..60 caracteres, sin URLs/correos/teléfonos ni caracteres de control
//   · único entre salones (comparación sin mayúsculas, tildes ni signos)
//   · nombres sospechosos (marcas notorias, "oficial", mayúsculas sostenidas,
//     muchos símbolos...) no se aplican solos: quedan en cola de revisión
//     (salon_name_history.estado = 'pendiente') y el salón conserva el actual.
// El historial (nombre anterior → nuevo, quién, cuándo, estado) vive en
// salon_name_history.

'use strict';

const MAX_NAME_LENGTH = 60;
const MIN_NAME_LENGTH = 3;
const MAX_CHANGES_PER_YEAR = 2;
const CHANGE_WINDOW_DAYS = 365;

// Términos que mandan el nombre a revisión (no rechazo automático).
const SUSPICIOUS_TERMS = Object.freeze([
  'glowapp', 'glow app', 'oficial', 'oficialmente', 'gobierno', 'alcaldia',
  'gobernacion', 'presidencia', 'ministerio', 'policia', 'ejercito',
  'fiscalia', 'dian', 'sena', 'icbf', 'camara de comercio', 'banco',
  'bancolombia', 'nequi', 'daviplata', 'wompi', 'whatsapp', 'meta',
  'instagram', 'facebook', 'google', 'apple', 'microsoft', 'nike', 'adidas',
  'zara', 'loreal', "l'oreal", 'maybelline', 'nivea', 'dove', 'pantene',
  'avon', 'natura', 'yanbal', 'esika', 'belcorp', 'frisby', 'rappi', 'ifood',
  'uber', 'clinica', 'hospital', 'farmacia', 'universidad', 'colegio',
  'iglesia', 'sebastian', 'sebastián',
]);

function normalizeDisplayName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function foldForCompare(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Clave de comparación: sin tildes, mayúsculas ni signos. */
function nameKey(raw) {
  return foldForCompare(normalizeDisplayName(raw))
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Validación de forma. Devuelve { ok, value } o { ok:false, error }. */
function validateDisplayName(raw) {
  const value = normalizeDisplayName(raw);
  if (!value) return { ok: false, error: 'El nombre del salón no puede quedar vacío.' };
  if (value.length < MIN_NAME_LENGTH) {
    return { ok: false, error: `El nombre del salón debe tener al menos ${MIN_NAME_LENGTH} caracteres.` };
  }
  if (value.length > MAX_NAME_LENGTH) {
    return { ok: false, error: `El nombre del salón no puede superar ${MAX_NAME_LENGTH} caracteres.` };
  }
  if (
    /https?:\/\//i.test(value) || /www\./i.test(value) || /@/.test(value) ||
    /\b\d{7,}\b/.test(value) || /\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/.test(value)
  ) {
    return { ok: false, error: 'El nombre del salón no puede incluir enlaces, correos ni teléfonos.' };
  }
  if (/[<>{}|\\^`]/.test(value)) {
    return { ok: false, error: 'El nombre del salón contiene caracteres no permitidos.' };
  }
  return { ok: true, value };
}

/** Heurística de revisión: devuelve { suspicious, reasons[] }. */
function detectSuspiciousName(value) {
  const reasons = [];
  const folded = foldForCompare(value);
  const compact = folded.replace(/[^a-z0-9]/g, '');
  for (const term of SUSPICIOUS_TERMS) {
    const t = foldForCompare(term);
    if (t.length <= 4) {
      const re = new RegExp(`(^|[^a-z0-9])${t.replace(/[^a-z0-9]/g, '')}([^a-z0-9]|$)`);
      if (re.test(folded)) reasons.push(`incluye "${term}"`);
    } else if (compact.includes(t.replace(/[^a-z0-9]/g, ''))) {
      reasons.push(`incluye "${term}"`);
    }
  }
  const letters = value.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  if (letters.length >= 6) {
    const upper = letters.replace(/[^A-ZÁÉÍÓÚÜÑ]/g, '').length;
    if (upper / letters.length >= 0.8) reasons.push('mayúsculas sostenidas');
  }
  const symbols = (value.match(/[^\p{L}\p{N}\s]/gu) || []).length;
  if (symbols >= 3) reasons.push('demasiados símbolos o emojis');
  if (/(.)\1{3,}/u.test(value)) reasons.push('caracteres repetidos');
  return { suspicious: reasons.length > 0, reasons: [...new Set(reasons)] };
}

/**
 * Estado de cambios de nombre del salón.
 * Solo cuentan los cambios APROBADOS de los últimos 365 días; una solicitud
 * pendiente bloquea nuevos cambios mientras se revisa.
 */
async function getSalonNameState(client, salonId) {
  const pendRes = await client.query(
    `SELECT id, nombre_nuevo, motivo_revision, creado_en
       FROM salon_name_history
      WHERE salon_id = $1 AND estado = 'pendiente'
      ORDER BY creado_en DESC
      LIMIT 1`,
    [salonId]
  );
  const approvedRes = await client.query(
    `SELECT creado_en
       FROM salon_name_history
      WHERE salon_id = $1 AND estado = 'aprobado'
        AND creado_en > NOW() - INTERVAL '${CHANGE_WINDOW_DAYS} days'
      ORDER BY creado_en ASC`,
    [salonId]
  );
  const usedRows = approvedRes.rows || [];
  const usados = usedRows.length;
  let proximo = null;
  if (usados >= MAX_CHANGES_PER_YEAR && usedRows[0]?.creado_en) {
    const oldest = new Date(usedRows[0].creado_en);
    proximo = new Date(oldest.getTime() + CHANGE_WINDOW_DAYS * 24 * 3600 * 1000).toISOString();
  }
  const pend = (pendRes.rows || [])[0] || null;
  return {
    cambios_usados: usados,
    cambios_restantes: Math.max(0, MAX_CHANGES_PER_YEAR - usados),
    max_cambios_por_anio: MAX_CHANGES_PER_YEAR,
    proximo_cambio_permitido: proximo,
    solicitud_pendiente: pend
      ? { id: pend.id, nombre_nuevo: pend.nombre_nuevo, motivo_revision: pend.motivo_revision, creado_en: pend.creado_en }
      : null,
    historial: [], // se rellena aparte si se pide
  };
}

/** ¿Otro salón (distinto de salonId) ya usa este nombre normalizado? */
async function isNameTakenByOtherSalon(client, salonId, candidate) {
  const key = nameKey(candidate);
  if (!key) return false;
  const res = await client.query('SELECT id, nombre_salon FROM salones WHERE id <> $1', [salonId]);
  return (res.rows || []).some((row) => nameKey(row.nombre_salon) === key);
}

module.exports = {
  MAX_NAME_LENGTH,
  MIN_NAME_LENGTH,
  MAX_CHANGES_PER_YEAR,
  CHANGE_WINDOW_DAYS,
  SUSPICIOUS_TERMS,
  normalizeDisplayName,
  foldForCompare,
  nameKey,
  validateDisplayName,
  detectSuspiciousName,
  getSalonNameState,
  isNameTakenByOtherSalon,
};
