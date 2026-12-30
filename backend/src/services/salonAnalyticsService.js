'use strict';

// backend/src/services/salonAnalyticsService.js
// Queries SQL puras para el motor de insights de Business Intelligence.
// Cada función: recibe (client, salonId, tenantId, rango) → devuelve JSON tipado.
// Sin lógica de negocio, solo datos. Testables con pg-mem.

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');

/** Helpers de fechas Colombia (UTC-5) — igual que salonDataService. */
function partesColombia(now = new Date()) {
  const co = new Date(now.getTime() - 5 * 3600 * 1000);
  return { y: co.getUTCFullYear(), m: co.getUTCMonth(), d: co.getUTCDate(), dow: co.getUTCDay() };
}
function ymd(y, m, d) {
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}
function rangoDe(periodo, now = new Date()) {
  const { y, m, d, dow } = partesColombia(now);
  const p = String(periodo || 'hoy').toLowerCase();
  if (p === 'ayer') { const ds = ymd(y, m, d - 1); return { etiqueta: 'Ayer', desde: ds, hasta: ds }; }
  if (p === 'manana') { const ds = ymd(y, m, d + 1); return { etiqueta: 'Mañana', desde: ds, hasta: ds }; }
  if (p === 'semana') {
    const offset = (dow + 6) % 7;
    return { etiqueta: 'Esta semana', desde: ymd(y, m, d - offset), hasta: ymd(y, m, d - offset + 6) };
  }
  if (p === 'mes') { return { etiqueta: 'Este mes', desde: ymd(y, m, 1), hasta: ymd(y, m + 1, 0) }; }
  if (p === 'mes_pasado') { return { etiqueta: 'Mes pasado', desde: ymd(y, m - 1, 1), hasta: ymd(y, m, 0) }; }
  if (p === 'semana_pasada') {
    const offset = (dow + 6) % 7;
    return { etiqueta: 'La semana pasada', desde: ymd(y, m, d - offset - 7), hasta: ymd(y, m, d - offset - 1) };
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
function cop(n) {
  const num = Math.round(Number(n) || 0);
  const s = Math.abs(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${num < 0 ? '-' : ''}$${s}`;
}

/* ============================================================
 * 1. getRevenueBreakdown — Ingresos por día/servicio/producto/retail + ticket medio
 * ============================================================ */
/**
 * @param {Object} client - pg client (runAsSystem)
 * @param {number} salonId
 * @param {string} tenantId
 * @param {Object} rango - {desde, hasta} en YYYY-MM-DD (hora Colombia)
 * @returns {Promise<Object>}
 *   {
 *     periodo: {desde, hasta, etiqueta},
 *     totales: {ingresos, egresos, neto, movimientos, ticketMedio},
 *     porDia: [{fecha, ingresos, egresos, neto, movimientos, ticketMedio}],
 *     porConcepto: [{concepto, ingresos, movimientos, ticketMedio}],
 *     topServicios: [{servicio_id, servicio, categoria, ingresos, citas, ticketMedio}],
 *     topProductos: [{producto_id, producto, ingresos, unidades, ticketMedio}],
 *     retailAttachRate: number // % citas con venta retail
 *   }
 */
async function getRevenueBreakdown(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Totales del periodo
  const totalesRes = await client.query(
    `SELECT
       COALESCE(SUM(monto) FILTER (WHERE tipo = 'INGRESO'), 0)::numeric AS ingresos,
       COALESCE(SUM(monto) FILTER (WHERE tipo = 'GASTO'), 0)::numeric AS egresos,
       COUNT(*)::int AS movimientos
     FROM caja_movimientos
    WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3`,
    [salonId, inicio, fin]
  );
  const totales = totalesRes.rows[0] || {};
  const ingresos = Math.round(Number(totales.ingresos) || 0);
  const egresos = Math.round(Number(totales.egresos) || 0);
  const movimientos = Math.round(Number(totales.movimientos) || 0);

  // 2) Citas completadas en el periodo (para ticket medio real)
  const citasRes = await client.query(
    `SELECT COUNT(*)::int AS citas
       FROM bookings b
      WHERE b.salon_id = $1
        AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
        AND b.estado::text = 'COMPLETADA'
        AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'`,
    [salonId, inicio, fin]
  );
  const citasCompletadas = Number((citasRes.rows[0] || {}).citas) || 0;
  const ticketMedio = citasCompletadas > 0 ? Math.round(ingresos / citasCompletadas) : 0;

  // 3) Por día
  const porDiaRes = await client.query(
    `SELECT DATE(fecha_movimiento AT TIME ZONE 'America/Bogota') AS fecha,
            COALESCE(SUM(monto) FILTER (WHERE tipo = 'INGRESO'), 0)::numeric AS ingresos,
            COALESCE(SUM(monto) FILTER (WHERE tipo = 'GASTO'), 0)::numeric AS egresos,
            COUNT(*)::int AS movimientos
       FROM caja_movimientos
      WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
      GROUP BY DATE(fecha_movimiento AT TIME ZONE 'America/Bogota')
      ORDER BY fecha`,
    [salonId, inicio, fin]
  );
  const porDia = (porDiaRes.rows || []).map(row => {
    const ing = Number(row.ingresos) || 0;
    const egr = Number(row.egresos) || 0;
    const mov = Number(row.movimientos) || 0;
    return {
      fecha: row.fecha,
      ingresos: ing,
      egresos: egr,
      neto: ing - egr,
      movimientos: mov,
      ticketMedio: mov > 0 ? Math.round(ing / mov) : 0,
    };
  });

  // 4) Por concepto (INGRESO/GASTO + subcategoría)
  const porConceptoRes = await client.query(
    `SELECT
       tipo,
       concepto,
       COALESCE(SUM(monto), 0)::numeric AS ingresos,
       COUNT(*)::int AS movimientos
     FROM caja_movimientos
    WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
    GROUP BY tipo, concepto
    ORDER BY tipo, ingresos DESC`,
    [salonId, inicio, fin]
  );
  const porConcepto = (porConceptoRes.rows || []).map(row => ({
    tipo: row.tipo,
    concepto: row.concepto,
    ingresos: Number(row.ingresos) || 0,
    movimientos: Number(row.movimientos) || 0,
    ticketMedio: Number(row.movimientos) > 0 ? Math.round(Number(row.ingresos) / Number(row.movimientos)) : 0,
  }));

  // 5) Top servicios por ingreso (bookings completadas + caja concepto SERVICIO)
  const topServiciosRes = await client.query(
    `SELECT
       s.id::text AS servicio_id,
       s.name AS servicio,
       s.category AS categoria,
       COALESCE(SUM(b.valor_bruto), 0)::numeric AS ingresos,
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))::int AS citas
     FROM bookings b
     LEFT JOIN services s ON s.id = b.service_id
    WHERE b.salon_id = $1
      AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
      AND b.estado::text = 'COMPLETADA'
      AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
    GROUP BY s.id, s.name, s.category
    ORDER BY ingresos DESC
    LIMIT 10`,
    [salonId, inicio, fin]
  );
  const topServicios = (topServiciosRes.rows || []).map(row => ({
    servicio_id: row.servicio_id,
    servicio: row.servicio,
    categoria: row.categoria,
    ingresos: Number(row.ingresos) || 0,
    citas: Number(row.citas) || 0,
    ticketMedio: Number(row.citas) > 0 ? Math.round(Number(row.ingresos) / Number(row.citas)) : 0,
  }));

  // 6) Top productos/retail (caja concepto PRODUCTO)
  const topProductosRes = await client.query(
    `SELECT
       cm.id::text AS movimiento_id,
       cm.descripcion AS producto,
       COALESCE(SUM(cm.monto), 0)::numeric AS ingresos,
       COUNT(*)::int AS unidades
     FROM caja_movimientos cm
    WHERE cm.salon_id = $1
      AND cm.fecha_movimiento >= $2 AND cm.fecha_movimiento <= $3
      AND cm.tipo = 'INGRESO'
      AND cm.concepto = 'PRODUCTO'
    GROUP BY cm.id, cm.descripcion
    ORDER BY ingresos DESC
    LIMIT 10`,
    [salonId, inicio, fin]
  );
  const topProductos = (topProductosRes.rows || []).map(row => ({
    movimiento_id: row.movimiento_id,
    producto: row.producto || 'Producto sin nombre',
    ingresos: Number(row.ingresos) || 0,
    unidades: Number(row.unidades) || 0,
    ticketMedio: Number(row.unidades) > 0 ? Math.round(Number(row.ingresos) / Number(row.unidades)) : 0,
  }));

  // 7) Retail attach rate: % citas completadas que tienen venta retail asociada
  // Asumimos que retail se registra en caja con descripcion que menciona la cita o en booking productos_adicionales
  const attachRes = await client.query(
    `SELECT
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))::int AS total_citas,
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))
         FILTER (WHERE (b.productos_adicionales->>'has_retail')::boolean = true)::int AS citas_con_retail
     FROM bookings b
    WHERE b.salon_id = $1
      AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
      AND b.estado::text = 'COMPLETADA'
      AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'`,
    [salonId, inicio, fin]
  );
  const attach = attachRes.rows[0] || {};
  const totalCitas = Number(attach.total_citas) || 0;
  const citasConRetail = Number(attach.citas_con_retail) || 0;
  const retailAttachRate = totalCitas > 0 ? Number((citasConRetail / totalCitas * 100).toFixed(1)) : 0;

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    totales: {
      ingresos,
      egresos,
      neto: ingresos - egresos,
      movimientos,
      ticketMedio,
    },
    porDia,
    porConcepto,
    topServicios,
    topProductos,
    retailAttachRate,
  };
}

/* ============================================================
 * 2. getOccupancyHeatmap — Ocupación % por hora x día (últimas N semanas)
 * ============================================================ */
/**
 * @returns {Promise<Object>}
 *   {
 *     periodo: {desde, hasta, etiqueta},
 *     heatmap: [{dia_semana: 0-6, hora: 0-23, ocupacion_pct: 0-100, citas: int}],
 *     resumen: {horas_totales, horas_ocupadas, ocupacion_global_pct},
 *     top_huecos: [{dia_semana, hora_inicio, hora_fin, duracion_horas}]
 *   }
 */
/* --- Helpers de capacidad: formatos reales de horario ---
 *  - salon / salon_worker_horarios: { lunes: { open: true, start: '09:00', end: '18:00' } }
 *  - perfiles_prestador.weekly_schedule: { lunes: { activo: true, inicio: 9, fin: 19 } }
 */
const NOMBRES_DIA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

function _horarioJson(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch (_) { return null; }
  }
  return typeof raw === 'object' ? raw : null;
}

