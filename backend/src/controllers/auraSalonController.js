// backend/src/controllers/auraSalonController.js
// «Aura en el salón»: consultas de LECTURA y ACCIONES de escritura con
// confirmación (F1 + F2 + F3).
//
//  · POST /api/salon/:salonId/aura/ask      → responde caja / agenda /
//    liquidaciones (reglas, sin LLM), o propone una acción de escritura
//    (movimiento de caja, servicio sin cita, adelanto) con token de confirmación.
//  · POST /api/salon/:salonId/aura/confirm  → ejecuta o rechaza la propuesta.
//  · GET  /api/salon/:salonId/aura/faq      → preguntas frecuentes (F1/F2).
//  · PUT  /api/salon/:salonId/aura/faq      → curaduría del dueño/admin (F2).
//
// Reglas:
//  · Respeta el rol: el colaborador no ve la caja completa ni las liquidaciones;
//    su agenda sólo muestra sus propias citas.
//  · No inventa cifras: si una consulta falla, lo dice.
//  · Escritura: primero se PROPONE (tabla salon_aura_actions, estado PROPUESTA)
//    y sólo se ejecuta con POST /confirm del mismo usuario y con su rol permitido.
//    Cada propuesta queda auditada (parámetros, resultado, quién y cuándo).

'use strict';

const crypto = require('crypto');
const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const { hasEntitlement } = require('../config/saasEntitlements');
const salonWorkersController = require('./salonWorkersController');
const salonBookingController = require('./salonBookingController');
const { nuevaConstancia } = require('./cajaController');
const { PLAN_CATALOG } = require('../config/saasCatalog');
const usageMeteringService = require('../services/usageMeteringService');

// Carga perezosa de ragService (conocimiento de belleza en src/services) para no
// romper tests sin sus deps (NVIDIA NIM, etc.). Si falla el require se avisa en
// el log: antes el catch silencioso hacía creer que el RAG devolvía vacío.
let _ragService = null;
function getRagService() {
  if (!_ragService) {
    try {
      _ragService = require('../services/ragService');
    } catch (e) {
      console.warn('⚠️ Aura: no se pudo cargar ragService:', e.message);
      _ragService = { searchBeautyKnowledge: async () => [], formatKnowledgeContext: () => '' };
    }
  }
  return _ragService;
}

const SUGERENCIAS = [
  '¿Cuánto ingresó hoy?',
  '¿Qué citas hay hoy?',
  '¿Qué citas hay mañana?',
  '¿Cuánto debo liquidar este periodo?',
  '¿Hay stock bajo?',
  '¿Quiénes son mis clientes más frecuentes?',
  '¿Cuál es mi plan?',
];

/** F4: sugerencias según el rol (el empleado sólo ve su agenda). */
function sugerenciasPara(subRol) {
  const rol = String(subRol || '').toUpperCase();
  if (['EMPLEADO', 'PRESTADOR_INDEPENDIENTE'].includes(rol)) {
    return ['¿Qué citas hay hoy?', '¿Qué citas hay mañana?'];
  }
  if (['RECEPCIONISTA', 'MANAGER'].includes(rol)) {
    return SUGERENCIAS.filter((s) => !/plan/i.test(s));
  }
  return SUGERENCIAS;
}

const MAX_PREGUNTA = 300;

// F4 — señales de que la pregunta trata sobre datos/operación del salón:
// si aparecen, el fallback RAG NO se consulta y se responde «desconocido».
// (Evita que "cuánto vendí ayer de maquillaje" reciba un artículo de belleza.)
const RE_SENAL_NEGOCIO =
  /\b(mi|mis|del salon|salon|vend\w*|factur\w*|ingres\w*|gast\w*|caja|cita|agenda|client\w*|stock|inventario|producto|plan|liquidacion|liquidaciones|comision|comisiones|emplead\w*|trabajador\w*)\b/;

function enteroPositivo(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Minúsculas, sin tildes y sin signos: base para detectar la intención. */
function normalizar(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectarIntencion(q) {
  if (/\b(inventario|stock|insumos?|agotad[oa]s?|existencias?)\b/.test(q)) return 'inventario';
  if (
    /\bproductos?\b/.test(q) &&
    !/\b(caja|ingres\w*|gast\w*|vend\w*|factur\w*|recaud\w*|dinero|plata|servicio)\b/.test(q)
  ) {
    return 'inventario';
  }
  if (/\b(clientes?|clientela|fidelizacion|fidelizados?|recurrentes?|inactivos?)\b/.test(q)) return 'clientes';
  if (
    /\b(plan|planes|suscripcion|suscripciones|limites|proximo cobro|proximo pago|uso del plan|membresia)\b/.test(q) ||
    /\b(valor|precio)\s+del\s+plan\b/.test(q)
  ) {
    return 'plan';
  }
  if (/\b(liquidacion|liquidaciones|liquidar|comision|comisiones|adelanto|adelantos|nomina|pagarle|debo pagar|pago a|a quien le pago)\b/.test(q)) {
    return 'liquidaciones';
  }
  if (/\b(citas?|agenda|turnos?|reservas?|atenciones?|huecos?)\b/.test(q)) return 'agenda';
  if (/\b(caja|ingresos?|ingreso|entro|entraron|dinero|plata|ventas?|vend\w*|factur\w*|recaud\w*|gast\w*|egresos?|neto)\b/.test(q)) {
    return 'caja';
  }
  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|gracias)\b/.test(q)) return 'saludo';
  return 'desconocido';
}

function detectarPeriodo(q) {
  // El orden importa: "pasado mañana" contiene "mañana" y "semana pasada"
  // contiene "semana".
  if (/\bpasado manana\b/.test(q)) return 'pasado_manana';
  if (/\b(semana pasada|semana anterior)\b/.test(q)) return 'semana_pasada';
  if (/\b(mes pasado|mes anterior)\b/.test(q)) return 'mes_pasado';
  if (/\bayer\b/.test(q)) return 'ayer';
  if (/\bmanana\b/.test(q)) return 'manana';
  if (/\b(semana|semanal)\b/.test(q)) return 'semana';
  if (/\b(mes|mensual)\b/.test(q)) return 'mes';
  return 'hoy';
}

// ── F3: detección y armado de acciones de escritura ─────────────────────────

