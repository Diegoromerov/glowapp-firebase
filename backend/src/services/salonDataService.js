// backend/src/services/salonDataService.js
// Lecturas del salón para el Co-Pilot IA (Aura Business Engine, tools).
// Cada función recibe un cliente pg (idealmente dentro de runAsSystem, igual que
// auraSalonController) y un contexto con salonId / business_profile_id / plan.
// Las fechas de los rangos se calculan en hora civil de Colombia (UTC-5).

'use strict';

const salonWorkersController = require('../controllers/salonWorkersController');
const { PLAN_CATALOG, } = require('../config/saasCatalog');
const usageMeteringService = require('./usageMeteringService');

function cop(n) {
  const num = Math.round(Number(n) || 0);
  const s = Math.abs(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${num < 0 ? '-' : ''}$${s}`;
}

function partesColombia(now = new Date()) {
  const co = new Date(now.getTime() - 5 * 3600 * 1000);
  return { y: co.getUTCFullYear(), m: co.getUTCMonth(), d: co.getUTCDate(), dow: co.getUTCDay() };
}

function ymd(y, m, d) {
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}

/** Rango (YYYY-MM-DD, hora Colombia) según el periodo pedido. */
function rangoDe(periodo) {
  const { y, m, d, dow } = partesColombia();
  const p = String(periodo || 'hoy').toLowerCase();
  if (p === 'ayer') {
    const ds = ymd(y, m, d - 1);
    return { etiqueta: 'Ayer', desde: ds, hasta: ds };
  }
  if (p === 'manana') {
    const ds = ymd(y, m, d + 1);
    return { etiqueta: 'Mañana', desde: ds, hasta: ds };
  }
  if (p === 'semana') {
    const offset = (dow + 6) % 7;
    return { etiqueta: 'Esta semana', desde: ymd(y, m, d - offset), hasta: ymd(y, m, d - offset + 6) };
  }
  if (p === 'mes') {
    return { etiqueta: 'Este mes', desde: ymd(y, m, 1), hasta: ymd(y, m + 1, 0) };
  }
  if (p === 'mes_pasado') {
    return { etiqueta: 'Mes pasado', desde: ymd(y, m - 1, 1), hasta: ymd(y, m, 0) };
  }
  const hoy = ymd(y, m, d);
  return { etiqueta: 'Hoy', desde: hoy, hasta: hoy };
}

function limites(rango) {
  return {
    inicio: `${rango.desde}T00:00:00.000-05:00`,
    fin: `${rango.hasta}T23:59:59.999-05:00`,
  };
}

function horaColombia(valor) {
  const dt = new Date(valor);
  if (Number.isNaN(dt.getTime())) return '--:--';
  const co = new Date(dt.getTime() - 5 * 3600 * 1000);
  return `${String(co.getUTCHours()).padStart(2, '0')}:${String(co.getUTCMinutes()).padStart(2, '0')}`;
}

function fechaColombia(valor) {
  const dt = new Date(valor);
  if (Number.isNaN(dt.getTime())) return '—';
  const co = new Date(dt.getTime() - 5 * 3600 * 1000);
  return `${co.getUTCFullYear()}-${String(co.getUTCMonth() + 1).padStart(2, '0')}-${String(co.getUTCDate()).padStart(2, '0')}`;
}

function fechaHoraColombia(valor) {
  const dt = new Date(valor);
  if (Number.isNaN(dt.getTime())) return '—';
  return `${fechaColombia(valor)} ${horaColombia(valor)}`;
}

/**
 * Resuelve el salón del usuario autenticado y su membresía activa.
 * Devuelve null si el usuario no administra ni pertenece a un salón.
 */
async function contextoSalon(client, { businessProfileId, userId }) {
  const uid = parseInt(userId, 10);
  const bp = businessProfileId ? String(businessProfileId) : null;
  const res = await client.query(
    `SELECT s.id AS salon_id, s.nombre_salon, s.direccion, s.ciudad, s.telefono,
            s.business_profile_id, s.id_dueno, s.horario_atencion,
            COALESCE(bp.tenant_id, 'default') AS tenant_id,
            UPPER(COALESCE(NULLIF(bp.saas_plan, ''), NULLIF(s.plan_saas, ''), 'FREEMIUM')) AS plan_saas,
            bp.periodo_liquidacion
       FROM salones s
       LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
      WHERE ($1::text IS NOT NULL AND s.business_profile_id = $1)
         OR ($2::int IS NOT NULL AND s.id_dueno = $2)
      ORDER BY s.id
      LIMIT 1`,
    [bp, Number.isInteger(uid) ? uid : null]
  );
  let salon = res.rows[0] || null;

  // Si no es dueño ni llegó business_profile_id, buscar por membresía activa.
  if (!salon && Number.isInteger(uid)) {
    const mres = await client.query(
      `SELECT s.id AS salon_id, s.nombre_salon, s.direccion, s.ciudad, s.telefono,
              s.business_profile_id, s.id_dueno, s.horario_atencion,
              COALESCE(bp.tenant_id, 'default') AS tenant_id,
              UPPER(COALESCE(NULLIF(bp.saas_plan, ''), NULLIF(s.plan_saas, ''), 'FREEMIUM')) AS plan_saas,
              bp.periodo_liquidacion
         FROM memberships m
         JOIN salones s ON s.business_profile_id = m.business_profile_id
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE m.user_id = $1 AND m.status = 'ACTIVE'
        ORDER BY s.id
        LIMIT 1`,
      [uid]
    );
    salon = mres.rows[0] || null;
  }
  if (!salon) return null;

  let membership = null;
  if (Number.isInteger(uid)) {
    const mm = await client.query(
      `SELECT user_id, role, sub_rol, comision_porcentaje, recibe_pagos
         FROM memberships
        WHERE business_profile_id = $1 AND user_id = $2 AND status = 'ACTIVE'
        LIMIT 1`,
      [salon.business_profile_id, uid]
    );
    membership = mm.rows[0] || null;
  }

  return {
    ...salon,
    salonId: Number(salon.salon_id),
    userId: Number.isInteger(uid) ? uid : null,
    subRol: String((membership && (membership.sub_rol || membership.role)) || '').toUpperCase()
      .replace('OWNER', 'DUEÑO')
      .replace('MEMBER', 'EMPLEADO'),
    role: (membership && membership.role) || null,
    membership,
  };
}

/** Cuenta rápida de citas de un rango (excluye canceladas). */
async function contarCitas(client, salonId, rango, providerId = null) {
  const { inicio, fin } = limites(rango);
  const params = [salonId, inicio, fin];
  let filtro = '';
  if (providerId) {
    params.push(providerId);
    filtro = ` AND b.provider_id = $${params.length}`;
  }
  const r = await client.query(
    `SELECT COUNT(*)::int AS n
       FROM bookings b
      WHERE b.salon_id = $1
        AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
        AND b.estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO')
        ${filtro}`,
    params
  );
  return Number((r.rows[0] || {}).n) || 0;
}

async function sumarCaja(client, salonId, rango) {
  const { inicio, fin } = limites(rango);
  const r = await client.query(
    `SELECT tipo, COALESCE(SUM(monto), 0)::numeric AS total, COUNT(*)::int AS n
       FROM caja_movimientos
      WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
      GROUP BY tipo`,
    [salonId, inicio, fin]
  );
  let ingresos = 0, egresos = 0, movimientos = 0;
  for (const row of r.rows || []) {
    const total = Number(row.total) || 0;
    movimientos += Number(row.n) || 0;
    if (String(row.tipo).toUpperCase() === 'INGRESO') ingresos += total;
    else egresos += total;
  }
  return { ingresos: Math.round(ingresos), egresos: Math.round(egresos), neto: Math.round(ingresos - egresos), movimientos };
}

/** Resumen general del salón: perfil + plan + equipo + catálogo + agenda + caja. */
async function resumenSalon(client, ctx) {
  const trabajadores = await obtenerTrabajadores(client, ctx);
  const servicios = await obtenerServicios(client, ctx);
  const hoy = rangoDe('hoy');
  const semana = rangoDe('semana');
  const mes = rangoDe('mes');
  const citasHoy = await contarCitas(client, ctx.salonId, hoy);
  const citasSemana = await contarCitas(client, ctx.salonId, semana);
  const citasMes = await contarCitas(client, ctx.salonId, mes);
  const cajaHoy = await sumarCaja(client, ctx.salonId, hoy);
  const cajaMes = await sumarCaja(client, ctx.salonId, mes);
  const inventario = await obtenerInventario(client, ctx);

  return {
    salon: {
      id: ctx.salonId,
      nombre: ctx.nombre_salon,
      direccion: ctx.direccion,
      ciudad: ctx.ciudad,
      telefono: ctx.telefono,
      plan: ctx.plan_saas,
      periodo_liquidacion: ctx.periodo_liquidacion || null,
      horario_atencion: ctx.horario_atencion || null,
    },
    equipo: {
      total_activos: trabajadores.length,
      trabajadores: trabajadores.map((w) => ({
        user_id: w.user_id, nombre: w.nombre, rol: w.rol,
        comision_porcentaje: w.comision_porcentaje, servicios: w.servicios,
      })),
    },
    catalogo: { total_servicios_activos: servicios.length },
    citas: { hoy: citasHoy, esta_semana: citasSemana, este_mes: citasMes },
    caja: {
      hoy: cajaHoy,
      mes: cajaMes,
    },
    inventario: {
      total_items: inventario.total,
      stock_bajo: inventario.bajos,
      agotados: inventario.agotados,
    },
  };
}

/** Trabajadores (miembros activos) con rol, comisión y servicios que presta. */
async function obtenerTrabajadores(client, ctx) {
  const r = await client.query(
    `SELECT m.user_id,
            COALESCE(NULLIF(u.nombre, ''), u.email) AS nombre,
            u.email,
            m.role,
            m.sub_rol,
            m.comision_porcentaje,
            m.recibe_pagos,
            COALESCE((
              SELECT json_agg(DISTINCT s.name ORDER BY s.name)
                FROM services s
               WHERE s.salon_id = $2
                 AND s.is_active = true
                 AND (
                   s.provider_id = m.user_id
                   OR EXISTS (
                     SELECT 1 FROM salon_service_professionals ssp
                      WHERE ssp.salon_id = $2
                        AND ssp.professional_id = m.user_id
                        AND ssp.service_id = s.id
                        AND ssp.activo = true
                   )
                 )
            ), '[]'::json) AS servicios
       FROM memberships m
       LEFT JOIN usuarios u ON u.id = m.user_id
      WHERE m.business_profile_id = $1 AND m.status = 'ACTIVE'
      ORDER BY (m.role = 'OWNER') DESC, m.user_id`,
    [ctx.business_profile_id, ctx.salonId]
  );
  return (r.rows || []).map((row) => {
    const sub = String(row.sub_rol || '').toUpperCase();
    const rol = sub || (String(row.role || '').toUpperCase() === 'OWNER' ? 'DUEÑO' : 'EMPLEADO');
    return {
      user_id: Number(row.user_id),
      nombre: row.nombre || 'Trabajador',
      email: row.email || null,
      rol,
      comision_porcentaje: row.comision_porcentaje === null || row.comision_porcentaje === undefined
        ? 100
        : Number(row.comision_porcentaje),
      recibe_pagos: row.recibe_pagos === true,
      servicios: Array.isArray(row.servicios) ? row.servicios : [],
    };
  });
}

/** Servicios activos del salón con precio, duración y profesionales que lo prestan. */
async function obtenerServicios(client, ctx) {
  const r = await client.query(
    `SELECT s.id::text AS id, s.name, s.price, s.duration_minutes, s.category,
            COALESCE((
              SELECT json_agg(DISTINCT COALESCE(NULLIF(u.nombre, ''), u.email) ORDER BY COALESCE(NULLIF(u.nombre, ''), u.email))
                FROM salon_service_professionals ssp
                JOIN usuarios u ON u.id = ssp.professional_id
               WHERE ssp.salon_id = $1 AND ssp.service_id = s.id AND ssp.activo = true
            ), '[]'::json) AS profesionales,
            COALESCE((
              SELECT json_agg(DISTINCT COALESCE(NULLIF(u2.nombre, ''), u2.email))
                FROM salon_service_professionals ssp2
                JOIN usuarios u2 ON u2.id = ssp2.professional_id
               WHERE ssp2.salon_id = $1 AND ssp2.service_id = s.id AND ssp2.activo = true
            ), '[]'::json) AS prof_map
       FROM services s
      WHERE s.is_active = true
        AND (s.salon_id = $1 OR (s.salon_id IS NULL AND s.business_profile_id = $2))
      ORDER BY s.name`,
    [ctx.salonId, ctx.business_profile_id]
  );
  return (r.rows || []).map((row) => ({
    id: row.id,
    nombre: row.name,
    precio: Math.round(Number(row.price) || 0),
    duracion_minutos: Number(row.duration_minutes) || null,
    categoria: row.category || null,
    profesionales: Array.isArray(row.profesionales) ? row.profesionales : [],
  }));
}

/** Caja del periodo: totales + últimos movimientos. */
async function obtenerCaja(client, ctx, periodo = 'hoy') {
  const rango = rangoDe(periodo);
  const { inicio, fin } = limites(rango);
  const totales = await sumarCaja(client, ctx.salonId, rango);
  const mov = await client.query(
    `SELECT tipo, concepto, descripcion, monto, metodo_pago, fecha_movimiento, constancia_ref
       FROM caja_movimientos
      WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
      ORDER BY fecha_movimiento DESC
      LIMIT 20`,
    [ctx.salonId, inicio, fin]
  );
  return {
    periodo: rango,
    ...totales,
    movimientos: (mov.rows || []).map((m) => ({
      fecha: fechaHoraColombia(m.fecha_movimiento),
      tipo: m.tipo,
      concepto: m.concepto,
      descripcion: m.descripcion || null,
      monto: Math.round(Number(m.monto) || 0),
      metodo_pago: m.metodo_pago,
      constancia_ref: m.constancia_ref || null,
    })),
  };
}

/** Agenda del periodo (hoy/mañana/ayer/semana/mes) con filtro opcional por profesional. */
async function obtenerAgenda(client, ctx, periodo = 'hoy', opts = {}) {
  const rango = rangoDe(periodo);
  const { inicio, fin } = limites(rango);
  const params = [ctx.salonId, inicio, fin];
  let filtro = '';
  if (opts.providerId) {
    params.push(Number(opts.providerId));
    filtro = ` AND b.provider_id = $${params.length}`;
  }
  const r = await client.query(
    `SELECT b.id::text AS id, b.scheduled_at, b.estado, b.payment_status,
            COALESCE(b.productos_adicionales->>'walk_in_client_name', uc.nombre) AS cliente,
            COALESCE(NULLIF(up.nombre, ''), up.email) AS profesional,
            s.name AS servicio, b.valor_bruto, b.provider_id
       FROM bookings b
       LEFT JOIN services s ON s.id = b.service_id
       LEFT JOIN usuarios uc ON uc.id = b.client_id
       LEFT JOIN usuarios up ON up.id = b.provider_id
      WHERE b.salon_id = $1
        AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
        AND b.estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO')
        ${filtro}
      ORDER BY b.scheduled_at ASC
      LIMIT 100`,
    params
  );
  return {
    periodo: rango,
    total: (r.rows || []).length,
    citas: (r.rows || []).map((row) => ({
      id: row.id,
      fecha: fechaColombia(row.scheduled_at),
      hora: horaColombia(row.scheduled_at),
      servicio: row.servicio || 'Servicio',
      cliente: row.cliente || '',
      profesional: row.profesional || '',
      profesional_id: row.provider_id ? Number(row.provider_id) : null,
      estado: row.estado || '',
      pago: row.payment_status || '',
      monto: Math.round(Number(row.valor_bruto) || 0),
    })),
  };
}

/** Inventario del salón: totales y productos con stock bajo. */
async function obtenerInventario(client, ctx) {
  const r = await client.query(
    `SELECT nombre, categoria, unidad, stock_actual, stock_minimo,
            (stock_actual <= stock_minimo) AS stock_bajo
       FROM inventario_salon
      WHERE salon_id = $1 AND activo = true
      ORDER BY (stock_actual <= stock_minimo) DESC, nombre ASC`,
    [ctx.salonId]
  );
  const items = (r.rows || []).map((row) => ({
    nombre: row.nombre || 'Producto',
    categoria: row.categoria || '',
    unidad: row.unidad || 'UNIDAD',
    stock_actual: Number(row.stock_actual) || 0,
    stock_minimo: Number(row.stock_minimo) || 0,
    stock_bajo: !!row.stock_bajo,
  }));
  const bajos = items.filter((i) => i.stock_bajo);
  const agotados = items.filter((i) => i.stock_actual <= 0);
  return { total: items.length, bajos: bajos.length, agotados: agotados.length, items_bajos: bajos.slice(0, 20), items };
}

/** Clientes de los últimos 6 meses y recurrentes. */
async function obtenerClientes(client, ctx) {
  const r = await client.query(
    `SELECT COALESCE(NULLIF(uc.nombre, ''), uc.email) AS nombre, COUNT(*)::int AS citas,
            MAX(b.scheduled_at) AS ultima
       FROM bookings b
       JOIN usuarios uc ON uc.id = b.client_id
      WHERE b.salon_id = $1
        AND b.scheduled_at >= NOW() - INTERVAL '180 days'
        AND b.estado::text NOT IN ('CANCELADA', 'CANCELLED', 'NO_ASISTIO')
        AND COALESCE(uc.email, '') NOT LIKE 'mostrador+salon%@glowapp.local'
      GROUP BY uc.id, uc.nombre, uc.email
      ORDER BY citas DESC, ultima DESC`,
    [ctx.salonId]
  );
  const ahora = Date.now();
  const corteActivo = ahora - 60 * 86400000;
  const lista = (r.rows || []).map((row) => {
    const ultima = row.ultima ? new Date(row.ultima) : null;
    return {
      nombre: row.nombre || 'Cliente',
      citas: Number(row.citas) || 0,
      ultima: ultima ? fechaColombia(ultima) : null,
      ultimaMs: ultima ? ultima.getTime() : 0,
    };
  });
  const recurrentes = lista.filter((c) => c.citas >= 2);
  const activos = lista.filter((c) => c.ultimaMs >= corteActivo);
  const inactivos = lista.filter((c) => c.ultimaMs > 0 && c.ultimaMs < corteActivo);
  return {
    total: lista.length,
    recurrentes: recurrentes.length,
    activos: activos.length,
    inactivos: inactivos.length,
    top: lista.slice(0, 10).map((c) => ({ nombre: c.nombre, citas: c.citas, ultima: c.ultima })),
  };
}

const LIMITES_PLAN_LABELS = [
  ['RESOURCES', 'Recursos alquilables'],
  ['AURA_QUERIES', 'Consultas a Aura al mes'],
  ['WHATSAPP_MESSAGES', 'Mensajes de WhatsApp al mes'],
  ['INVOICING_DOCUMENTS', 'Documentos de facturación al mes'],
  ['DIRECT_BOOKINGS', 'Reservas directas al mes'],
  ['API_CALLS', 'Llamadas a la API al mes'],
];

/** Plan del salón: nombre, límites y uso. */
async function obtenerPlan(client, ctx) {
  const plan = String(ctx.plan_saas || 'FREEMIUM').toUpperCase();
  const def = PLAN_CATALOG[plan] || null;
  const nombre = (def && def.name) || plan;
  const limites = usageMeteringService.getPlanLimits(plan) || {};
  const miembrosRes = await client.query(
    `SELECT COUNT(*)::int AS n FROM memberships WHERE business_profile_id = $1 AND status = 'ACTIVE'`,
    [ctx.business_profile_id]
  );
  const sedesRes = await client.query(
    `SELECT COUNT(*)::int AS n FROM salones WHERE business_profile_id = $1`,
    [ctx.business_profile_id]
  );
  const miembros = Number((miembrosRes.rows[0] || {}).n) || 0;
  const sedes = Number((sedesRes.rows[0] || {}).n) || 0;
  const etiquetas = {};
  for (const [clave, label] of LIMITES_PLAN_LABELS) {
    if (clave in limites) etiquetas[clave] = label;
  }
  const precio = def && (def.priceCop || def.proposedPriceCop) ? Number(def.priceCop || def.proposedPriceCop) : null;
  return { plan, nombre, precio_mes: precio, limites, etiquetas, uso: { miembros, sedes } };
}

/** Invoca un handler Express existente (req/res) y captura su JSON. */
function invocarHandler(handler, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); return this; },
    };
    Promise.resolve(handler(req, res)).catch((err) =>
      resolve({ status: 500, body: { success: false, error: err.message } })
    );
  });
}

/** Liquidaciones del periodo: invoca el mismo handler del módulo de trabajadores. */
async function obtenerLiquidaciones(ctx, req, handler = salonWorkersController.getLiquidaciones) {
  const out = await invocarHandler(handler, {
    user: req.user,
    salonId: ctx.salonId,
    salonMembership: req.salonMembership,
    params: { salonId: String(ctx.salonId) },
    query: {},
    body: {},
  });
  const body = out && out.body;
  if (!body || body.success !== true || out.status >= 400) {
    return { error: (body && body.error) || 'No se pudieron consultar las liquidaciones.' };
  }
  return body;
}

module.exports = {
  cop,
  rangoDe,
  limites,
  horaColombia,
  fechaColombia,
  fechaHoraColombia,
  contextoSalon,
  resumenSalon,
  obtenerTrabajadores,
  obtenerServicios,
  obtenerCaja,
  obtenerAgenda,
  obtenerInventario,
  obtenerClientes,
  obtenerPlan,
  obtenerLiquidaciones,
  invocarHandler,
  contarCitas,
  sumarCaja,
};