function _minutosHHMM(v) {
  if (typeof v !== 'string') return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Ventana diaria en formato salon/de trabajadora */
function _ventanaSalon(horarioObj, dia) {
  if (!horarioObj) return { activo: false };
  const cfg = horarioObj[NOMBRES_DIA[dia]];
  if (!cfg || cfg.open !== true) return { activo: false };
  const inicio = _minutosHHMM(cfg.start);
  const fin = _minutosHHMM(cfg.end);
  if (inicio == null || fin == null || fin <= inicio) return { activo: false };
  return { activo: true, inicio, fin };
}

/** Ventana diaria en formato perfiles_prestador (respaldo si el salon no tiene horario) */
function _ventanaPrestador(perfil, dia) {
  const obj = _horarioJson(perfil && perfil.weekly_schedule);
  const cfg = obj ? obj[NOMBRES_DIA[dia]] : null;
  if (cfg) {
    if (cfg.activo === false) return { activo: false };
    const iniH = Number(cfg.inicio != null ? cfg.inicio : (perfil.active_start_hour != null ? perfil.active_start_hour : 6));
    const finH = Number(cfg.fin != null ? cfg.fin : (perfil.active_end_hour != null ? perfil.active_end_hour : 20));
    if (!Number.isFinite(iniH) || !Number.isFinite(finH) || finH <= iniH) return { activo: false };
    return { activo: true, inicio: iniH * 60, fin: finH * 60 };
  }
  const iniH = Number(perfil && perfil.active_start_hour != null ? perfil.active_start_hour : 6);
  const finH = Number(perfil && perfil.active_end_hour != null ? perfil.active_end_hour : 20);
  if (!Number.isFinite(iniH) || !Number.isFinite(finH) || finH <= iniH) return { activo: false };
  return { activo: true, inicio: iniH * 60, fin: finH * 60 };
}

async function getOccupancyHeatmap(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Horario del salon, profesionales elegibles y horarios por trabajadora
  const [salonRes, prosRes, workerRes] = await Promise.all([
    client.query(
      `SELECT id_dueno, business_profile_id, horario_atencion
         FROM salones WHERE id = $1`,
      [salonId]
    ),
    client.query(
      `SELECT DISTINCT u.id, u.is_active AS usuario_activo, u.estado_operativo,
              p.weekly_schedule, p.active_start_hour, p.active_end_hour, p.estatus_verificacion
         FROM salones s
         JOIN usuarios u ON (
           u.id = s.id_dueno
           OR EXISTS (
             SELECT 1 FROM memberships m
              WHERE m.business_profile_id = s.business_profile_id
                AND m.user_id = u.id
                AND m.status = 'ACTIVE'
           )
         )
         LEFT JOIN perfiles_prestador p ON p.id = u.id
        WHERE s.id = $1
        ORDER BY u.id`,
      [salonId]
    ),
    client.query(
      `SELECT user_id, weekly_schedule FROM salon_worker_horarios WHERE salon_id = $1`,
      [salonId]
    ),
  ]);

  const salon = (salonRes.rows && salonRes.rows[0]) || {};
  const horarioSalon = _horarioJson(salon.horario_atencion);
  const workerSched = new Map(
    (workerRes.rows || []).map(r => [Number(r.user_id), _horarioJson(r.weekly_schedule)])
  );

  // Misma regla de elegibilidad que usa el motor de reservas (bookingEligibility)
  const profesionales = (prosRes.rows || []).filter(p =>
    p.usuario_activo === true &&
    String(p.estado_operativo || '').toUpperCase() === 'HABILITADO' &&
    (p.estatus_verificacion == null || String(p.estatus_verificacion).toUpperCase() === 'APROBADO')
  );

  // 2) Capacidad: minutos disponibles por dia de semana x hora (todos los profesionales)
  const capDiaHora = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const capDia = new Array(7).fill(0);

  for (const pro of profesionales) {
    const uid = Number(pro.id);
    for (let d = 0; d < 7; d++) {
      let ventana;
      if (workerSched.has(uid) && workerSched.get(uid)) {
        ventana = _ventanaSalon(workerSched.get(uid), d);
      } else if (horarioSalon) {
        ventana = _ventanaSalon(horarioSalon, d);
      } else {
        ventana = _ventanaPrestador(pro, d);
      }
      if (horarioSalon && ventana.activo) {
        const salonDia = _ventanaSalon(horarioSalon, d);
        if (!salonDia.activo) {
          ventana = { activo: false };
        } else {
          const ini = Math.max(ventana.inicio, salonDia.inicio);
          const fim = Math.min(ventana.fin, salonDia.fin);
          ventana = fim > ini ? { activo: true, inicio: ini, fin: fim } : { activo: false };
        }
      }
      if (!ventana.activo || ventana.fin <= ventana.inicio) continue;
      capDia[d] += ventana.fin - ventana.inicio;
      for (let h = 0; h < 24; h++) {
        const solape = Math.min(ventana.fin, (h + 1) * 60) - Math.max(ventana.inicio, h * 60);
        if (solape > 0) capDiaHora[d][h] += solape;
      }
    }
  }

  // Ocurrencias de cada dia de semana dentro del rango (hoy=1 dia, semana=7 dias, etc.)
  const ocurrencias = new Array(7).fill(0);
  {
    const d1 = new Date(`${rango.desde}T12:00:00Z`);
    const d2 = new Date(`${rango.hasta}T12:00:00Z`);
    for (let t = d1.getTime(); t <= d2.getTime(); t += 86400000) {
      ocurrencias[new Date(t).getUTCDay()] += 1;
    }
  }
  let totalCapacidad = 0;
  for (let d = 0; d < 7; d++) totalCapacidad += capDia[d] * ocurrencias[d];

  // 3) Minutos reservados (citas no canceladas) en el periodo
  const reservadosRes = await client.query(
    `SELECT
       EXTRACT(DOW FROM b.scheduled_at AT TIME ZONE 'America/Bogota')::int AS dia_semana,
       EXTRACT(HOUR FROM b.scheduled_at AT TIME ZONE 'America/Bogota')::int AS hora,
       COALESCE(SUM(CASE WHEN b.estado::text NOT IN ('CANCELADA','CANCELLED','NO_ASISTIO')
         THEN COALESCE(s.duration_minutes, 60) ELSE 0 END), 0)::numeric AS min_reservados,
       COUNT(*) FILTER (WHERE b.estado::text NOT IN ('CANCELADA','CANCELLED','NO_ASISTIO'))::int AS citas
     FROM bookings b
     LEFT JOIN services s ON s.id = b.service_id
    WHERE b.salon_id = $1
      AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
    GROUP BY dia_semana, hora
    ORDER BY dia_semana, hora`,
    [salonId, inicio, fin]
  );

  // 4) Construir heatmap 7x24
  const heatmap = [];
  let totalMinReservados = 0;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const row = (reservadosRes.rows || []).find(r => Number(r.dia_semana) === d && Number(r.hora) === h);
      const minRes = row ? Number(row.min_reservados) : 0;
      totalMinReservados += minRes;
      const capacidad = capDiaHora[d][h] * ocurrencias[d];
      const pct = capacidad > 0 ? Number((minRes / capacidad * 100).toFixed(1)) : 0;
      heatmap.push({
        dia_semana: d,
        hora: h,
        ocupacion_pct: pct,
        citas: row ? (Number(row.citas) || 0) : 0,
        minutos_reservados: minRes,
        capacidad_minutos: capacidad,
      });
    }
  }

  // 5) Top huecos (>=2h seguidas abiertas sin citas)
  const topHuecos = [];
  for (let d = 0; d < 7; d++) {
    if (ocurrencias[d] === 0) continue;
    let huecoInicio = null;
    for (let h = 0; h <= 24; h++) {
      const abierto = h < 24 && capDiaHora[d][h] > 0;
      const ocupado = h < 24 && heatmap.find(x => x.dia_semana === d && x.hora === h).minutos_reservados > 0;
      const esHueco = abierto && !ocupado;
      if (esHueco && huecoInicio === null) huecoInicio = h;
      if (!esHueco && huecoInicio !== null) {
        const duracion = h - huecoInicio;
        if (duracion >= 2) {
          topHuecos.push({
            dia_semana: d,
            hora_inicio: huecoInicio,
            hora_fin: h,
            duracion_horas: duracion,
          });
        }
        huecoInicio = null;
      }
    }
  }

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    heatmap,
    resumen: {
      horas_totales: Math.round(totalCapacidad / 60),
      horas_ocupadas: Math.round(totalMinReservados / 60),
      ocupacion_global_pct: totalCapacidad > 0 ? Number((totalMinReservados / totalCapacidad * 100).toFixed(1)) : 0,
      profesionales: profesionales.length,
    },
    top_huecos: topHuecos.sort((a, b) => b.duracion_horas - a.duracion_horas).slice(0, 10),
  };
}