/** Monto en pesos a partir de «$50.000», «50 mil», «1.5 millones», «50000». */
function extraerMonto(texto) {
  const t = String(texto || '');
  let m = /\$\s*([0-9][0-9.,]*)/.exec(t);
  if (m) {
    const n = Number(m[1].replace(/[.,]/g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  m = /([0-9]+(?:[.,][0-9]+)?)\s*(mil|millon(?:es)?|k)\b/i.exec(t);
  if (m) {
    const base = Number(m[1].replace(',', '.'));
    const esMil = /^(mil|k)$/i.test(m[2]);
    const n = base * (esMil ? 1000 : 1000000);
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  // "20.000" / "1.250.000" (separador de miles con punto, formato Colombia)
  m = /\b(\d{1,3}(?:\.\d{3})+)\b/.exec(t);
  if (m) {
    const n = Number(m[1].replace(/\./g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  m = /\b([0-9]{3,}(?:\.([0-9]{3}))*)\b/.exec(t);
  if (m) {
    const n = Number(m[1].replace(/\./g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return null;
}

function detectarMetodo(q) {
  if (/\bnequi\b/.test(q)) return 'NEQUI';
  if (/\bdaviplata\b/.test(q)) return 'DAVIPLATA';
  if (/\btarjeta\b/.test(q)) return 'TARJETA';
  if (/\btransferencia\b/.test(q)) return 'TRANSFERENCIA';
  return 'EFECTIVO';
}

function detectarConcepto(q) {
  if (/\bproductos?\b/.test(q)) return 'PRODUCTO';
  if (/\bservicios?\b/.test(q)) return 'SERVICIO';
  if (/\bpropina\b/.test(q)) return 'PROPINA';
  if (/\balquiler\b/.test(q)) return 'ALQUILER';
  if (/\bcomision(es)?\b/.test(q)) return 'COMISION';
  if (/\binsumos?\b/.test(q)) return 'INSUMO';
  if (/\bnomina\b/.test(q)) return 'NOMINA';
  return 'OTRO';
}

/** ¿La frase pide una acción de escritura? → 'agendar_cita' | 'adelanto' | 'walk_in' | 'caja' | null */
function detectarAccion(q, original) {
  const verbos = /\b(registra|registrar|anota|anotar|agrega|agregar|crea|crear|dale|da|pon|poner|carga|cargar|apunta|apuntar|mete|meter|haz|hacer|guarda|guardar)\b/;
  const consulta = /^(cuanto|cuantos|cuantas|que|como|quien|cual|muestra|muestrame|dime|lista|listar|hay|tengo|tenemos|debo)\b/.test(q);
  const monto = extraerMonto(original);
  if (/\b(adelanto|vale|vales)\b/.test(q) && monto && !consulta) return 'adelanto';
  if (/\b(sin cita|walk ?in|walkin|mostrador)\b/.test(q) && !consulta) return 'walk_in';
  const agendaVerbo = /\b(agend\w*|program\w*|reserv\w*|sacame|saca|saque|sacalo|ponme|pon|poner|crea|crear|creame|creeme)\b/;
  const pideCita = /\b(citas?|turnos?)\b/.test(q) && !/\bsin cita\b/.test(q) && !consulta;
  // "cita para 28 de diciembre 5 00 pm …" no trae verbo: es una cita pedida
  // con fecha/hora explícita. "citas de mañana" (sin hora ni día numérico)
  // sigue siendo consulta de agenda.
  const horaCita = extraerHoraCita(original);
  const citaParaFecha =
    /\b(citas?|turnos?)\b[\s\S]*?\bpara\s+(?:\d{1,2}\b|el\s+\d{1,2}\b|\d{4}-\d{2}-\d{2}\b)/.test(q);
  if (pideCita && (agendaVerbo.test(q) || horaCita || citaParaFecha)) return 'agendar_cita';
  // Frases sin verbo: "gasto de 20.000 en efectivo por insumos" o
  // "ingreso de 50.000 por producto" también son un movimiento de caja.
  const esGasto = /\b(gasto|egreso|salida)\b/.test(q);
  const esIngreso = /\b(ingreso|entrada|venta|cobro)\b/.test(q);
  if ((esGasto || esIngreso) && monto && !consulta) return 'caja';
  if (/\b(caja|ingreso|gasto|egreso)\b/.test(q) && verbos.test(q) && monto) return 'caja';
  return null;
}

/** Busca un elemento por nombre (completo o uno de sus nombres propios). */
function buscarPorNombre(items, campo, q) {
  const texto = ` ${q} `;
  let mejor = null;
  let mejorLargo = 0;
  for (const item of items || []) {
    const nombre = normalizar(item && item[campo]);
    if (!nombre) continue;
    if (texto.includes(` ${nombre} `)) return item;
    for (const token of nombre.split(' ')) {
      if (token.length < 3) continue;
      if (texto.includes(` ${token} `) && token.length > mejorLargo) {
        mejor = item;
        mejorLargo = token.length;
      }
    }
  }
  return mejor;
}

function descripcionTrasPor(pregunta) {
  const m = /por\s+(.+)$/i.exec(String(pregunta || '').trim());
  return m && m[1] ? m[1].trim().slice(0, 200) : null;
}

function armarCajaAccion(q, pregunta, plan) {
  const monto = extraerMonto(pregunta);
  const esGasto = /\b(gasto|egreso|salida)\b/.test(q);
  const esIngreso = /\b(ingreso|entrada|venta|cobro)\b/.test(q);
  if (!esGasto && !esIngreso) {
    return { falta: '¿Es un ingreso o un gasto? Dime por ejemplo: "registra un gasto de 20.000 en efectivo por insumos".' };
  }
  if (!monto || monto <= 0) {
    return { falta: '¿De cuánto es el movimiento? Escribe el monto en números, por ejemplo 50.000.' };
  }
  if (monto > 999999999) return { falta: 'Ese monto es demasiado grande para un movimiento de caja.' };
  const tipo = esGasto ? 'GASTO' : 'INGRESO';
  const planNorm = String(plan || 'FREEMIUM').toUpperCase();
  if (!hasEntitlement(planNorm, 'POS_INTEGRATION') && !hasEntitlement(planNorm, 'POS_RECEIPTS_ONLY')) {
    return { falta: 'El plan actual no incluye caja.' };
  }
  if (tipo === 'GASTO' && !hasEntitlement(planNorm, 'POS_INTEGRATION')) {
    return { falta: 'Tu plan no permite registrar gastos en caja.' };
  }
  const metodo = detectarMetodo(q);
  const concepto = detectarConcepto(q);
  const descripcion = descripcionTrasPor(pregunta) || `Movimiento registrado con Aura (${concepto.toLowerCase()})`;
  // La fecha del movimiento es la del momento de la propuesta: si se confirma
  // al día siguiente, queda en el día en que se pidió.
  const parametros = {
    tipo,
    concepto,
    monto,
    metodo_pago: metodo,
    descripcion,
    fecha_movimiento: new Date().toISOString(),
  };
  return {
    texto: `Voy a registrar un ${tipo === 'INGRESO' ? 'ingreso' : 'gasto'} en la caja por ${cop(monto)} (${concepto.toLowerCase()}, ${metodo.toLowerCase()}). Revisa y confirma.`,
    propuesta: {
      accion: 'caja_movimiento',
      titulo: tipo === 'INGRESO' ? 'Registrar ingreso en Caja' : 'Registrar gasto en Caja',
      resumen: [
        `Tipo: ${tipo}`,
        `Concepto: ${concepto}`,
        `Monto: ${cop(monto)}`,
        `Método: ${metodo}`,
        `Descripción: ${descripcion}`,
      ],
      parametros,
    },
  };
}

async function trabajadoresDelSalon(client, ctx) {
  const r = await client.query(
    `SELECT m.user_id, COALESCE(NULLIF(u.nombre, ''), u.email) AS nombre
       FROM memberships m
       LEFT JOIN usuarios u ON u.id = m.user_id
      WHERE m.business_profile_id = $1 AND m.status = 'ACTIVE'
      ORDER BY m.user_id`,
    [ctx.business_profile_id]
  );
  return r.rows || [];
}

/**
 * Resuelve un trabajador por nombre/dicción y detecta empate: con dos "Sonia"
 * se pregunta cuál en vez de agendar/registrar con la primera.
 */
function resolverTrabajador(workers, q) {
  const candidatos = coincidenciasPorNombre(workers, 'nombre', q);
  if (!candidatos.length) return { worker: null, falta: null };
  const top = candidatos[0].score;
  const empate = candidatos.filter((c) => c.score === top);
  if (top < 1000 && empate.length > 1) {
    return {
      worker: null,
      falta: `Hay varios profesionales que coinciden: ${empate.map((c) => c.item.nombre).join(', ')}. ¿Cuál?`,
    };
  }
  return { worker: candidatos[0].item, falta: null };
}

/**
 * ¿Puede este rol+plan PROPONER esta acción? Se valida al proponer para no
 * ofrecer tarjetas de confirmación que luego fallan ("Tu rol no puede…").
 * Devuelve el motivo del rechazo o null si puede.
 */
function puedeProponerAccion({ subRol, plan, accion, tipo }) {
  const r = String(subRol || '').toUpperCase();
  const p = String(plan || 'FREEMIUM').toUpperCase();
  const esAdmin = ['DUEÑO', 'ADMINISTRADOR'].includes(r);
  const puedeCaja = ['DUEÑO', 'ADMINISTRADOR', 'RECEPCIONISTA', 'MANAGER'].includes(r);
  if (accion === 'caja') {
    if (!puedeCaja) return 'Tu rol no puede registrar movimientos de caja.';
    if (!hasEntitlement(p, 'POS_INTEGRATION') && !hasEntitlement(p, 'POS_RECEIPTS_ONLY')) {
      return 'El plan actual no incluye caja.';
    }
    if (tipo === 'GASTO' && !hasEntitlement(p, 'POS_INTEGRATION')) {
      return 'Tu plan no permite registrar gastos en caja.';
    }
    return null;
  }
  if (accion === 'walk_in' && !puedeCaja) return 'Tu rol no puede registrar servicios sin cita.';
  if (accion === 'agendar_cita' && !puedeCaja) return 'Tu rol no puede agendar citas.';
  if (accion === 'adelanto' && !esAdmin) return 'Solo el dueño o un administrador registra adelantos.';
  return null;
}

async function armarAdelanto(client, ctx, q, pregunta) {
  const monto = extraerMonto(pregunta);
  if (!monto || monto <= 0) {
    return { falta: '¿De cuánto es el adelanto? Escribe el monto en números, por ejemplo 100.000.' };
  }
  const workers = await trabajadoresDelSalon(client, ctx);
  const { worker, falta: faltaWorker } = resolverTrabajador(workers, q);
  if (faltaWorker) return { falta: faltaWorker };
  if (!worker) {
    return { falta: '¿A qué trabajador le registro el adelanto? Dime su nombre como está en Mi Equipo.' };
  }
  const metodo = detectarMetodo(q);
  const descripcion = descripcionTrasPor(pregunta);
  const parametros = {
    worker_id: Number(worker.user_id),
    worker_nombre: worker.nombre,
    monto,
    metodo_pago: metodo,
    descripcion,
  };
  return {
    texto: `Voy a registrar un adelanto de ${cop(monto)} para ${worker.nombre} (${metodo.toLowerCase()}). Revisa y confirma.`,
    propuesta: {
      accion: 'adelanto',
      titulo: 'Registrar adelanto (vale)',
      resumen: [
        `Trabajador: ${worker.nombre}`,
        `Monto: ${cop(monto)}`,
        `Método: ${metodo}`,
        ...(descripcion ? [`Descripción: ${descripcion}`] : []),
      ],
      parametros,
    },
  };
}

async function armarWalkIn(client, ctx, salonId, q, pregunta) {
  const workers = await trabajadoresDelSalon(client, ctx);
  const { worker, falta: faltaWorker } = resolverTrabajador(workers, q);
  const svcRes = await client.query(
    `SELECT id, name, price
       FROM services
      WHERE is_active = true
        AND (salon_id = $1 OR (salon_id IS NULL AND business_profile_id = $2))`,
    [salonId, ctx.business_profile_id]
  );
  const servicio = buscarPorNombre(svcRes.rows || [], 'name', q);
  if (faltaWorker) return { falta: faltaWorker };
  if (!worker && !servicio) {
    return { falta: 'Dime el profesional y el servicio, por ejemplo: "servicio sin cita: corte con Sonia en efectivo".' };
  }
  if (!worker) return { falta: '¿Qué profesional atiende el servicio sin cita?' };
  if (!servicio) return { falta: '¿Qué servicio es? Dime su nombre como está en el catálogo.' };
  const metodo = detectarMetodo(q);
  const precio = Number(servicio.price) || 0;
  const parametros = {
    provider_id: Number(worker.user_id),
    professional_nombre: worker.nombre,
    service_ids: [String(servicio.id)],
    service_nombre: servicio.name,
    precio,
    metodo_pago: metodo,
  };
  return {
    texto: `Voy a registrar la cita sin cita de ${servicio.name} con ${worker.nombre} por ${cop(precio)} y cobrarla en caja (${metodo.toLowerCase()}). Revisa y confirma.`,
    propuesta: {
      accion: 'walk_in',
      titulo: 'Registrar servicio sin cita',
      resumen: [
        `Servicio: ${servicio.name}`,
        `Profesional: ${worker.nombre}`,
        `Precio: ${cop(precio)}`,
        `Método: ${metodo}`,
        'Cobrar ahora en Caja: Sí',
      ],
      parametros,
    },
  };
}

// ── Agendar cita desde Aura (F3, acción 'agendar_cita') ──────────────────────

const MESES_ES = {
  enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
  julio: 6, agosto: 7, septiembre: 8, setiembre: 8, octubre: 9, noviembre: 10, diciembre: 11,
};

function sumarDiasCita(y, m, d, n) {
  const dt = new Date(Date.UTC(y, m, d + n));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth(), d: dt.getUTCDate() };
}

function ymdCita(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function normalizarConSignos(texto) {
  // Igual que normalizar() pero conserva / : . - para fechas y horas
  // ("26/12/2026 10:30 am" no se convierte en "26 12 2026 10 30 am").
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s/:.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Fecha de la frase: hoy, mañana, pasado mañana, "26 de diciembre", 26/12, 2026-12-26. */
function extraerFechaCita(texto) {
  const t = normalizarConSignos(texto);
  const hoy = partesColombia();
  const sinHora = t.replace(/\bde la (manana|tarde|noche)\b/g, ' ');
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // "26.12.2026" / "26.12.26" (fecha con puntos, formato Colombia)
  m = /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/.exec(t);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      let y = Number(m[3]);
      if (y < 100) y += 2000;
      const valida = new Date(Date.UTC(y, mo - 1, d));
      if (valida.getUTCDate() !== d) return null;
      return ymdCita(y, mo - 1, d);
    }
  }
  m = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/.exec(t);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      let y = m[3] ? Number(m[3]) : hoy.y;
      if (y < 100) y += 2000;
      const valida = new Date(Date.UTC(y, mo - 1, d));
      if (valida.getUTCDate() !== d) return null;
      if (!m[3] && (mo - 1 < hoy.m || (mo - 1 === hoy.m && d < hoy.d))) y += 1;
      return ymdCita(y, mo - 1, d);
    }
  }
  m = /\b(\d{1,2})\s+de\s+([a-z]+)\b/.exec(t);
  if (m) {
    const dia = Number(m[1]);
    const mes = MESES_ES[m[2]];
    if (mes !== undefined && dia >= 1 && dia <= 31) {
      const valida = new Date(Date.UTC(hoy.y, mes, dia));
      if (valida.getUTCDate() !== dia) return null;
      let y = hoy.y;
      if (mes < hoy.m || (mes === hoy.m && dia < hoy.d)) y += 1;
      return ymdCita(y, mes, dia);
    }
  }
  if (/\bpasado manana\b/.test(sinHora)) {
    const x = sumarDiasCita(hoy.y, hoy.m, hoy.d, 2);
    return ymdCita(x.y, x.m, x.d);
  }
  if (/\bmanana\b/.test(sinHora)) {
    const x = sumarDiasCita(hoy.y, hoy.m, hoy.d, 1);
    return ymdCita(x.y, x.m, x.d);
  }
  if (/\bhoy\b/.test(sinHora)) return ymdCita(hoy.y, hoy.m, hoy.d);
  return null;
}

/** Hora de la frase: "10:00", "a las 10", "10 am", "3 de la tarde", "2:30 pm", "5 00 pm". */
function extraerHoraCita(texto) {
  const t = normalizarConSignos(texto);
  const armar = (h, mm, sufijo) => {
    let hh = Number(h);
    const mi = Number(mm || 0);
    if (!Number.isFinite(hh) || hh < 0 || hh > 23 || !Number.isFinite(mi) || mi < 0 || mi > 59) return null;
    const suf = String(sufijo || '').toLowerCase();
    if (suf === 'pm' || suf === 'tarde' || suf === 'noche') {
      if (hh < 12) hh += 12;
    } else if (suf === 'am' || suf === 'manana') {
      if (hh === 12) hh = 0;
    }
    if (hh > 23) return null;
    return `${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
  };
  // Las fechas con puntos ("26.12.2026") no son horas: se retiran antes de
  // buscar, pero se conserva "5.00 pm" (una hora con punto).
  const limpio = t.replace(/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g, ' ');
  const probar = (re, mmIdx, sufIdx) => {
    for (const m of limpio.matchAll(re)) {
      const r = armar(m[1], mmIdx ? m[mmIdx] : 0, sufIdx ? m[sufIdx] : null);
      if (r) return r;
    }
    return null;
  };
  return (
    probar(/\b(\d{1,2})[:.](\d{2})\s*(am|pm)?\b/g, 2, 3) ||
    // "5 00 pm" / "5 30 pm" (hora y minutos separados por espacio).
    probar(/\b(\d{1,2})\s+(\d{2})\s*(am|pm)\b/g, 2, 3) ||
    probar(/\b(\d{1,2})\s*(am|pm)\b/g, 0, 2) ||
    probar(/\b(\d{1,2})\s*(?:de la|del)\s*(manana|tarde|noche)\b/g, 0, 2) ||
    probar(/\ba las\s+(\d{1,2})\b/g, 0, 0)
  );
}

/** Coincidencias ordenadas por puntaje (nombre completo > token más largo). */
function coincidenciasPorNombre(items, campo, q) {
  const texto = ` ${normalizar(q)} `;
  const res = [];
  for (const item of items || []) {
    const nombre = normalizar(item && item[campo]);
    if (!nombre) continue;
    if (texto.includes(` ${nombre} `)) {
      res.push({ item, score: 1000 });
      continue;
    }
    let mejor = 0;
    for (const token of nombre.split(' ')) {
      if (token.length < 3) continue;
      if (texto.includes(` ${token} `) && token.length > mejor) mejor = token.length;
    }
    if (mejor > 0) res.push({ item, score: mejor });
  }
  res.sort((a, b) => b.score - a.score);
  return res;
}

async function armarCita(client, ctx, salonId, q, pregunta) {
  const workers = await trabajadoresDelSalon(client, ctx);
  const { worker, falta: faltaWorker } = resolverTrabajador(workers, q);
  const svcRes = await client.query(
    `SELECT id, name, price, duration_minutes
       FROM services
      WHERE is_active = true
        AND (salon_id = $1 OR (salon_id IS NULL AND business_profile_id = $2))`,
    [salonId, ctx.business_profile_id]
  );
  const servicios = svcRes.rows || [];
  const servicio = buscarPorNombre(servicios, 'name', q);
  const fecha = extraerFechaCita(pregunta);
  const hora = extraerHoraCita(pregunta);
  if (faltaWorker) return { falta: faltaWorker };
  if (!worker && !servicio) {
    return { falta: 'Dime el profesional y el servicio, por ejemplo: "agenda una cita de manicure tradicional con Sonia el 26 de diciembre a las 10:00".' };
  }
  if (!worker) return { falta: '¿Con qué profesional es la cita? Dime su nombre como está en Mi Equipo.' };
  if (!servicio) return { falta: '¿Qué servicio es? Dime su nombre como está en el catálogo.' };

  // Si el texto coincide con varios servicios con el mismo puntaje (p. ej.
  // "manicure" → semipermanente y tradicional), se pide elegir en vez de
  // agendar uno al azar.
  const candServ = coincidenciasPorNombre(servicios, 'name', q);
  const topServ = candServ.length ? candServ[0].score : 0;
  const empateServ = candServ.filter((c) => c.score === topServ);
  if (topServ < 1000 && empateServ.length > 1) {
    const nombres = empateServ.map((c) => c.item.name).join(', ');
    return { falta: `Hay varios servicios que coinciden: ${nombres}. ¿Cuál quieres agendar?` };
  }

  if (!fecha) return { falta: '¿Para qué fecha es la cita? Por ejemplo: 26 de diciembre.' };
  if (!hora) return { falta: '¿A qué hora es la cita? Por ejemplo: a las 10:00.' };
  const dt = new Date(`${fecha}T${hora}:00.000-05:00`);
  if (Number.isNaN(dt.getTime())) return { falta: 'La fecha u hora no son válidas.' };
  if (dt.getTime() <= Date.now()) return { falta: 'La cita debe ser en una fecha y hora futuras (hora Colombia).' };
  const precio = Number(servicio.price) || 0;
  let cliente = null;
  const cm = /\ba nombre de\s+([^,.;]+)/i.exec(String(pregunta || ''));
  if (cm && cm[1]) cliente = cm[1].trim().slice(0, 80);
  const parametros = {
    provider_id: Number(worker.user_id),
    professional_nombre: worker.nombre,
    service_ids: [servicio.id],
    service_nombre: servicio.name,
    precio,
    duracion_minutos: Number(servicio.duration_minutes) || null,
    scheduled_at: dt.toISOString(),
    fecha,
    hora,
    client_name: cliente,
    client_phone: null,
    notes: null,
  };
  return {
    texto: `Voy a agendar la cita de ${servicio.name} con ${worker.nombre} para el ${fecha} a las ${hora}${cliente ? ` a nombre de ${cliente}` : ''}. Revisa y confirma.`,
    propuesta: {
      accion: 'agendar_cita',
      titulo: 'Agendar cita',
      resumen: [
        `Fecha: ${fecha} ${hora} (hora Colombia)`,
        `Servicio: ${servicio.name}`,
        `Profesional: ${worker.nombre}`,
        `Precio: ${cop(precio)}`,
        ...(cliente ? [`Cliente: ${cliente}`] : []),
      ],
      parametros,
    },
  };
}

async function armarPropuesta(accion, client, ctx, salonId, q, pregunta) {
  if (accion === 'caja') return armarCajaAccion(q, pregunta, ctx.plan_saas);
  if (accion === 'adelanto') return armarAdelanto(client, ctx, q, pregunta);
  if (accion === 'walk_in') return armarWalkIn(client, ctx, salonId, q, pregunta);
  if (accion === 'agendar_cita') return armarCita(client, ctx, salonId, q, pregunta);
  return { falta: 'No entendí la acción.' };
}

function partesColombia(now = new Date()) {
  const co = new Date(now.getTime() - 5 * 3600 * 1000);
  return { y: co.getUTCFullYear(), m: co.getUTCMonth(), d: co.getUTCDate(), dow: co.getUTCDay() };
}

function ymd(y, m, d) {
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}

/** Rango (YYYY-MM-DD, hora Colombia) según la palabra del periodo. */
function rangoDe(periodo, now = new Date()) {
  const { y, m, d, dow } = partesColombia(now);
  if (periodo === 'pasado_manana') {
    const ds = ymd(y, m, d + 2);
    return { etiqueta: 'Pasado mañana', paraFrase: 'pasado mañana', deFrase: 'de pasado mañana', desde: ds, hasta: ds };
  }
  if (periodo === 'semana_pasada') {
    const offset = (dow + 6) % 7;
    return {
      etiqueta: 'La semana pasada',
      paraFrase: 'la semana pasada',
      deFrase: 'de la semana pasada',
      desde: ymd(y, m, d - offset - 7),
      hasta: ymd(y, m, d - offset - 1),
    };
  }
  if (periodo === 'mes_pasado') {
    return {
      etiqueta: 'El mes pasado',
      paraFrase: 'el mes pasado',
      deFrase: 'del mes pasado',
      desde: ymd(y, m - 1, 1),
      hasta: ymd(y, m, 0),
    };
  }
  if (periodo === 'ayer') {
    const ds = ymd(y, m, d - 1);
    return { etiqueta: 'Ayer', paraFrase: 'ayer', deFrase: 'de ayer', desde: ds, hasta: ds };
  }
  if (periodo === 'manana') {
    const ds = ymd(y, m, d + 1);
    return { etiqueta: 'Mañana', paraFrase: 'mañana', deFrase: 'de mañana', desde: ds, hasta: ds };
  }
  if (periodo === 'semana') {
    const offset = (dow + 6) % 7;
    return {
      etiqueta: 'Esta semana',
      paraFrase: 'esta semana',
      deFrase: 'de esta semana',
      desde: ymd(y, m, d - offset),
      hasta: ymd(y, m, d - offset + 6),
    };
  }
  if (periodo === 'mes') {
    return { etiqueta: 'Este mes', paraFrase: 'este mes', deFrase: 'de este mes', desde: ymd(y, m, 1), hasta: ymd(y, m + 1, 0) };
  }
  const hoy = ymd(y, m, d);
  return { etiqueta: 'Hoy', paraFrase: 'hoy', deFrase: 'de hoy', desde: hoy, hasta: hoy };
}

/** Rango de una fecha explícita (YYYY-MM-DD): un solo día. */
function rangoFecha(fechaYmd) {
  const [y, m, d] = String(fechaYmd).split('-').map(Number);
  const ddmm = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
  return {
    etiqueta: `El ${ddmm}`,
    paraFrase: `el ${ddmm}`,
    deFrase: `del ${ddmm}`,
    desde: fechaYmd,
    hasta: fechaYmd,
  };
}

function limites(rango) {
  return {
    inicio: `${rango.desde}T00:00:00.000-05:00`,
    fin: `${rango.hasta}T23:59:59.999-05:00`,
  };
}

function cop(n) {
  const num = Math.round(Number(n) || 0);
  const s = Math.abs(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${num < 0 ? '-' : ''}$${s}`;
}

function horaColombia(valor) {
  const dt = new Date(valor);
  if (Number.isNaN(dt.getTime())) return '--:--';
  const co = new Date(dt.getTime() - 5 * 3600 * 1000);
  return `${String(co.getUTCHours()).padStart(2, '0')}:${String(co.getUTCMinutes()).padStart(2, '0')}`;
}

function fechaCorta(valor) {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '—';
  const co = new Date(d.getTime() - 5 * 3600 * 1000);
  return `${String(co.getUTCDate()).padStart(2, '0')}/${String(co.getUTCMonth() + 1).padStart(2, '0')}/${co.getUTCFullYear()}`;
}

// ── F4: intenciones de inventario, clientes y plan ──────────────────────────

const LIMITES_PLAN_LABELS = [
  ['RESOURCES', 'Recursos alquilables'],
  ['AURA_QUERIES', 'Consultas a Aura al mes'],
  ['WHATSAPP_MESSAGES', 'Mensajes de WhatsApp al mes'],
  ['INVOICING_DOCUMENTS', 'Documentos de facturación al mes'],
  ['DIRECT_BOOKINGS', 'Reservas directas al mes'],
  ['API_CALLS', 'Llamadas a la API al mes'],
];

async function responderInventario(client, salonId) {
  const r = await client.query(
    `SELECT nombre, categoria, unidad, stock_actual, stock_minimo,
            (stock_actual <= stock_minimo) AS stock_bajo
       FROM inventario_salon
      WHERE salon_id = $1 AND activo = true
      ORDER BY (stock_actual <= stock_minimo) DESC, nombre ASC`,
    [salonId]
  );
  const items = (r.rows || []).map((row) => ({
    nombre: row.nombre || 'Producto',
    categoria: row.categoria || '',
    unidad: row.unidad || 'UNIDAD',
    stock_actual: Number(row.stock_actual) || 0,
    stock_minimo: Number(row.stock_minimo) || 0,
    stock_bajo: !!row.stock_bajo,
  }));
  const total = items.length;
  const bajos = items.filter((i) => i.stock_bajo);
  const agotados = items.filter((i) => i.stock_actual <= 0);
  let texto;
  if (total === 0) {
    texto = 'No hay productos ni insumos registrados en el inventario del salón.';
  } else if (bajos.length === 0) {
    texto = `El inventario está al día: ${total} producto${total === 1 ? '' : 's'} activo${total === 1 ? '' : 's'} y ninguno con stock bajo.`;
  } else {
    texto =
      `Hay ${bajos.length} de ${total} producto${total === 1 ? '' : 's'} con stock bajo o agotado` +
      (agotados.length ? ` (${agotados.length} agotado${agotados.length === 1 ? '' : 's'})` : '') +
      '.';
  }
  return {
    texto,
    detalle: bajos
      .slice(0, 12)
      .map((i) => `${i.nombre}: ${i.stock_actual} ${String(i.unidad).toLowerCase()} (mínimo ${i.stock_minimo})`),
    fuente: 'Inventario del salón',
    datos: { total, bajos: bajos.length, agotados: agotados.length, items: bajos.slice(0, 20) },
    acciones: [{ id: 'abrir_inventario', label: 'Ver Inventario' }],
    periodo: null,
  };
}

async function responderClientes(client, salonId) {
  const r = await client.query(
    `SELECT uc.nombre, COUNT(*)::int AS citas, MAX(b.scheduled_at) AS ultima
       FROM bookings b
       JOIN usuarios uc ON uc.id = b.client_id
      WHERE b.salon_id = $1
        AND b.scheduled_at >= NOW() - INTERVAL '180 days'
        AND b.estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO')
        AND COALESCE(uc.email, '') NOT LIKE 'mostrador+salon%@glowapp.local'
      GROUP BY uc.id, uc.nombre
      ORDER BY citas DESC, ultima DESC`,
    [salonId]
  );
  const ahora = Date.now();
  // Activo = vino en los últimos 60 días; inactivo = no vuelve hace más de 60 días.
  const corteActivo = ahora - 60 * 86400000;
  const clientes = (r.rows || []).map((row) => {
    const ultima = row.ultima ? new Date(row.ultima) : null;
    return {
      nombre: row.nombre || 'Cliente',
      citas: Number(row.citas) || 0,
      ultima,
      ultimaMs: ultima ? ultima.getTime() : 0,
    };
  });
  const total = clientes.length;
  const recurrentes = clientes.filter((c) => c.citas >= 2);
  const activos = clientes.filter((c) => c.ultimaMs >= corteActivo);
  const inactivos = clientes.filter((c) => c.ultimaMs > 0 && c.ultimaMs < corteActivo);
  const texto = total === 0
    ? 'No hay clientes con citas en los últimos 6 meses.'
    : `En los últimos 6 meses atendiste ${total} cliente${total === 1 ? '' : 's'}: ${recurrentes.length} recurrente${recurrentes.length === 1 ? '' : 's'} (2 o más citas), ${activos.length} activo${activos.length === 1 ? '' : 's'} en los últimos 60 días y ${inactivos.length} sin volver hace más de 60 días.`;
  return {
    texto,
    detalle: recurrentes
      .slice(0, 5)
      .map((c) => `${c.nombre}: ${c.citas} citas · última ${fechaCorta(c.ultima)}`),
    fuente: 'Agenda del salón',
    datos: {
      total,
      recurrentes: recurrentes.length,
      activos: activos.length,
      inactivos: inactivos.length,
      top: recurrentes.slice(0, 10).map((c) => ({ nombre: c.nombre, citas: c.citas })),
    },
    acciones: [{ id: 'abrir_agenda', label: 'Abrir Agenda' }],
    periodo: null,
  };
}

async function responderPlan(client, ctx) {
  const plan = String(ctx.plan_saas || 'FREEMIUM').toUpperCase();
  const def = PLAN_CATALOG[plan] || null;
  const nombre = (def && def.name) || plan;
  const limites = usageMeteringService.getPlanLimits(plan) || {};
  const miembrosRes = await client.query(
    `SELECT COUNT(*)::int AS n FROM memberships
      WHERE business_profile_id = $1 AND status = 'ACTIVE'`,
    [ctx.business_profile_id]
  );
  const miembros = Number((miembrosRes.rows[0] || {}).n) || 0;
  const sedesRes = await client.query(
    `SELECT COUNT(*)::int AS n FROM salones WHERE business_profile_id = $1`,
    [ctx.business_profile_id]
  );
  const sedes = Number((sedesRes.rows[0] || {}).n) || 0;
  const fmt = (v) => (v === null || v === undefined ? 'sin límite' : String(v));
  const detalle = [
    `Plan: ${nombre} (${plan})`,
    `Miembros activos: ${miembros} de ${fmt(limites.TEAM_SEATS)}`,
    `Sedes: ${sedes} de ${fmt(limites.SITES)}`,
  ];
  for (const [clave, label] of LIMITES_PLAN_LABELS) {
    if (!(clave in limites)) continue;
    detalle.push(`${label}: ${fmt(limites[clave])}`);
  }
  const precio = def && (def.priceCop || def.proposedPriceCop);
  if (precio) detalle.push(`Precio: ${cop(precio)}/mes${def.priceCop ? '' : ' (propuesto)'}`);
  const caps = def && Array.isArray(def.capabilities) ? def.capabilities.length : 0;
  const texto =
    `Tu plan es ${nombre}${caps ? `, con ${caps} funciones incluidas` : ''}. ` +
    `Tienes ${miembros} miembro${miembros === 1 ? '' : 's'} activo${miembros === 1 ? '' : 's'} de ${fmt(limites.TEAM_SEATS)} ` +
    `y ${sedes} sede${sedes === 1 ? '' : 's'} de ${fmt(limites.SITES)}.`;
  return {
    texto,
    detalle,
    fuente: 'Plan del salón',
    datos: { plan, nombre, limites, uso: { miembros, sedes } },
    acciones: [{ id: 'abrir_facturacion', label: 'Facturación del plan' }],
    periodo: null,
  };
}

function crearAuraSalonController(deps = {}) {
  const dbPool = deps.pool || pool;
  const sysPool = deps.systemPool || systemPool;
  const conSistema =
    deps.runAsSystem || ((fn) => runAsSystem({ pool: dbPool, systemPool: sysPool }, fn));
  const liquidacionesHandler = deps.getLiquidaciones || salonWorkersController.getLiquidaciones;
  const walkInHandler = deps.createWalkInBooking || salonBookingController.createWalkInBooking;
  const adelantoHandler = deps.createAdvance || salonWorkersController.createAdvance;
  const citaHandler = deps.createSalonBooking || salonBookingController.createSalonBooking;
  // RAG inyectable para pruebas; en producción es ragService de src/services.
  const obtenerRag = () => deps.ragService || getRagService();
  // F4: timeout del RAG (ms). Si Voyage/Gemini no responde a tiempo la
  // pregunta se contesta como «desconocido» con sugerencias.
  const timeoutRagMs =
    Number(deps.timeoutRagMs) > 0
      ? Number(deps.timeoutRagMs)
      : Number(process.env.AURA_RAG_TIMEOUT_MS) > 0
        ? Number(process.env.AURA_RAG_TIMEOUT_MS)
        : 6000;

  /**
   * F4: consulta al RAG FUERA de la transacción de BD y con timeout.
   * Devuelve { chunks, texto, fuente } o null (vacío, error o timeout).
   */
  async function consultarRag(pregunta, tenantId) {
    const rag = obtenerRag();
    if (!rag || typeof rag.searchBeautyKnowledge !== 'function') return null;
    const TIMEOUT = Symbol('rag-timeout');
    let timer = null;
    try {
      const busqueda = Promise.resolve().then(() =>
        rag.searchBeautyKnowledge(pregunta, { tenantId, topK: 2, threshold: 0.35 })
      );
      busqueda.catch(() => {});
      const corte = new Promise((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), timeoutRagMs);
        if (timer.unref) timer.unref();
      });
      const res = await Promise.race([busqueda, corte]);
      if (res === TIMEOUT) {
        console.warn(JSON.stringify({ evento: 'aura_rag', motivo: 'timeout', ms: timeoutRagMs }));
        return null;
      }
      if (!Array.isArray(res) || !res.length) return null;
      const bruto = String(rag.formatKnowledgeContext ? rag.formatKnowledgeContext(res) : '');
      if (!bruto.trim()) return null;
      return {
        chunks: res,
        texto: bruto.length > 1200 ? `${bruto.slice(0, 1200).trim()}…` : bruto,
        fuente: 'Conocimiento de belleza (RAG)',
      };
    } catch (e) {
      console.warn(
        JSON.stringify({ evento: 'aura_rag', motivo: 'error', detalle: String(e.message || e).slice(0, 140) })
      );
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  // Cuota/plan «Aura para el negocio» (AURA_BUSINESS + AURA_QUERIES). Se inyecta
  // en tests; en producción es el mismo medidor atómico del Co-Pilot.
  const consumirAura = deps.consumirAura === undefined
    ? usageMeteringService.consumeAuraBusinessQuery
    : deps.consumirAura;

  /** Llama a un handler Express existente (req/res) y captura su respuesta JSON. */
  function invocarHandler(handler, req) {
    return new Promise((resolve) => {
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(body) {
          resolve({ status: this.statusCode, body });
          return this;
        },
      };
      Promise.resolve(handler(req, res)).catch((err) =>
        resolve({ status: 500, body: { success: false, error: err.message } })
      );
    });
  }

  async function responderCaja(client, salonId, rango) {
    const { inicio, fin } = limites(rango);
    const r = await client.query(
      `SELECT tipo, COALESCE(SUM(monto), 0)::numeric AS total, COUNT(*)::int AS n
         FROM caja_movimientos
        WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
        GROUP BY tipo`,
      [salonId, inicio, fin]
    );
    let ingresos = 0;
    let egresos = 0;
    let movimientos = 0;
    for (const row of r.rows || []) {
      const total = Number(row.total) || 0;
      movimientos += Number(row.n) || 0;
      if (String(row.tipo).toUpperCase() === 'INGRESO') ingresos += total;
      else egresos += total;
    }
    const neto = ingresos - egresos;
    const deFrase = rango.deFrase || rango.etiqueta.toLowerCase();
    const texto =
      movimientos === 0
        ? `No hay movimientos en la caja ${deFrase}.`
        : `${rango.etiqueta} ingresaron ${cop(ingresos)}, egresos ${cop(egresos)} y neto ${cop(neto)} (${movimientos} movimiento${movimientos === 1 ? '' : 's'}).`;
    return {
      texto,
      detalle:
        movimientos === 0
          ? []
          : [`Ingresos: ${cop(ingresos)}`, `Egresos: ${cop(egresos)}`, `Neto: ${cop(neto)}`],
      fuente: 'Caja del salón',
      datos: { ingresos, egresos, neto, movimientos },
    };
  }

  async function responderAgenda(client, salonId, rango, opts = {}) {
    const { inicio, fin } = limites(rango);
    const params = [salonId, inicio, fin];
    let filtroProfesional = '';
    if (opts.providerId) {
      params.push(opts.providerId);
      filtroProfesional = ` AND b.provider_id = $${params.length}`;
    }
    const r = await client.query(
      `SELECT b.scheduled_at, b.estado, s.name AS servicio,
              uc.nombre AS cliente, COALESCE(up.nombre, '') AS profesional,
              b.provider_id
         FROM bookings b
         LEFT JOIN services s ON s.id = b.service_id
         LEFT JOIN usuarios uc ON uc.id = b.client_id
         LEFT JOIN usuarios up ON up.id = b.provider_id
        WHERE b.salon_id = $1
          AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
          AND b.estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO')
          ${filtroProfesional}
        ORDER BY b.scheduled_at ASC`,
      params
    );
    const citas = (r.rows || []).map((row) => ({
      hora: horaColombia(row.scheduled_at),
      servicio: row.servicio || 'Servicio',
      cliente: row.cliente || '',
      profesional: row.profesional || '',
      estado: row.estado || '',
    }));
    const total = citas.length;
    const paraFrase = rango.paraFrase || rango.etiqueta.toLowerCase();
    const texto =
      total === 0
        ? `No hay citas programadas para ${paraFrase}.`
        : `${rango.etiqueta} hay ${total} cita${total === 1 ? '' : 's'} programada${total === 1 ? '' : 's'}.`;
    const detalle = citas.slice(0, 15).map((c) => {
      const partes = [c.hora, c.servicio, c.profesional, c.cliente].filter((p) => p);
      return partes.join(' · ');
    });
    return {
      texto,
      detalle,
      fuente: 'Agenda del salón',
      datos: { total, citas },
    };
  }

  async function responderLiquidaciones(req, salonId) {
    const out = await invocarHandler(liquidacionesHandler, {
      user: req.user,
      salonId,
      salonMembership: req.salonMembership,
      params: { salonId: String(salonId) },
      query: {},
      body: {},
    });
    const body = out && out.body;
    if (!body || body.success !== true || out.status >= 400) {
      return {
        texto: 'No pude consultar las liquidaciones en este momento. Inténtalo de nuevo en unos minutos.',
        detalle: [],
        fuente: 'Liquidaciones',
        datos: null,
      };
    }
    const workers = body.workers || [];
    const totales = body.totales || {};
    const periodo = body.periodo || {};
    const pendientes = workers.filter((w) => !w.ya_liquidado && Number(w.neto) > 0);
    const pagados = workers.filter((w) => w.ya_liquidado === true);
    const pendienteTotal = pendientes.reduce((s, w) => s + Number(w.neto || 0), 0);
    const pagadoTotal = pagados.reduce((s, w) => s + Number(w.neto || 0), 0);
    const texto =
      `Periodo ${periodo.tipo || ''} (${periodo.desde || '?'} a ${periodo.hasta || '?'}): ` +
      `neto a pagar ${cop(totales.neto)}, pendiente ${cop(pendienteTotal)}, ya pagado ${cop(pagadoTotal)}.`;
    const detalle = workers.map((w) => {
      const nombre = w.nombre || 'Trabajador';
      const estado = w.ya_liquidado ? 'liquidado' : 'pendiente';
      return `${nombre}: bruto ${cop(w.bruto)} · comisión ${cop(w.comision)} · neto ${cop(w.neto)} (${estado})`;
    });
    return {
      texto,
      detalle,
      fuente: 'Liquidaciones',
      periodo: { etiqueta: `Periodo ${periodo.tipo || ''}`, desde: periodo.desde, hasta: periodo.hasta },
      datos: {
        periodo,
        totales,
        pendiente: pendienteTotal,
        pagado: pagadoTotal,
        workers: workers.map((w) => ({
          nombre: w.nombre,
          servicios: w.servicios,
          bruto: w.bruto,
          comision: w.comision,
          comision_porcentaje: w.comision_porcentaje,
          adelantos_pendientes: w.adelantos_pendientes,
          adelantos_aplicables: w.adelantos_aplicables,
          neto: w.neto,
          ya_liquidado: w.ya_liquidado === true,
        })),
      },
    };
  }

  /** POST /api/salon/:salonId/aura/ask */
  async function askAura(req, res) {
    const t0 = Date.now();
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) {
        return res.status(400).json({ success: false, error: 'salon_id inválido.' });
      }
      const cuerpo = req.body || {};
      const pregunta = String(cuerpo.question ?? cuerpo.pregunta ?? '').trim().slice(0, MAX_PREGUNTA);
      if (!pregunta) {
        return res.status(400).json({ success: false, error: 'Escribe una pregunta para Aura.' });
      }
      const canal = String(cuerpo.canal || 'texto').toLowerCase() === 'voz' ? 'voz' : 'texto';
      const q = normalizar(pregunta);
      const intencionBase = detectarIntencion(q);

      // Contexto de aclaración: si la pregunta anterior quedó como acción
      // incompleta (p. ej. "Hay varios servicios que coinciden… ¿Cuál?"), el
      // siguiente mensaje ("manicure semipermanente") se interpreta junto con
      // ella para armar la propuesta, en vez de tratarlo como consulta nueva.
      const contexto = String(cuerpo.contexto || '').trim().slice(0, 300);
      // Solo una respuesta corta y que no sea una consulta nueva completa la
      // aclaración anterior. Si el usuario pregunta otra cosa ("cuánto ingresó
      // hoy") o saluda, el contexto se ignora para no secuestrar la pregunta.
      const esConsultaNueva =
        /^(cuanto|cuantos|cuantas|que|como|quien|cual|muestra|muestrame|lista|listar|hay|tengo|tenemos|debo|hola|buenas|buenos|gracias)\b/.test(q);
      const contextoValido = !!contexto && !esConsultaNueva && pregunta.length <= 80;
      const preguntaAccion = contextoValido ? `${contexto}. ${pregunta}` : pregunta;
      const qAccion = normalizar(preguntaAccion);
      let periodoKey = detectarPeriodo(q);
      let rangoSel = rangoDe(periodoKey);
      // Fecha explícita en consultas de agenda/caja ("citas del 28 de
      // diciembre", "cuánto entró el 26/12"): si no hay palabra de periodo,
      // el rango es ese día y no "hoy".
      if (
        ['agenda', 'caja'].includes(intencionBase) &&
        periodoKey === 'hoy' &&
        !/\bhoy\b/.test(q)
      ) {
        const fechaExplicita = extraerFechaCita(pregunta);
        if (fechaExplicita) {
          periodoKey = 'fecha';
          rangoSel = rangoFecha(fechaExplicita);
        }
      }

      const subRol = String((req.salonMembership && req.salonMembership.sub_rol) || '').toUpperCase();
      const veTodo = ['DUEÑO', 'ADMINISTRADOR', 'RECEPCIONISTA', 'MANAGER'].includes(subRol);
      const esAdmin = ['DUEÑO', 'ADMINISTRADOR'].includes(subRol);
      const soloAgendaPropia = ['EMPLEADO', 'PRESTADOR_INDEPENDIENTE'].includes(subRol);

      // 0) Contexto del salón (RLS: se lee con rol de sistema).
      const ctxRes = await conSistema((client) =>
        client.query(
          `SELECT s.id, s.business_profile_id, bp.tenant_id,
                  UPPER(COALESCE(NULLIF(bp.saas_plan, ''), NULLIF(s.plan_saas, ''), 'FREEMIUM')) AS plan_saas
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        )
      );
      const ctx = ctxRes && ctxRes.rows ? ctxRes.rows[0] : null;
      if (!ctx) {
        return res.status(404).json({ success: false, error: 'Salón no encontrado.' });
      }

      // 1) Plan y cuota: «Aura para el negocio» exige AURA_BUSINESS y consume
      //    una consulta de AURA_QUERIES por pregunta. Se llama FUERA de la
      //    transacción del ask para no anidar conexiones del pool.
      let usoAura = null;
      if (consumirAura) {
        try {
          usoAura = await consumirAura({
            tenantId: ctx.business_profile_id,
            userId: req.user.id,
          });
        } catch (e) {
          console.error(JSON.stringify({ evento: 'aura_ask_error', motivo: 'cuota', detalle: String(e.message || e).slice(0, 200) }));
          return res.status(503).json({
            success: false,
            error: 'AURA_QUOTA_UNAVAILABLE',
            message: 'No pude validar tu acceso a Aura. Inténtalo de nuevo.',
          });
        }
        if (!usoAura || !usoAura.allowed) {
          if (usoAura && usoAura.reason === 'Quota exceeded') {
            return res.status(429).json({
              success: false,
              error: 'AURA_QUOTA_EXCEEDED',
              message: `Alcanzaste el límite mensual de consultas de Aura (${usoAura.limit}).`,
              limit: usoAura.limit,
              current: usoAura.current,
              upgradeUrl: '/saas/billing',
            });
          }
          if (usoAura && usoAura.reason === 'Feature not included in plan') {
            return res.status(403).json({
              success: false,
              error: 'AURA_ENTITLEMENT_REQUIRED',
              message: 'Tu plan actual no incluye Aura para el negocio.',
              required: 'AURA_BUSINESS',
              currentPlan: usoAura.plan,
              upgradeUrl: '/saas/billing',
            });
          }
          return res.status(403).json({
            success: false,
            error: 'AURA_SAAS_CONTEXT',
            message: 'Selecciona un salón activo con acceso a Aura para el negocio.',
          });
        }
      }

      // F4: el RAG (Voyage/Gemini) puede tardar o colgarse; se consulta FUERA
      // de la transacción y con timeout, y solo para preguntas de conocimiento
      // (sin señales de negocio: "cuánto vendí ayer" no recibe un artículo).
      const accionDetectada = detectarAccion(qAccion, preguntaAccion);
      const senalNegocio = RE_SENAL_NEGOCIO.test(q);
      const ragPrevio =
        !accionDetectada && intencionBase === 'desconocido' && !senalNegocio
          ? await consultarRag(pregunta, ctx.tenant_id || 'default')
          : null;

      const result = await conSistema(async (client) => {
        // ── F3: acciones de escritura → propuesta con confirmación ──────────
        // F4: la acción se detecta ANTES de abrir la transacción para saber si
        // hace falta consultar el RAG (fuera de ella).
        if (accionDetectada) {
          // Permisos al proponer: no se ofrece una tarjeta que al confirmar va
          // a fallar por rol o por plan.
          const tipoCaja = /\b(gasto|egreso|salida)\b/.test(qAccion)
            ? 'GASTO'
            : (/\b(ingreso|entrada|venta|cobro)\b/.test(qAccion) ? 'INGRESO' : null);
          const faltaPermiso = puedeProponerAccion({
            subRol,
            plan: ctx.plan_saas,
            accion: accionDetectada,
            tipo: tipoCaja,
          });
          const armado = faltaPermiso
            ? { falta: faltaPermiso }
            : await armarPropuesta(accionDetectada, client, ctx, salonId, qAccion, preguntaAccion);
          const periodoBase = {
            etiqueta: rangoSel.etiqueta,
            desde: rangoSel.desde,
            hasta: rangoSel.hasta,
          };
          if (armado && armado.propuesta) {
            const token = crypto.randomUUID();
            try {
              await client.query(
                `INSERT INTO salon_aura_actions (token, tenant_id, salon_id, user_id, accion, parametros, resumen, estado)
                 VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'PROPUESTA')`,
                [
                  token,
                  ctx.tenant_id || 'default',
                  salonId,
                  req.user.id,
                  armado.propuesta.accion,
                  JSON.stringify(armado.propuesta.parametros),
                  armado.propuesta.resumen.join('\n'),
                ]
              );
            } catch (e) {
              console.error('⚠️ Aura: no se guardó la propuesta:', e.message);
              return { status: 500, body: { success: false, error: 'No pude preparar la acción. Inténtalo de nuevo.' } };
            }
            return {
              status: 200,
              body: {
                success: true,
                intent: `accion_${armado.propuesta.accion}`,
                texto: armado.texto,
                detalle: [],
                fuente: null,
                periodo: periodoBase,
                datos: null,
                acciones: [],
                propuesta: { token, ...armado.propuesta, estado: 'PROPUESTA' },
              },
            };
          }
          return {
            status: 200,
            body: {
              success: true,
              intent: 'accion_incompleta',
              texto: (armado && armado.falta) || 'No entendí la acción.',
              detalle: [],
              fuente: null,
              periodo: periodoBase,
              datos: null,
              acciones: [],
            },
          };
        }

        let base;
        let intent = intencionBase;

        if (intencionBase === 'inventario' && !veTodo) {
          intent = 'inventario_restringida';
          base = {
            texto: 'Tu rol no puede ver el inventario del salón.',
            detalle: [],
            fuente: null,
            datos: null,
            periodo: null,
          };
        } else if (intencionBase === 'inventario' && !hasEntitlement(ctx.plan_saas, 'INVENTORY')) {
          intent = 'inventario_plan';
          base = {
            texto: 'El plan actual del salón no incluye inventario. Puedes revisar los planes en Facturación del plan.',
            detalle: [],
            fuente: null,
            datos: null,
            acciones: [{ id: 'abrir_facturacion', label: 'Facturación del plan' }],
            periodo: null,
          };
        } else if (intencionBase === 'clientes' && !veTodo) {
          intent = 'clientes_restringida';
          base = {
            texto: 'Tu rol no puede ver los clientes del salón.',
            detalle: [],
            fuente: null,
            datos: null,
            periodo: null,
          };
        } else if (intencionBase === 'plan' && !esAdmin) {
          intent = 'plan_restringida';
          base = {
            texto: 'Solo el dueño o un administrador puede consultar el plan y la facturación.',
            detalle: [],
            fuente: null,
            datos: null,
            periodo: null,
          };
        } else if (intencionBase === 'inventario') {
          intent = 'inventario';
          base = await responderInventario(client, salonId);
        } else if (intencionBase === 'clientes') {
          intent = 'clientes';
          base = await responderClientes(client, salonId);
        } else if (intencionBase === 'plan') {
          intent = 'plan';
          base = await responderPlan(client, ctx);
        } else if (intencionBase === 'caja' && !veTodo) {
          intent = 'caja_restringida';
          base = {
            texto: 'Tu rol no puede ver la caja completa del salón. Pregunta a un administrador o revisa tus ganancias.',
            detalle: [],
            fuente: null,
            datos: null,
            periodo: null,
          };
        } else if (intencionBase === 'liquidaciones' && !esAdmin) {
          intent = 'liquidaciones_restringida';
          base = {
            texto: 'Solo el dueño o un administrador puede consultar las liquidaciones.',
            detalle: [],
            fuente: null,
            datos: null,
            periodo: null,
          };
        } else if (intencionBase === 'caja') {
          intent = `caja_${periodoKey}`;
          base = await responderCaja(client, salonId, rangoSel);
        } else if (intencionBase === 'agenda') {
          intent = `agenda_${periodoKey}`;
          base = await responderAgenda(client, salonId, rangoSel, {
            providerId: soloAgendaPropia ? req.user.id : null,
          });
        } else if (intencionBase === 'liquidaciones') {
          intent = 'liquidaciones';
          base = await responderLiquidaciones(req, salonId);
        } else if (intencionBase === 'saludo') {
          intent = 'saludo';
          base = {
            texto: 'Hola. Pregúntame por la caja, la agenda, el inventario, tus clientes, tu plan o las liquidaciones de tu salón.',
            detalle: [],
            fuente: null,
            datos: null,
          };
        } else {
          // ── Fallback RAG (F4): la búsqueda ya se hizo FUERA de la
          //    transacción y con timeout (ragPrevio). Si la pregunta tiene
          //    señales de negocio no se consultó el RAG.
          if (ragPrevio && ragPrevio.texto) {
            intent = 'conocimiento_belleza';
            base = {
              texto: ragPrevio.texto,
              detalle: ragPrevio.chunks.slice(0, 3).map((c) =>
                `${c.title || 'Documento'} (similitud ${c.similarity ? Number(c.similarity).toFixed(2) : 'fts'})`
              ),
              fuente: ragPrevio.fuente,
              datos: { chunks: ragPrevio.chunks.map((c) => ({ title: c.title, similarity: c.similarity })) },
            };
          } else {
            intent = 'desconocido';
            base = {
              texto: 'Todavía no puedo responder eso. Prueba con una de estas preguntas:',
              detalle: [],
              fuente: null,
              datos: null,
              sugerencias: sugerenciasPara(subRol),
            };
          }
        }

        // Registro para «Preguntas frecuentes de tu salón». No rompe la respuesta.
        try {
          await client.query(
            `INSERT INTO salon_aura_queries (tenant_id, salon_id, user_id, pregunta, intencion, canal)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [ctx.tenant_id || 'default', salonId, req.user.id, pregunta, intent, canal]
          );
        } catch (e) {
          console.error('⚠️ Aura: no se registró la consulta:', e.message);
        }

        const body = {
          success: true,
          intent,
          texto: base.texto,
          detalle: base.detalle || [],
          fuente: base.fuente || null,
          periodo: base.periodo === undefined
            ? {
                etiqueta: rangoSel.etiqueta,
                desde: rangoSel.desde,
                hasta: rangoSel.hasta,
              }
            : base.periodo,
          datos: base.datos === undefined ? null : base.datos,
          acciones: base.acciones || [],
        };
        if (!body.acciones.length) {
          if (intent.startsWith('caja_')) {
            body.acciones = [{ id: 'abrir_caja', label: 'Ver en Caja' }];
          } else if (intent.startsWith('agenda_')) {
            body.acciones = [{ id: 'abrir_agenda', label: 'Abrir Agenda' }];
          } else if (intent === 'liquidaciones') {
            body.acciones = [{ id: 'abrir_liquidaciones', label: 'Ver Liquidaciones' }];
          }
        }
        if (base.sugerencias) body.sugerencias = base.sugerencias;
        if (usoAura) {
          body.uso_aura = {
            usado: usoAura.current,
            limite: usoAura.limit === 'unlimited' ? null : usoAura.limit,
            restante: usoAura.remaining,
          };
        }
        return { status: 200, body };
      });

      // F4: observabilidad mínima — una línea JSON por consulta, sin PII
      // (solo intención, canal, duración y origen).
      if (result && result.status === 200 && result.body) {
        const intentFinal = result.body.intent || 'desconocido';
        const origen = intentFinal.startsWith('accion_')
          ? 'accion'
          : intentFinal === 'conocimiento_belleza'
            ? 'rag'
            : 'reglas';
        console.log(
          JSON.stringify({
            evento: 'aura_ask',
            salonId: enteroPositivo(req.salonId ?? req.params.salonId) || null,
            intent: intentFinal,
            canal,
            ms: Date.now() - t0,
            origen,
          })
        );
      }

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.log(
        JSON.stringify({ evento: 'aura_ask', intent: 'error', ms: Date.now() - t0, origen: 'error' })
      );
      console.error(JSON.stringify({ evento: 'aura_ask_error', motivo: 'excepcion', detalle: String(error.message || error).slice(0, 200) }));
      return res.status(500).json({ success: false, error: 'Aura no pudo responder en este momento.' });
    }
  }

  /** GET /api/salon/:salonId/aura/faq — frecuentes + curaduría del dueño. */
  async function getFaq(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) {
        return res.status(400).json({ success: false, error: 'salon_id inválido.' });
      }
      const subRol = String((req.salonMembership && req.salonMembership.sub_rol) || '').toUpperCase();
      const puedeCurar = ['DUEÑO', 'ADMINISTRADOR'].includes(subRol);

      const result = await conSistema(async (client) => {
        const freqRes = await client.query(
          `SELECT intencion,
                  (ARRAY_AGG(pregunta ORDER BY creado_en DESC))[1] AS pregunta,
                  COUNT(*)::int AS veces
             FROM salon_aura_queries
            WHERE salon_id = $1
              AND intencion NOT IN ('desconocido', 'saludo', 'inventario_plan', 'conocimiento_belleza')
              AND intencion NOT LIKE '%restringida'
              AND intencion NOT LIKE 'accion_%'
            GROUP BY intencion
            ORDER BY veces DESC, MAX(creado_en) DESC
            LIMIT 10`,
          [salonId]
        );
        const curRes = await client.query(
          `SELECT intencion, pregunta, fijada, oculta
             FROM salon_aura_faq
            WHERE salon_id = $1`,
          [salonId]
        );
        const curados = new Map((curRes.rows || []).map((r) => [r.intencion, r]));
        const porIntencion = new Map();

        for (const row of freqRes.rows || []) {
          const cur = curados.get(row.intencion);
          const oculta = !!(cur && cur.oculta);
          if (oculta && !puedeCurar) continue;
          porIntencion.set(row.intencion, {
            intencion: row.intencion,
            pregunta: (cur && cur.pregunta) || row.pregunta,
            veces: Number(row.veces) || 0,
            fijada: !!(cur && cur.fijada),
            oculta,
          });
        }
        // Fijadas que aún no tienen historial de frecuencia.
        for (const [intencion, cur] of curados) {
          if (porIntencion.has(intencion)) continue;
          const oculta = !!cur.oculta;
          if (oculta && !puedeCurar) continue;
          porIntencion.set(intencion, {
            intencion,
            pregunta: cur.pregunta,
            veces: 0,
            fijada: !!cur.fijada,
            oculta,
          });
        }

        const ordenadas = Array.from(porIntencion.values()).sort(
          (a, b) =>
            Number(a.oculta) - Number(b.oculta) ||
            Number(b.fijada) - Number(a.fijada) ||
            b.veces - a.veces
        );
        const sinDatos = (freqRes.rows || []).length === 0 && curados.size === 0;
        const frecuentes = ordenadas.length > 0
          ? ordenadas.slice(0, 8)
          : (sinDatos
              ? sugerenciasPara(subRol).map((p) => ({ pregunta: p, intencion: '', veces: 0, fijada: false }))
              : []);

        return {
          status: 200,
          body: { success: true, frecuentes, puede_curar: puedeCurar },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR getFaqAura:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudieron leer las preguntas frecuentes.' });
    }
  }

  /** PUT /api/salon/:salonId/aura/faq — fijar / ocultar / renombrar una frecuente (dueño/admin). */
  async function putFaq(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) {
        return res.status(400).json({ success: false, error: 'salon_id inválido.' });
      }
      const body = req.body || {};
      const intencion = String(body.intencion || '').trim().toLowerCase();
      const pregunta = String(body.pregunta || '').trim().slice(0, 150);
      if (!/^[a-z0-9_]{2,40}$/.test(intencion)) {
        return res.status(400).json({ success: false, error: 'intencion inválida.' });
      }
      if (!pregunta) {
        return res.status(400).json({ success: false, error: 'La pregunta no puede estar vacía.' });
      }
      const fijada = body.fijada === true;
      const oculta = body.oculta === true;

      const result = await conSistema(async (client) => {
        const ctxRes = await client.query(
          `SELECT s.id, bp.tenant_id
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        const ctx = ctxRes.rows[0];
        if (!ctx) {
          return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };
        }
        const r = await client.query(
          `INSERT INTO salon_aura_faq (tenant_id, salon_id, intencion, pregunta, fijada, oculta, actualizado_en)
           VALUES ($1, $2, $3, $4, $5, $6, NOW())
           ON CONFLICT (salon_id, intencion) DO UPDATE SET
             pregunta = EXCLUDED.pregunta,
             fijada = EXCLUDED.fijada,
             oculta = EXCLUDED.oculta,
             actualizado_en = NOW()
           RETURNING intencion, pregunta, fijada, oculta`,
          [ctx.tenant_id || 'default', salonId, intencion, pregunta, fijada, oculta]
        );
        return {
          status: 200,
          body: { success: true, frecuente: r.rows[0] || null },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR putFaqAura:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo guardar la pregunta frecuente.' });
    }
  }

  /** POST /api/salon/:salonId/aura/confirm — ejecuta o rechaza una propuesta. */
  async function confirmAura(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
      const cuerpo = req.body || {};
      const token = String(cuerpo.token || '').trim().slice(0, 64);
      const confirmar = cuerpo.confirmar !== false;
      if (!token) return res.status(400).json({ success: false, error: 'token inválido.' });

      const subRol = String((req.salonMembership && req.salonMembership.sub_rol) || '').toUpperCase();
      const puedeCaja = ['DUEÑO', 'ADMINISTRADOR', 'RECEPCIONISTA', 'MANAGER'].includes(subRol);
      const esAdmin = ['DUEÑO', 'ADMINISTRADOR'].includes(subRol);

      // 1) Reclamo atómico: sólo el usuario que la pidió y sólo una vez.
      const reclamo = await conSistema(async (client) => {
        const r = await client.query(
          `SELECT a.id, a.accion, a.parametros, a.estado, a.user_id, a.expira_en,
                  COALESCE(bp.tenant_id, 'default') AS tenant_id,
                  UPPER(COALESCE(NULLIF(bp.saas_plan, ''), NULLIF(s.plan_saas, ''), 'FREEMIUM')) AS plan_saas
             FROM salon_aura_actions a
             JOIN salones s ON s.id = a.salon_id
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE a.salon_id = $1 AND a.token = $2`,
          [salonId, token]
        );
        const fila = r.rows[0];
        if (!fila) {
          return { error: { status: 404, body: { success: false, error: 'La propuesta no existe.' } } };
        }
        if (Number(fila.user_id) !== Number(req.user.id)) {
          return { error: { status: 403, body: { success: false, error: 'Esta propuesta la pidió otro usuario.' } } };
        }
        if (fila.estado !== 'PROPUESTA') {
          return {
            error: {
              status: 409,
              body: { success: false, error: 'Esta propuesta ya fue resuelta.', estado: fila.estado },
            },
          };
        }
        // Vencimiento: una propuesta vieja (30 min) no puede ejecutar una cita
        // en el pasado ni un movimiento de caja de otro día.
        if (fila.expira_en && new Date(fila.expira_en).getTime() < Date.now()) {
          await client.query(
            `UPDATE salon_aura_actions
                SET estado = 'RECHAZADA', ejecutado_en = NOW(),
                    resultado = '{"motivo":"expirada"}'::jsonb
              WHERE id = $1 AND estado = 'PROPUESTA'`,
            [fila.id]
          );
          return {
            error: {
              status: 409,
              body: {
                success: false,
                error: 'Esta propuesta expiró. Pide la acción de nuevo.',
                estado: 'EXPIRADA',
              },
            },
          };
        }
        if (!confirmar) {
          await client.query(
            `UPDATE salon_aura_actions
                SET estado = 'RECHAZADA', ejecutado_en = NOW(),
                    resultado = '{"motivo":"cancelado por el usuario"}'::jsonb
              WHERE id = $1 AND estado = 'PROPUESTA'`,
            [fila.id]
          );
          return { fila, rechazada: true };
        }
        const up = await client.query(
          `UPDATE salon_aura_actions SET estado = 'EN_CURSO', en_curso_desde = NOW()
            WHERE id = $1 AND estado = 'PROPUESTA' RETURNING id`,
          [fila.id]
        );
        if (!up.rows.length) {
          return { error: { status: 409, body: { success: false, error: 'Esta propuesta ya fue resuelta.' } } };
        }
        return { fila, rechazada: false };
      });

      if (reclamo.error) return res.status(reclamo.error.status).json(reclamo.error.body);

      if (reclamo.rechazada) {
        return res.json({
          success: true,
          estado: 'RECHAZADA',
          texto: 'Cancelado. No hice ningún cambio.',
          detalle: [],
          fuente: null,
          datos: null,
          acciones: [],
          propuesta: null,
        });
      }

      const fila = reclamo.fila;
      const parametros = fila.parametros && typeof fila.parametros === 'object' ? fila.parametros : {};
      let estadoFinal = 'EJECUTADA';
      let texto = '';
      let detalle = [];
      let resultado = null;

      try {
        if (fila.accion === 'caja_movimiento') {
          if (!puedeCaja) {
            throw Object.assign(new Error('Tu rol no puede registrar movimientos de caja.'), { code: 'SIN_PERMISO' });
          }
          const plan = String(fila.plan_saas || 'FREEMIUM').toUpperCase();
          if (!hasEntitlement(plan, 'POS_INTEGRATION') && !hasEntitlement(plan, 'POS_RECEIPTS_ONLY')) {
            throw Object.assign(new Error('El plan actual no incluye caja.'), { code: 'SIN_PERMISO' });
          }
          if (parametros.tipo === 'GASTO' && !hasEntitlement(plan, 'POS_INTEGRATION')) {
            throw Object.assign(new Error('Tu plan no permite registrar gastos en caja.'), { code: 'SIN_PERMISO' });
          }
          resultado = await conSistema(async (client) => {
            const ins = await client.query(
              `INSERT INTO caja_movimientos
                 (tenant_id, salon_id, tipo, concepto, descripcion, monto, metodo_pago,
                  constancia_ref, registrado_por, fecha_movimiento, idempotency_key, request_hash)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::timestamptz, NOW()), $11, $12)
               ON CONFLICT (tenant_id, salon_id, idempotency_key)
                 WHERE idempotency_key IS NOT NULL DO NOTHING
               RETURNING id, tipo, concepto, monto, metodo_pago, constancia_ref`,
              [
                fila.tenant_id,
                salonId,
                parametros.tipo,
                parametros.concepto,
                parametros.descripcion || null,
                parametros.monto,
                parametros.metodo_pago,
                nuevaConstancia(salonId),
                req.user.id,
                parametros.fecha_movimiento || null,
                `aura-${token}`.slice(0, 100),
                crypto.createHash('sha256').update(JSON.stringify(parametros)).digest('hex'),
              ]
            );
            return ins.rows[0] || null;
          });
          if (!resultado) throw new Error('Ese movimiento ya estaba registrado en caja.');
          texto = `Listo. Registré el ${parametros.tipo === 'INGRESO' ? 'ingreso' : 'gasto'} de ${cop(parametros.monto)} en la caja. Constancia ${resultado.constancia_ref}.`;
          detalle = [
            `Concepto: ${resultado.concepto}`,
            `Método: ${resultado.metodo_pago}`,
            `Constancia: ${resultado.constancia_ref}`,
          ];
        } else if (fila.accion === 'walk_in') {
          if (!puedeCaja) {
            throw Object.assign(new Error('Tu rol no puede registrar servicios sin cita.'), { code: 'SIN_PERMISO' });
          }
          const out = await invocarHandler(walkInHandler, {
            user: req.user,
            salonId,
            salonMembership: req.salonMembership,
            params: { salonId: String(salonId) },
            query: {},
            body: {
              provider_id: parametros.provider_id,
              service_ids: parametros.service_ids,
              metodo_pago: parametros.metodo_pago,
              cobrar_ahora: true,
            },
          });
          const b = out && out.body;
          if (!b || b.success !== true || out.status >= 400) {
            throw new Error((b && b.error) || 'No se pudo crear la cita sin cita.');
          }
          resultado = { booking_id: b.booking_id || null, citas: b.bookings || [] };
          texto = `Listo. Registré el servicio sin cita de ${parametros.service_nombre} con ${parametros.professional_nombre} y lo cobré en caja (${cop(parametros.precio)}).`;
          detalle = [
            `Servicio: ${parametros.service_nombre}`,
            `Profesional: ${parametros.professional_nombre}`,
            `Monto: ${cop(parametros.precio)}`,
          ];
        } else if (fila.accion === 'adelanto') {
          if (!esAdmin) {
            throw Object.assign(new Error('Solo el dueño o un administrador registra adelantos.'), { code: 'SIN_PERMISO' });
          }
          const out = await invocarHandler(adelantoHandler, {
            user: req.user,
            salonId,
            salonMembership: req.salonMembership,
            params: { salonId: String(salonId), workerId: String(parametros.worker_id) },
            query: {},
            body: {
              monto: parametros.monto,
              metodo_pago: parametros.metodo_pago,
              descripcion: parametros.descripcion || null,
              idempotency_key: `aura-${token}`.slice(0, 100),
            },
          });
          const b = out && out.body;
          if (!b || b.success !== true || out.status >= 400) {
            throw new Error((b && b.error) || 'No se pudo registrar el adelanto.');
          }
          const adv = b.advance || b.adelanto || {};
          resultado = { advance: adv };
          texto = `Listo. Registré el adelanto por ${cop(parametros.monto)} para ${parametros.worker_nombre}.`;
          detalle = [
            `Trabajador: ${parametros.worker_nombre}`,
            `Método: ${parametros.metodo_pago}`,
            ...(adv.voucher_ref || adv.referencia ? [`Vale: ${adv.voucher_ref || adv.referencia}`] : []),
          ];
        } else if (fila.accion === 'agendar_cita') {
          if (!puedeCaja) {
            throw Object.assign(new Error('Tu rol no puede agendar citas.'), { code: 'SIN_PERMISO' });
          }
          // Una propuesta confirmada tarde no puede agendar en el pasado.
          const cuandoCita = new Date(parametros.scheduled_at);
          if (Number.isNaN(cuandoCita.getTime()) || cuandoCita.getTime() <= Date.now()) {
            throw new Error('La cita quedó en el pasado. Pide la acción de nuevo con una fecha futura.');
          }
          // Cita de mostrador: bookings.client_id es NOT NULL, se usa el cliente
          // placeholder del salón (igual que el servicio sin cita).
          const placeholderEmail = `mostrador+salon${salonId}@glowapp.local`;
          const placeholderId = await conSistema(async (client) => {
            await client.query(
              `INSERT INTO usuarios (nombre, email, provider_id, auth_provider, is_active, onboarding_completo)
               VALUES ('Cliente de mostrador', $1, $1, 'LOCAL', true, true)
               ON CONFLICT (email) DO NOTHING`,
              [placeholderEmail]
            );
            const r = await client.query('SELECT id FROM usuarios WHERE email = $1 LIMIT 1', [placeholderEmail]);
            return Number((r.rows[0] || {}).id || 0);
          });
          if (!placeholderId) throw new Error('No se pudo preparar el cliente de mostrador.');
          const out = await invocarHandler(citaHandler, {
            user: { id: placeholderId },
            salonId,
            salonMembership: req.salonMembership,
            params: { salonId: String(salonId) },
            query: {},
            appAudience: 'provider',
            body: {
              salon_id: salonId,
              provider_id: parametros.provider_id,
              service_ids: parametros.service_ids,
              scheduled_at: parametros.scheduled_at,
              notes: parametros.notes || null,
              client_name: parametros.client_name || null,
              // F5: un teléfono enmascarado (***1234) no se envía al booking.
              client_phone: /^\*/.test(String(parametros.client_phone || ''))
                ? null
                : (parametros.client_phone || null),
            },
          });
          const b = out && out.body;
          if (!b || b.success !== true || out.status >= 400) {
            throw new Error((b && (b.error || b.message)) || 'No se pudo agendar la cita.');
          }
          resultado = { booking_id: b.booking_id || null, citas: b.bookings || [] };
          const hora = String(parametros.hora || '').slice(0, 5);
          texto = `Listo. Agendé la cita de ${parametros.service_nombre} con ${parametros.professional_nombre} para el ${parametros.fecha} a las ${hora}${parametros.client_name ? ` para ${parametros.client_name}` : ''}.`;
          detalle = [
            `Servicio: ${parametros.service_nombre}`,
            `Profesional: ${parametros.professional_nombre}`,
            `Fecha: ${parametros.fecha} ${hora} (hora Colombia)`,
            ...(parametros.client_name ? [`Cliente: ${parametros.client_name}`] : []),
            `Precio: ${cop(parametros.precio)}`,
          ];
        } else {
          throw new Error('Acción no soportada.');
        }
      } catch (err) {
        estadoFinal = 'ERROR';
        resultado = { error: err.message, code: err.code || null };
        texto = `No pude ejecutarlo: ${err.message}`;
        detalle = [];
      }

      await conSistema(async (client) => {
        await client.query(
          `UPDATE salon_aura_actions
              SET estado = $1, resultado = $2::jsonb, ejecutado_en = NOW()
            WHERE id = $3 AND salon_id = $4`,
          [estadoFinal, JSON.stringify(resultado || {}), fila.id, salonId]
        );
      });

      return res.json({
        success: true,
        estado: estadoFinal,
        texto,
        detalle,
        fuente: null,
        datos: { accion: fila.accion, resultado },
        acciones: [],
        propuesta: null,
      });
    } catch (error) {
      console.error('❌ ERROR confirmAura:', error.message);
      return res.status(500).json({ success: false, error: 'Aura no pudo ejecutar la acción.' });
    }
  }

  return { askAura, confirmAura, getFaq, putFaq };
}

module.exports = { ...crearAuraSalonController(), crearAuraSalonController, SUGERENCIAS };