/* ============================================================
 * 3. getStaffPerformance — Ingreso/hora, citas, retail x profesional
 * ============================================================ */
/**
 * @returns {Promise<Object>}
 *   {
 *     periodo: {...},
 *     profesionales: [{
 *       user_id, nombre, rol,
 *       citas_completadas, ingresos_servicios, ingresos_retail, total_ingresos,
 *       horas_trabajadas, ingreso_por_hora, retail_attach_pct,
 *       servicios_top: [{servicio, citas, ingresos}]
 *     }],
 *     resumen: {promedio_ingreso_hora, top_performer, total_citas}
 *   }
 */
async function getStaffPerformance(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Citas completadas por profesional
  const citasRes = await client.query(
    `SELECT
       b.provider_id,
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))::int AS citas,
       COALESCE(SUM(b.valor_bruto), 0)::numeric AS ingresos_servicios
     FROM bookings b
    WHERE b.salon_id = $1
      AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
      AND b.estado::text = 'COMPLETADA'
      AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
    GROUP BY b.provider_id`,
    [salonId, inicio, fin]
  );

  // 2) Retail por profesional (caja concepto PRODUCTO vinculado a profesional)
  const retailRes = await client.query(
    `SELECT
       cm.id::text AS movimiento_id,
       cm.descripcion,
       cm.monto,
       b.provider_id
     FROM caja_movimientos cm
     LEFT JOIN bookings b ON b.id::text = cm.constancia_ref
    WHERE cm.salon_id = $1
      AND cm.fecha_movimiento >= $2 AND cm.fecha_movimiento <= $3
      AND cm.tipo = 'INGRESO'
      AND cm.concepto = 'PRODUCTO'
      AND b.provider_id IS NOT NULL`,
    [salonId, inicio, fin]
  );

  // 3) Info de profesionales
  const prosRes = await client.query(
    `SELECT m.user_id, COALESCE(NULLIF(u.nombre, ''), u.email) AS nombre, m.sub_rol AS rol
     FROM memberships m
     LEFT JOIN usuarios u ON u.id = m.user_id
    WHERE m.business_profile_id = (SELECT business_profile_id FROM salones WHERE id = $1)
      AND m.status = 'ACTIVE'`,
    [salonId]
  );

  const prosMap = new Map(prosRes.rows.map(p => [Number(p.user_id), { nombre: p.nombre, rol: p.rol }]));

  // Agregar
  const byPro = new Map();
  for (const row of citasRes.rows) {
    const pid = Number(row.provider_id);
    byPro.set(pid, {
      user_id: pid,
      nombre: (prosMap.get(pid) || {}).nombre || 'Profesional',
      rol: (prosMap.get(pid) || {}).rol || 'EMPLEADO',
      citas_completadas: Number(row.citas) || 0,
      ingresos_servicios: Math.round(Number(row.ingresos_servicios) || 0),
      ingresos_retail: 0,
      total_ingresos: 0,
      retail_attach_pct: 0,
    });
  }
  for (const row of retailRes.rows) {
    const pid = Number(row.provider_id);
    if (!byPro.has(pid)) {
      byPro.set(pid, { user_id: pid, nombre: (prosMap.get(pid) || {}).nombre || 'Profesional', rol: 'EMPLEADO', citas_completadas: 0, ingresos_servicios: 0, ingresos_retail: 0, total_ingresos: 0, retail_attach_pct: 0 });
    }
    const p = byPro.get(pid);
    p.ingresos_retail += Math.round(Number(row.monto) || 0);
  }

  // Calcular totales y horas (aprox: citas * 60 min)
  for (const p of byPro.values()) {
    p.total_ingresos = p.ingresos_servicios + p.ingresos_retail;
    p.horas_trabajadas = Math.round(p.citas_completadas * 60 / 60); // 1h por cita aprox
    p.ingreso_por_hora = p.horas_trabajadas > 0 ? Math.round(p.total_ingresos / p.horas_trabajadas) : 0;
    p.retail_attach_pct = p.citas_completadas > 0 ? Number(((p.ingresos_retail / p.total_ingresos) * 100).toFixed(1)) : 0;
  }

  const profesionales = Array.from(byPro.values()).sort((a, b) => b.ingreso_por_hora - a.ingreso_por_hora);

  const totalCitas = profesionales.reduce((s, p) => s + p.citas_completadas, 0);
  const avgIngresoHora = profesionales.length > 0 ? Math.round(profesionales.reduce((s, p) => s + p.ingreso_por_hora, 0) / profesionales.length) : 0;
  const topPerformer = profesionales[0] || null;

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    profesionales,
    resumen: { promedio_ingreso_hora: avgIngresoHora, top_performer: topPerformer?.nombre || null, total_citas: totalCitas },
  };
}

/* ============================================================
 * 4. getClientRetention — Cohortes, funnel, segmentos VIP/riesgo/perdidos
 * ============================================================ */
/**
 * @returns {Promise<Object>}
 *   {
 *     periodo: {...},
 *     cohortes: [{mes_cohorte, total_clientes, mes_1_pct, mes_2_pct, mes_3_pct}],
 *     funnel: {nuevos, segunda_cita, recurrentes, conversion_pct},
 *     segmentos: {vip, activos, en_riesgo, perdidos},
 *     top_clientes: [{nombre, citas_total, ultima_visita, ltv_estimado}]
 *   }
 */
async function getClientRetention(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Clientes con citas en últimos 180 días (para cohortes)
  const cohortesRes = await client.query(
    `WITH primera_cita AS (
       SELECT
         b.client_id,
         MIN(DATE(b.scheduled_at AT TIME ZONE 'America/Bogota')) AS primera_fecha
       FROM bookings b
      WHERE b.salon_id = $1
        AND b.estado::text = 'COMPLETADA'
        AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
      GROUP BY b.client_id
     ),
     citas_cliente AS (
       SELECT
         b.client_id,
         DATE(b.scheduled_at AT TIME ZONE 'America/Bogota') AS fecha_cita
       FROM bookings b
      WHERE b.salon_id = $1
        AND b.estado::text = 'COMPLETADA'
        AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
     )
     SELECT
       DATE_TRUNC('month', pc.primera_fecha)::date AS mes_cohorte,
       COUNT(DISTINCT pc.client_id)::int AS total_clientes,
       COUNT(DISTINCT CASE WHEN cc.fecha_cita BETWEEN pc.primera_fecha + INTERVAL '0 month' AND pc.primera_fecha + INTERVAL '1 month' THEN cc.client_id END)::int AS mes_1,
       COUNT(DISTINCT CASE WHEN cc.fecha_cita BETWEEN pc.primera_fecha + INTERVAL '1 month' AND pc.primera_fecha + INTERVAL '2 month' THEN cc.client_id END)::int AS mes_2,
       COUNT(DISTINCT CASE WHEN cc.fecha_cita BETWEEN pc.primera_fecha + INTERVAL '2 month' AND pc.primera_fecha + INTERVAL '3 month' THEN cc.client_id END)::int AS mes_3
     FROM primera_cita pc
     LEFT JOIN citas_cliente cc ON cc.client_id = pc.client_id
    WHERE pc.primera_fecha >= (SELECT MAX(fecha_cita) FROM citas_cliente) - INTERVAL '6 months'
    GROUP BY DATE_TRUNC('month', pc.primera_fecha)
    ORDER BY mes_cohorte DESC
    LIMIT 6`,
    [salonId]
  );

  // 2) Funnel: nuevos -> segunda cita -> recurrentes (últimos 90 días)
  const funnelRes = await client.query(
    `WITH clientes_periodo AS (
       SELECT b.client_id, COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))::int AS citas
       FROM bookings b
      WHERE b.salon_id = $1
        AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
        AND b.estado::text = 'COMPLETADA'
        AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
      GROUP BY b.client_id
     )
     SELECT
       COUNT(*)::int AS nuevos,
       COUNT(*) FILTER (WHERE citas >= 2)::int AS segunda_cita,
       COUNT(*) FILTER (WHERE citas >= 3)::int AS recurrentes
     FROM clientes_periodo`,
    [salonId, inicio, fin]
  );

  // 3) Segmentos: VIP (top 20%), activos (última cita <30d), en riesgo (30-60d), perdidos (>60d)
  const segmentosRes = await client.query(
    `SELECT
       COALESCE(NULLIF(uc.nombre, ''), uc.email) AS nombre,
       COUNT(*)::int AS citas,
       MAX(b.scheduled_at) AS ultima,
       COALESCE(SUM(b.valor_bruto), 0)::numeric AS ltv
     FROM bookings b
     JOIN usuarios uc ON uc.id = b.client_id
    WHERE b.salon_id = $1
      AND b.scheduled_at >= NOW() - INTERVAL '180 days'
      AND b.estado::text = 'COMPLETADA'
      AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
      AND COALESCE(uc.email, '') NOT LIKE 'mostrador+salon%@glowapp.local'
    GROUP BY uc.id, uc.nombre, uc.email
    ORDER BY citas DESC`,
    [salonId]
  );

  const segmentosData = segmentosRes.rows.map(r => ({
    nombre: r.nombre,
    citas: Number(r.citas),
    ultima: r.ultima ? new Date(r.ultima) : null,
    ltv_estimado: Math.round(Number(r.ltv) || 0),
  }));

  const totalClientes = segmentosData.length;
  const top20 = Math.ceil(totalClientes * 0.2);
  const vip = segmentosData.slice(0, top20).length;
  const ahora = Date.now();
  const activos = segmentosData.filter(c => c.ultima && (ahora - c.ultima.getTime()) < 30*86400000).length;
  const enRiesgo = segmentosData.filter(c => c.ultima && (ahora - c.ultima.getTime()) >= 30*86400000 && (ahora - c.ultima.getTime()) < 60*86400000).length;
  const perdidos = segmentosData.filter(c => c.ultima && (ahora - c.ultima.getTime()) >= 60*86400000).length;

  const funnel = funnelRes.rows[0] || {};
  const nuevos = Number(funnel.nuevos) || 0;
  const segunda = Number(funnel.segunda_cita) || 0;
  const recurrentes = Number(funnel.recurrentes) || 0;

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    cohortes: (cohortesRes.rows || []).map(r => ({
      mes_cohorte: r.mes_cohorte,
      total_clientes: Number(r.total_clientes),
      mes_1_pct: Number(r.total_clientes) > 0 ? Number((Number(r.mes_1) / Number(r.total_clientes) * 100).toFixed(1)) : 0,
      mes_2_pct: Number(r.total_clientes) > 0 ? Number((Number(r.mes_2) / Number(r.total_clientes) * 100).toFixed(1)) : 0,
      mes_3_pct: Number(r.total_clientes) > 0 ? Number((Number(r.mes_3) / Number(r.total_clientes) * 100).toFixed(1)) : 0,
    })),
    funnel: {
      nuevos,
      segunda_cita: segunda,
      recurrentes,
      conversion_pct: nuevos > 0 ? Number((segunda / nuevos * 100).toFixed(1)) : 0,
    },
    segmentos: { vip, activos, en_riesgo: enRiesgo, perdidos, total: totalClientes },
    top_clientes: segmentosData.slice(0, 10).map(c => ({ nombre: c.nombre, citas_total: c.citas, ultima_visita: c.ultima ? c.ultima.toISOString().slice(0,10) : null, ltv_estimado: c.ltv_estimado })),
  };
}

/* ============================================================
 * 5. getInventoryHealth — Stock actual, rotación, punto reposición, stockouts
 * ============================================================ */
/**
 * @returns {Promise<Object>}
 *   {
 *     periodo: {...},
 *     items: [{nombre, categoria, stock_actual, stock_minimo, unidad, rotacion_dias, dias_hasta_stockout, estado}],
 *     resumen: {total_activos, criticos, agotados, sobrestock, valor_inventario_cop},
 *     pedidos_sugeridos: [{nombre, cantidad_sugerida, proveedor_estimado, costo_estimado}]
 *   }
 */
async function getInventoryHealth(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Stock actual + consumos en periodo
  const itemsRes = await client.query(
    `SELECT
       i.nombre, i.categoria, i.unidad, i.stock_actual, i.stock_minimo, i.costo_unitario,
       COALESCE(SUM(CASE WHEN ic.tipo = 'SALIDA' THEN ic.cantidad ELSE 0 END), 0)::numeric AS salidas_periodo,
       COALESCE(SUM(CASE WHEN ic.tipo = 'ENTRADA' THEN ic.cantidad ELSE 0 END), 0)::numeric AS entradas_periodo
     FROM inventario_salon i
     LEFT JOIN inventario_movimientos ic ON ic.salon_id = i.salon_id AND ic.item_id = i.id
       AND ic.creado_en >= $2 AND ic.creado_en <= $3
    WHERE i.salon_id = $1 AND i.activo = true
    GROUP BY i.id, i.nombre, i.categoria, i.unidad, i.stock_actual, i.stock_minimo, i.costo_unitario
    ORDER BY i.nombre`,
    [salonId, inicio, fin]
  );

  const items = (itemsRes.rows || []).map(row => {
    const stock = Number(row.stock_actual) || 0;
    const minimo = Number(row.stock_minimo) || 0;
    const salidas = Number(row.salidas_periodo) || 0;
    const dias = rango.hasta && rango.desde ? Math.ceil((new Date(rango.hasta) - new Date(rango.desde)) / 86400000) : 30;
    const consumoDiario = salidas / Math.max(dias, 1);
    const rotacionDias = consumoDiario > 0 ? Math.round(stock / consumoDiario) : 999;
    const diasHastaStockout = consumoDiario > 0 ? Math.round((stock - minimo) / consumoDiario) : 999;
    let estado = 'ok';
    if (stock <= 0) estado = 'agotado';
    else if (stock <= minimo) estado = 'critico';
    else if (diasHastaStockout <= 7) estado = 'bajo';
    return {
      nombre: row.nombre,
      categoria: row.categoria,
      stock_actual: stock,
      stock_minimo: minimo,
      unidad: row.unidad,
      rotacion_dias: rotacionDias,
      dias_hasta_stockout: Math.max(diasHastaStockout, 0),
      estado,
      costo_unitario: Math.round(Number(row.costo_unitario) || 0),
      valor_stock: Math.round(stock * Number(row.costo_unitario || 0)),
    };
  });

  const criticos = items.filter(i => i.estado === 'critico').length;
  const agotados = items.filter(i => i.estado === 'agotado').length;
  const sobrestock = items.filter(i => i.stock_actual > i.stock_minimo * 3).length;
  const valorInventario = items.reduce((s, i) => s + i.valor_stock, 0);

  // Pedidos sugeridos: items críticos + items que se agotarán en < 14 días
  const pedidosSugeridos = items
    .filter(i => i.estado === 'critico' || i.estado === 'agotado' || i.dias_hasta_stockout <= 14)
    .map(i => {
      const cantidad = Math.max(i.stock_minimo * 2 - i.stock_actual, i.stock_minimo);
      return {
        nombre: i.nombre,
        cantidad_sugerida: cantidad,
        proveedor_estimado: 'Por definir',
        costo_estimado: cantidad * i.costo_unitario,
      };
    });

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    items,
    resumen: {
      total_activos: items.length,
      criticos,
      agotados,
      sobrestock,
      valor_inventario_cop: valorInventario,
    },
    pedidos_sugeridos: pedidosSugeridos,
  };
}

/* ============================================================
 * 6. getCashFlow — Waterfall: ingresos → egresos → neto, top gastos, métodos
 * ============================================================ */
/**
 * @returns {Promise<Object>}
 *   {
 *     periodo: {...},
 *     waterfall: [{etapa, monto, tipo}], // INGRESOS, GASTOS, NETO
 *     por_categoria: [{categoria, ingresos, egresos, neto, movimientos}],
 *     por_metodo: [{metodo, ingresos, egresos, movimientos}],
 *     top_gastos: [{concepto, descripcion, monto, fecha}],
 *     kpis: {margen_neto_pct, gasto_promedio, ingreso_promedio}
 *   }
 */
async function getCashFlow(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Totales por tipo
  const totalesRes = await client.query(
    `SELECT
       tipo,
       COALESCE(SUM(monto), 0)::numeric AS total,
       COUNT(*)::int AS movimientos
     FROM caja_movimientos
    WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
    GROUP BY tipo`,
    [salonId, inicio, fin]
  );

  let ingresos = 0, egresos = 0, movIng = 0, movEgr = 0;
  for (const r of totalesRes.rows) {
    if (r.tipo === 'INGRESO') { ingresos = Math.round(Number(r.total)); movIng = Number(r.movimientos); }
    else { egresos = Math.round(Number(r.total)); movEgr = Number(r.movimientos); }
  }
  const neto = ingresos - egresos;

  // 2) Por categoría (concepto)
  const catRes = await client.query(
    `SELECT
       tipo, concepto,
       COALESCE(SUM(monto), 0)::numeric AS total,
       COUNT(*)::int AS movimientos
     FROM caja_movimientos
    WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
    GROUP BY tipo, concepto
    ORDER BY tipo, total DESC`,
    [salonId, inicio, fin]
  );
  const porCategoria = catRes.rows.map(r => ({
    tipo: r.tipo,
    concepto: r.concepto,
    ingresos: r.tipo === 'INGRESO' ? Math.round(Number(r.total)) : 0,
    egresos: r.tipo === 'GASTO' ? Math.round(Number(r.total)) : 0,
    neto: r.tipo === 'INGRESO' ? Math.round(Number(r.total)) : -Math.round(Number(r.total)),
    movimientos: Number(r.movimientos),
  }));

  // 3) Por método de pago
  const metRes = await client.query(
    `SELECT
       tipo, metodo_pago,
       COALESCE(SUM(monto), 0)::numeric AS total,
       COUNT(*)::int AS movimientos
     FROM caja_movimientos
    WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
    GROUP BY tipo, metodo_pago
    ORDER BY tipo, total DESC`,
    [salonId, inicio, fin]
  );
  const porMetodo = metRes.rows.map(r => ({
    tipo: r.tipo,
    metodo: r.metodo_pago,
    ingresos: r.tipo === 'INGRESO' ? Math.round(Number(r.total)) : 0,
    egresos: r.tipo === 'GASTO' ? Math.round(Number(r.total)) : 0,
    movimientos: Number(r.movimientos),
  }));

  // 4) Top 10 gastos
  const topGastosRes = await client.query(
    `SELECT concepto, descripcion, monto, fecha_movimiento
     FROM caja_movimientos
    WHERE salon_id = $1 AND fecha_movimiento >= $2 AND fecha_movimiento <= $3
      AND tipo = 'GASTO'
    ORDER BY monto DESC
    LIMIT 10`,
    [salonId, inicio, fin]
  );
  const topGastos = topGastosRes.rows.map(r => ({
    concepto: r.concepto,
    descripcion: r.descripcion,
    monto: Math.round(Number(r.monto)),
    fecha: r.fecha_movimiento,
  }));

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    waterfall: [
      { etapa: 'INGRESOS', monto: ingresos, tipo: 'ingreso' },
      { etapa: 'GASTOS', monto: egresos, tipo: 'gasto' },
      { etapa: 'NETO', monto: neto, tipo: neto >= 0 ? 'positivo' : 'negativo' },
    ],
    por_categoria: porCategoria,
    por_metodo: porMetodo,
    top_gastos: topGastos,
    kpis: {
      margen_neto_pct: ingresos > 0 ? Number((neto / ingresos * 100).toFixed(1)) : 0,
      gasto_promedio: movEgr > 0 ? Math.round(egresos / movEgr) : 0,
      ingreso_promedio: movIng > 0 ? Math.round(ingresos / movIng) : 0,
    },
  };
}

/* ============================================================
 * 7. getServiceProfitability — Margen/hora x servicio (precio - insumos - comisión)
 * ============================================================ */
/**
 * @returns {Promise<Object>}
 *   {
 *     periodo: {...},
 *     servicios: [{
 *       servicio_id, nombre, categoria, precio, duracion_min,
 *       costo_insumos_estimado, comision_pct, margen_bruto, margen_hora,
 *       citas_periodo, ingresos_periodo, ranking_rentabilidad
 *     }],
 *     top_5_rentables, bottom_5_rentables
 *   }
 */
async function getServiceProfitability(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Servicios con citas en periodo
  const svcRes = await client.query(
    `SELECT
       s.id::text AS servicio_id,
       s.name AS nombre,
       s.category AS categoria,
       s.price AS precio,
       s.duration_minutes AS duracion_min,
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))::int AS citas,
       COALESCE(SUM(b.valor_bruto), 0)::numeric AS ingresos
     FROM services s
     LEFT JOIN bookings b ON b.service_id = s.id
       AND b.salon_id = $1
       AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
       AND b.estado::text = 'COMPLETADA'
       AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
    WHERE s.salon_id = $1 OR (s.salon_id IS NULL AND s.business_profile_id = (SELECT business_profile_id FROM salones WHERE id = $1))
      AND s.is_active = true
    GROUP BY s.id, s.name, s.category, s.price, s.duration_minutes
    ORDER BY ingresos DESC`,
    [salonId, inicio, fin]
  );

  // 2) Costo insumos estimado por servicio (desde inventario_movimientos vinculados a citas)
  // Simplificado: asumimos % del precio como costo insumos según categoría
  const insumoPctPorCat = { 'Color': 0.25, 'Tratamiento': 0.20, 'Corte': 0.05, 'Peinado': 0.10, 'Uñas': 0.15, 'Depilación': 0.10, 'default': 0.15 };

  // 3) Comisión promedio por profesional que hace este servicio
  const comisionRes = await client.query(
    `SELECT
       s.id::text AS servicio_id,
       AVG(m.comision_porcentaje)::numeric AS comision_promedio
     FROM services s
     LEFT JOIN salon_service_professionals ssp ON ssp.service_id = s.id AND ssp.activo = true
     LEFT JOIN memberships m ON m.user_id = ssp.professional_id AND m.status = 'ACTIVE'
    WHERE s.salon_id = $1 OR (s.salon_id IS NULL AND s.business_profile_id = (SELECT business_profile_id FROM salones WHERE id = $1))
      AND s.is_active = true
    GROUP BY s.id`,
    [salonId]
  );
  const comisionMap = new Map(comisionRes.rows.map(r => [r.servicio_id, Number(r.comision_promedio) || 50]));

  const servicios = (svcRes.rows || []).map((row, idx) => {
    const precio = Math.round(Number(row.precio) || 0);
    const duracion = Number(row.duracion_min) || 60;
    const citas = Number(row.citas) || 0;
    const ingresos = Math.round(Number(row.ingresos) || 0);
    const categoria = row.categoria || 'default';
    const insumoPct = insumoPctPorCat[categoria] || insumoPctPorCat.default;
    const costoInsumos = Math.round(precio * insumoPct);
    const comisionPct = comisionMap.get(row.servicio_id) || 50;
    const comisionMonto = Math.round(precio * comisionPct / 100);
    const margenBruto = precio - costoInsumos - comisionMonto;
    const margenHora = duracion > 0 ? Math.round(margenBruto / (duracion / 60)) : 0;
    return {
      servicio_id: row.servicio_id,
      nombre: row.nombre,
      categoria,
      precio,
      duracion_min: duracion,
      costo_insumos_estimado: costoInsumos,
      comision_pct: comisionPct,
      margen_bruto: margenBruto,
      margen_hora: margenHora,
      citas_periodo: citas,
      ingresos_periodo: ingresos,
      ranking_rentabilidad: 0, // se llena después
    };
  });

  // Rankear por margen_hora
  servicios.sort((a, b) => b.margen_hora - a.margen_hora);
  servicios.forEach((s, i) => s.ranking_rentabilidad = i + 1);

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    servicios,
    top_5_rentables: servicios.slice(0, 5).map(s => ({ nombre: s.nombre, margen_hora: s.margen_hora, citas: s.citas_periodo })),
    bottom_5_rentables: servicios.slice(-5).reverse().map(s => ({ nombre: s.nombre, margen_hora: s.margen_hora, citas: s.citas_periodo })),
  };
}

/* ============================================================
 * 8. getGapAnalysis — Huecos >2h en agenda, días/horas baja ocupación
 * ============================================================ */
/**
 * @returns {Promise<Object>}
 *   {
 *     periodo: {...},
 *     huecos: [{fecha, hora_inicio, hora_fin, duracion_horas, profesional_id, profesional_nombre}],
 *     resumen: {total_huecos, horas_perdidas, ingreso_estimado_perdido_cop},
 *     por_dia: [{fecha, huecos_count, horas_libres, ocupacion_pct}],
 *     recomendaciones: [{tipo, descripcion, impacto_estimado_cop}]
 *   }
 */
async function getGapAnalysis(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Citas completadas/confirmadas ordenadas por profesional y fecha
  const citasRes = await client.query(
    `SELECT
       b.id::text AS cita_id,
       b.provider_id,
       COALESCE(NULLIF(up.nombre, ''), up.email) AS profesional,
       DATE(b.scheduled_at AT TIME ZONE 'America/Bogota') AS fecha,
       EXTRACT(HOUR FROM b.scheduled_at AT TIME ZONE 'America/Bogota')::int AS hora_inicio,
       COALESCE(s.duration_minutes, 60) AS duracion_min
     FROM bookings b
     LEFT JOIN services s ON s.id = b.service_id
     LEFT JOIN usuarios up ON up.id = b.provider_id
    WHERE b.salon_id = $1
      AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
      AND b.estado::text IN ('CONFIRMADA','COMPLETADA','EN_CURSO')
      AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
    ORDER BY b.provider_id, b.scheduled_at`,
    [salonId, inicio, fin]
  );

  // 2) Detectar huecos >2h por profesional por día
  const huecos = [];
  let currentPro = null;
  let currentFecha = null;
  let lastEnd = null;

  for (const row of citasRes.rows) {
    const proId = row.provider_id;
    const fecha = row.fecha;
    const inicioH = Number(row.hora_inicio);
    const duracion = Number(row.duracion_min);
    const finH = inicioH + Math.ceil(duracion / 60);

    if (proId !== currentPro || fecha !== currentFecha) {
      // Cambio de profesional o día - reset
      currentPro = proId;
      currentFecha = fecha;
      lastEnd = null;
    }
    if (lastEnd !== null && inicioH - lastEnd >= 2) {
      huecos.push({
        fecha,
        hora_inicio: lastEnd,
        hora_fin: inicioH,
        duracion_horas: inicioH - lastEnd,
        profesional_id: proId,
        profesional_nombre: row.profesional,
      });
    }
    lastEnd = finH;
  }

  // 3) Resumen por día
  const porDiaMap = new Map();
  for (const h of huecos) {
    if (!porDiaMap.has(h.fecha)) porDiaMap.set(h.fecha, { huecos_count: 0, horas_libres: 0 });
    const d = porDiaMap.get(h.fecha);
    d.huecos_count++;
    d.horas_libres += h.duracion_horas;
  }
  const porDia = Array.from(porDiaMap.entries()).map(([fecha, v]) => ({
    fecha,
    huecos_count: v.huecos_count,
    horas_libres: v.horas_libres,
    ocupacion_pct: 0, // placeholder
  }));

  const totalHuecos = huecos.length;
  const horasPerdidas = huecos.reduce((s, h) => s + h.duracion_horas, 0);
  const ticketPromedio = 80000; // estimado
  const ingresoPerdido = horasPerdidas * ticketPromedio;

  // 4) Recomendaciones
  const recomendaciones = [];
  if (horasPerdidas > 10) {
    recomendaciones.push({ tipo: 'promo_horas_valle', descripcion: 'Crear promo 20% dto en horas con más huecos', impacto_estimado_cop: Math.round(ingresoPerdido * 0.3) });
  }
  if (huecos.some(h => h.duracion_horas >= 4)) {
    recomendaciones.push({ tipo: 'bloquear_agenda', descripcion: 'Bloquear citas largas solo en horarios pico', impacto_estimado_cop: Math.round(ingresoPerdido * 0.2) });
  }

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    huecos: huecos.slice(0, 50),
    resumen: { total_huecos: totalHuecos, horas_perdidas: horasPerdidas, ingreso_estimado_perdido_cop: ingresoPerdido },
    por_dia: porDia,
    recomendaciones,
  };
}

/* ============================================================
 * 9. getCrossSellMetrics — Attach rate retail x servicio, x profesional
 * ============================================================ */
/**
 * @returns {Promise<Object>}
 *   {
 *     periodo: {...},
 *     por_servicio: [{servicio, citas, citas_con_retail, attach_pct, ticket_promedio_con_retail, ticket_promedio_sin_retail}],
 *     por_profesional: [{profesional, citas, citas_con_retail, attach_pct, ingreso_retail_total}],
 *     resumen: {attach_global_pct, ingreso_retail_total, ticket_uplift_pct}
 *   }
 */
async function getCrossSellMetrics(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Por servicio
  const svcRes = await client.query(
    `SELECT
       s.name AS servicio,
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))::int AS total_citas,
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))
         FILTER (WHERE (b.productos_adicionales->>'has_retail')::boolean = true)::int AS citas_con_retail,
       COALESCE(AVG(b.valor_bruto) FILTER (WHERE (b.productos_adicionales->>'has_retail')::boolean = true), 0)::numeric AS ticket_con_retail,
       COALESCE(AVG(b.valor_bruto) FILTER (WHERE (b.productos_adicionales->>'has_retail')::boolean <> true), 0)::numeric AS ticket_sin_retail
     FROM bookings b
     LEFT JOIN services s ON s.id = b.service_id
    WHERE b.salon_id = $1
      AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
      AND b.estado::text = 'COMPLETADA'
      AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
    GROUP BY s.name
    HAVING COUNT(*) >= 3
    ORDER BY total_citas DESC`,
    [salonId, inicio, fin]
  );

  const porServicio = (svcRes.rows || []).map(r => ({
    servicio: r.servicio,
    citas: Number(r.total_citas),
    citas_con_retail: Number(r.citas_con_retail),
    attach_pct: Number(r.total_citas) > 0 ? Number((Number(r.citas_con_retail) / Number(r.total_citas) * 100).toFixed(1)) : 0,
    ticket_promedio_con_retail: Math.round(Number(r.ticket_con_retail) || 0),
    ticket_promedio_sin_retail: Math.round(Number(r.ticket_sin_retail) || 0),
  }));

  // 2) Por profesional
  const proRes = await client.query(
    `SELECT
       COALESCE(NULLIF(up.nombre, ''), up.email) AS profesional,
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))::int AS total_citas,
       COUNT(DISTINCT COALESCE(b.productos_adicionales->>'primary_booking_id', b.id::text))
         FILTER (WHERE (b.productos_adicionales->>'has_retail')::boolean = true)::int AS citas_con_retail,
       COALESCE(SUM(cm.monto) FILTER (WHERE cm.tipo = 'INGRESO' AND cm.concepto = 'PRODUCTO'), 0)::numeric AS ingreso_retail
     FROM bookings b
     LEFT JOIN usuarios up ON up.id = b.provider_id
     LEFT JOIN caja_movimientos cm ON cm.constancia_ref = b.id::text
    WHERE b.salon_id = $1
      AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
      AND b.estado::text = 'COMPLETADA'
      AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
    GROUP BY up.id, up.nombre, up.email
    ORDER BY total_citas DESC`,
    [salonId, inicio, fin]
  );

  const porProfesional = (proRes.rows || []).map(r => ({
    profesional: r.profesional,
    citas: Number(r.total_citas),
    citas_con_retail: Number(r.citas_con_retail),
    attach_pct: Number(r.total_citas) > 0 ? Number((Number(r.citas_con_retail) / Number(r.total_citas) * 100).toFixed(1)) : 0,
    ingreso_retail_total: Math.round(Number(r.ingreso_retail) || 0),
  }));

  // 3) Resumen global
  const totalCitas = porServicio.reduce((s, x) => s + x.citas, 0);
  const totalConRetail = porServicio.reduce((s, x) => s + x.citas_con_retail, 0);
  const attachGlobal = totalCitas > 0 ? Number((totalConRetail / totalCitas * 100).toFixed(1)) : 0;
  const ingresoRetailTotal = porProfesional.reduce((s, x) => s + x.ingreso_retail_total, 0);
  const avgTicketCon = porServicio.length > 0 ? Math.round(porServicio.reduce((s, x) => s + x.ticket_promedio_con_retail, 0) / porServicio.length) : 0;
  const avgTicketSin = porServicio.length > 0 ? Math.round(porServicio.reduce((s, x) => s + x.ticket_promedio_sin_retail, 0) / porServicio.length) : 0;
  const uplift = avgTicketSin > 0 ? Number(((avgTicketCon - avgTicketSin) / avgTicketSin * 100).toFixed(1)) : 0;

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    por_servicio: porServicio,
    por_profesional: porProfesional,
    resumen: { attach_global_pct: attachGlobal, ingreso_retail_total: ingresoRetailTotal, ticket_uplift_pct: uplift },
  };
}

/* ============================================================
 * 10. getMarketBenchmarks — Placeholder para comparativa sector
 * ============================================================ */
function calcularPercentiles(valores) {
  const sorted = valores.filter(v => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return { p25: 0, p50: 0, p75: 0 };
  const pct = (p) => {
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return Math.round(sorted[lo]);
    return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo));
  };
  return { p25: pct(0.25), p50: pct(0.5), p75: pct(0.75) };
}

async function getMarketBenchmarks(client, salonId, tenantId, rango) {
  const { inicio, fin } = limites(rango);

  // 1) Ciudad del salón actual
  const salonRes = await client.query(
    `SELECT COALESCE(NULLIF(TRIM(ciudad), ''), '') AS ciudad FROM salones WHERE id = $1`,
    [salonId]
  );
  const ciudadRaw = (salonRes.rows[0] && salonRes.rows[0].ciudad) || '';
  const ciudadNorm = ciudadRaw.toLowerCase();

  // 2) Métricas agregadas por salón comparable (sin exponer IDs individuales en la respuesta)
  const metricasRes = await client.query(
    `SELECT
       s.id AS ref_id,
       COUNT(b.id)::int AS citas,
       COALESCE(SUM(b.valor_bruto), 0)::numeric AS ingresos,
       COALESCE(SUM(COALESCE(sv.duration_minutes, 60)), 0)::numeric AS minutos
     FROM salones s
     LEFT JOIN bookings b ON b.salon_id = s.id
       AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
       AND b.estado::text = 'COMPLETADA'
       AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'
     LEFT JOIN services sv ON sv.id = b.service_id
    WHERE ($1 = '' OR LOWER(TRIM(COALESCE(s.ciudad, ''))) = $1)
    GROUP BY s.id`,
    [ciudadNorm, inicio, fin]
  );

  const salonesGrupo = metricasRes.rows || [];
  if (salonesGrupo.length < 5) {
    return {
      periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
      disponible: false,
      ciudad: ciudadRaw || 'General',
      total_salones: salonesGrupo.length,
      mensaje: 'Aún no hay suficientes salones comparables en tu ciudad',
    };
  }

  const tickets = [];
  const ingresosHora = [];
  const citasArr = [];
  for (const r of salonesGrupo) {
    const citas = Number(r.citas) || 0;
    const ing = Number(r.ingresos) || 0;
    const horas = (Number(r.minutos) || 0) / 60;
    citasArr.push(citas);
    if (citas > 0) tickets.push(ing / citas);
    if (horas > 0) ingresosHora.push(ing / horas);
  }

  // 3) Top 5 servicios por nombre en el grupo
  const topSvcRes = await client.query(
    `SELECT sv.name AS servicio, COUNT(*)::int AS citas
       FROM bookings b
       JOIN salones s ON s.id = b.salon_id
       JOIN services sv ON sv.id = b.service_id
      WHERE ($1 = '' OR LOWER(TRIM(COALESCE(s.ciudad, ''))) = $1)
        AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
        AND b.estado::text = 'COMPLETADA'
      GROUP BY sv.name
      ORDER BY citas DESC
      LIMIT 5`,
    [ciudadNorm, inicio, fin]
  );

  return {
    periodo: { desde: rango.desde, hasta: rango.hasta, etiqueta: rango.etiqueta },
    disponible: true,
    ciudad: ciudadRaw || 'General',
    total_salones: salonesGrupo.length,
    percentiles: {
      ticket_medio: calcularPercentiles(tickets),
      ingreso_hora: calcularPercentiles(ingresosHora),
      citas_periodo: calcularPercentiles(citasArr),
    },
    servicios_top: (topSvcRes.rows || []).map(r => ({
      servicio: r.servicio,
      citas: Number(r.citas) || 0,
    })),
  };
}

/* ============================================================
 * 11. getDashboardKpis — KPIs ejecutivos con comparación real
 * ============================================================ */
async function getDashboardKpis(client, salonId, tenantId, rango) {
  const hoyRango = rango || rangoDe('hoy');
  const ayerRango = rangoDe('ayer');
  const semanaPasadaRango = rangoDe('semana_pasada');

  const [hoy, ayer, semPasada, ocupSemana, ocupSemPasada, retencion] = await Promise.all([
    getRevenueBreakdown(client, salonId, tenantId, hoyRango),
    getRevenueBreakdown(client, salonId, tenantId, ayerRango),
    getRevenueBreakdown(client, salonId, tenantId, semanaPasadaRango),
    getOccupancyHeatmap(client, salonId, tenantId, rangoDe('semana'), 1).catch(() => null),
    getOccupancyHeatmap(client, salonId, tenantId, semanaPasadaRango, 1).catch(() => null),
    getClientRetention(client, salonId, tenantId, rangoDe('mes')).catch(() => null),
  ]);

  const { inicio: hoyIni, fin: hoyFin } = limites(hoyRango);
  const { inicio: ayerIni, fin: ayerFin } = limites(ayerRango);

  const [citasHoyRes, citasAyerRes] = await Promise.all([
    client.query(
      `SELECT COUNT(*)::int AS citas
         FROM bookings b
        WHERE b.salon_id = $1
          AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
          AND b.estado::text = 'COMPLETADA'
          AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'`,
      [salonId, hoyIni, hoyFin]
    ),
    client.query(
      `SELECT COUNT(*)::int AS citas
         FROM bookings b
        WHERE b.salon_id = $1
          AND b.scheduled_at >= $2 AND b.scheduled_at <= $3
          AND b.estado::text = 'COMPLETADA'
          AND COALESCE(b.productos_adicionales->>'is_primary', 'true') <> 'false'`,
      [salonId, ayerIni, ayerFin]
    ),
  ]);

  const citasHoy = Number((citasHoyRes.rows[0] || {}).citas) || 0;
  const citasAyer = Number((citasAyerRes.rows[0] || {}).citas) || 0;

  function calcDelta(actual, anterior) {
    if (!anterior || anterior <= 0) return { deltaPct: null, trend: null };
    const pct = Number((((actual - anterior) / anterior) * 100).toFixed(1));
    return { deltaPct: pct, trend: pct > 0 ? 'up' : (pct < 0 ? 'down' : 'flat') };
  }

  const ingDelta = calcDelta(hoy.totales.ingresos, ayer.totales.ingresos);
  const citasDelta = calcDelta(citasHoy, citasAyer);
  const ticketDelta = calcDelta(hoy.totales.ticketMedio, semPasada.totales.ticketMedio);

  const ocupacionPct = Number(ocupSemana?.resumen?.ocupacion_global_pct) || 0;
  const ocupacionPrevPct = Number(ocupSemPasada?.resumen?.ocupacion_global_pct) || 0;
  const ocupacionDelta = calcDelta(ocupacionPct, ocupacionPrevPct);
  const retornoPct = Number(retencion?.funnel?.conversion_pct) || 0;

  return {
    periodo: hoy.periodo,
    kpis: [
      {
        key: 'ingresos',
        label: 'Ingresos Hoy',
        value: hoy.totales.ingresos,
        deltaPct: ingDelta.deltaPct,
        deltaLabel: ingDelta.deltaPct !== null ? 'vs ayer' : null,
        trend: ingDelta.trend,
      },
      {
        key: 'citas',
        label: 'Citas Hoy',
        value: citasHoy,
        deltaPct: citasDelta.deltaPct,
        deltaLabel: citasDelta.deltaPct !== null ? 'vs ayer' : null,
        trend: citasDelta.trend,
      },
      {
        key: 'ticket',
        label: 'Ticket Promedio',
        value: hoy.totales.ticketMedio,
        deltaPct: ticketDelta.deltaPct,
        deltaLabel: ticketDelta.deltaPct !== null ? 'vs semana' : null,
        trend: ticketDelta.trend,
      },
      {
        key: 'neto',
        label: 'Neto Caja',
        value: hoy.totales.neto,
        deltaPct: null,
        deltaLabel: null,
        trend: hoy.totales.neto > 0 ? 'up' : (hoy.totales.neto < 0 ? 'down' : null),
      },
      {
        key: 'ocupacion',
        label: '% Sillas llenas',
        value: ocupacionPct,
        unit: '%',
        deltaPct: ocupacionDelta.deltaPct,
        deltaLabel: ocupacionDelta.deltaPct !== null ? 'vs sem. pasada' : null,
        trend: ocupacionDelta.trend,
      },
      {
        key: 'retorno',
        label: '% Vuelven 30d',
        value: retornoPct,
        unit: '%',
        deltaPct: null,
        deltaLabel: null,
        trend: retornoPct > 0 ? 'up' : null,
      },
    ],
  };
}

/* ============================================================
 * Export: runAsSystem wrappers para todas las queries
 * ============================================================ */
async function runGetRevenueBreakdown(salonId, tenantId, periodo = 'hoy') {
  const rango = rangoDe(periodo);
  return runAsSystem({ pool, systemPool }, async (client) => {
    const ctxRes = await client.query(
      `SELECT s.id, s.business_profile_id, bp.tenant_id
         FROM salones s
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE s.id = $1`,
      [salonId]
    );
    const ctx = ctxRes.rows[0];
    if (!ctx || ctx.tenant_id !== tenantId) {
      throw new Error('Salón no encontrado o tenant mismatch');
    }
    return getRevenueBreakdown(client, salonId, tenantId, rango);
  });
}

async function runAnalyticsQuery(fn, salonId, tenantId, periodo = 'hoy', extraParams = {}) {
  const rango = rangoDe(periodo);
  return runAsSystem({ pool, systemPool }, async (client) => {
    const ctxRes = await client.query(
      `SELECT s.id, s.business_profile_id, bp.tenant_id
         FROM salones s
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE s.id = $1`,
      [salonId]
    );
    const ctx = ctxRes.rows[0];
    if (!ctx || ctx.tenant_id !== tenantId) {
      throw new Error('Salón no encontrado o tenant mismatch');
    }
    return fn(client, salonId, tenantId, rango, extraParams);
  });
}

module.exports = {
  // Helpers
  partesColombia,
  ymd,
  rangoDe,
  limites,
  cop,
  // Queries
  getRevenueBreakdown,
  runGetRevenueBreakdown,
  getOccupancyHeatmap,
  getStaffPerformance,
  getClientRetention,
  getInventoryHealth,
  getCashFlow,
  getServiceProfitability,
  getGapAnalysis,
  getCrossSellMetrics,
  getMarketBenchmarks,
  getDashboardKpis,
  // Run wrappers
  runGetRevenueBreakdown,
  runGetOccupancyHeatmap: (s, t, p) => runAnalyticsQuery(getOccupancyHeatmap, s, t, p),
  runGetStaffPerformance: (s, t, p) => runAnalyticsQuery(getStaffPerformance, s, t, p),
  runGetClientRetention: (s, t, p) => runAnalyticsQuery(getClientRetention, s, t, p),
  runGetInventoryHealth: (s, t, p) => runAnalyticsQuery(getInventoryHealth, s, t, p),
  runGetCashFlow: (s, t, p) => runAnalyticsQuery(getCashFlow, s, t, p),
  runGetServiceProfitability: (s, t, p) => runAnalyticsQuery(getServiceProfitability, s, t, p),
  runGetGapAnalysis: (s, t, p) => runAnalyticsQuery(getGapAnalysis, s, t, p),
  runGetCrossSellMetrics: (s, t, p) => runAnalyticsQuery(getCrossSellMetrics, s, t, p),
  runGetMarketBenchmarks: (s, t, p) => runAnalyticsQuery(getMarketBenchmarks, s, t, p),
  runGetDashboardKpis: (s, t, p) => runAnalyticsQuery(getDashboardKpis, s, t, p || 'hoy'),
};