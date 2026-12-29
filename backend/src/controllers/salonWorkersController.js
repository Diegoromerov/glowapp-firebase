// backend/src/controllers/salonWorkersController.js
//
// Trabajadores del salón: comisión por trabajador, periodo de liquidación,
// adelantos (vouchers) y liquidaciones (pago al trabajador → egreso en Caja).
//
// Reglas acordadas:
//  · "Valor trabajado" = movimientos de Caja INGRESO/SERVICIO con booking_id
//    del salón, atribuidos al trabajador (`persona_id` = worker_id), del periodo.
//  · Comisión = bruto × comision_porcentaje / 100 (NULL = 100%).
//  · Adelantos: voucher pendiente que se descuenta en la liquidación. El único
//    egreso de caja es el pago final (neto). NO se registra caja al crear el
//    adelanto (decisión: lo técnicamente más sencillo).
//  · Al pagar la liquidación: GASTO en caja_movimientos con concepto NOMINA
//    (EMPLEADO / dueño-admin) o COMISION (PRESTADOR_INDEPENDIENTE).
//  · Un movimiento de caja se liquida una sola vez (uq_payout_item_mov).
//  · El trabajador solo ve su propia agenda y sus propias ganancias.

'use strict';

const crypto = require('crypto');
const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const { nuevaConstancia } = require('./cajaController');

const METODOS = new Set(['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'OTRO']);
const PERIODOS = new Set(['SEMANA', 'QUINCENA', 'MES']);
const ROLES_TRABAJADOR = new Set(['EMPLEADO', 'PRESTADOR_INDEPENDIENTE']);
const WORKER_TYPES_TRABAJADOR = new Set(['EMPLEADO', 'PRESTADOR_SERVICIO']);

function enteroPositivo(valor) {
  const texto = String(valor ?? '').trim();
  if (!/^\d+$/.test(texto)) return null;
  const n = Number(texto);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function money(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function subRolDe(row) {
  const sub = String(row?.sub_rol || '').trim().toUpperCase();
  if (sub) return sub;
  switch (String(row?.role || '').toUpperCase()) {
    case 'OWNER': return 'DUEÑO';
    case 'ADMIN': return 'ADMINISTRADOR';
    case 'MANAGER': return 'RECEPCIONISTA';
    case 'VIEWER': return 'VIEWER';
    default: return 'EMPLEADO';
  }
}

function esTrabajadorEfectivo(row) {
  const sub = subRolDe(row);
  if (ROLES_TRABAJADOR.has(sub)) return true;
  if (row?.recibe_pagos === true) return true;
  // Dueño/administrador que además tiene perfil de trabajador (prestador o
  // empleado) en `usuarios.worker_type`; queda incluido con el selector.
  const wt = String(row?.worker_type || '').trim().toUpperCase();
  if (sub === 'DUEÑO' || sub === 'ADMINISTRADOR') return WORKER_TYPES_TRABAJADOR.has(wt);
  return false;
}

/** Dueño/admin también puede liquidarse/pedir adelanto: se maneja como trabajador. */
function puedeRecibirPagos(row) {
  const sub = subRolDe(row);
  if (sub === 'DUEÑO' || sub === 'ADMINISTRADOR') return true;
  return esTrabajadorEfectivo(row);
}

/** Fecha (UTC desplazado a Colombia, UTC-5) para cortes de periodo. */
function hoyColombia(now = new Date()) {
  const co = new Date(now.getTime() - 5 * 3600 * 1000);
  return { y: co.getUTCFullYear(), m: co.getUTCMonth(), d: co.getUTCDate(), diaSemana: co.getUTCDay() };
}

function ymd(date) {
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

/** Rango de fechas (YYYY-MM-DD inclusive) del periodo que corresponde a `tipo`. */
function periodoActual(tipo, now = new Date()) {
  const tipoNorm = PERIODOS.has(String(tipo || '').toUpperCase()) ? String(tipo).toUpperCase() : 'QUINCENA';
  const { y, m, d, diaSemana } = hoyColombia(now);

  if (tipoNorm === 'SEMANA') {
    // Semana lunes → domingo.
    const offset = (diaSemana + 6) % 7;
    const inicio = new Date(Date.UTC(y, m, d - offset));
    const fin = new Date(Date.UTC(y, m, d - offset + 6));
    return { tipo: tipoNorm, desde: ymd(inicio), hasta: ymd(fin) };
  }
  if (tipoNorm === 'MES') {
    const inicio = new Date(Date.UTC(y, m, 1));
    const fin = new Date(Date.UTC(y, m + 1, 0));
    return { tipo: tipoNorm, desde: ymd(inicio), hasta: ymd(fin) };
  }
  // QUINCENA: 1-15 y 16-fin de mes.
  if (d <= 15) {
    return { tipo: tipoNorm, desde: ymd(new Date(Date.UTC(y, m, 1))), hasta: ymd(new Date(Date.UTC(y, m, 15))) };
  }
  return { tipo: tipoNorm, desde: ymd(new Date(Date.UTC(y, m, 16))), hasta: ymd(new Date(Date.UTC(y, m + 1, 0))) };
}

function rangoTimestamps(desde, hasta) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(desde) || !re.test(hasta)) return null;
  return {
    inicio: `${desde}T00:00:00.000-05:00`,
    fin: `${hasta}T23:59:59.999-05:00`,
  };
}

function nuevoVoucher(prefijo, salonId) {
  const d = new Date();
  const ymdHoy = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const sufijo = crypto.randomBytes(2).toString('hex').toUpperCase().padEnd(4, '0');
  return `${prefijo}-${salonId}-${ymdHoy}-${sufijo}`;
}

function crearSalonWorkersController(deps = {}) {
  const dbPool = deps.pool || pool;
  const sysPool = deps.systemPool || systemPool;
  const conSistema = deps.runAsSystem
    || ((fn) => runAsSystem({ pool: dbPool, systemPool: sysPool }, fn));

  async function contextoSalon(client, salonId) {
    const r = await client.query(
      `SELECT s.id, s.business_profile_id, bp.tenant_id, COALESCE(bp.periodo_liquidacion, 'QUINCENA') AS periodo_liquidacion
         FROM salones s
         LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE s.id = $1`,
      [salonId]
    );
    return r.rows[0] || null;
  }

  async function membresiaDe(client, businessProfileId, workerId) {
    const r = await client.query(
      `SELECT m.user_id, m.role, m.sub_rol, m.comision_porcentaje, m.recibe_pagos, u.worker_type
         FROM memberships m
         LEFT JOIN usuarios u ON u.id = m.user_id
        WHERE m.business_profile_id = $1 AND m.user_id = $2 AND m.status = 'ACTIVE'
        LIMIT 1`,
      [businessProfileId, workerId]
    );
    return r.rows[0] || null;
  }

  // ── Configuración ─────────────────────────────────────────────────────────

  /** GET /api/salon/:salonId/workers/config */
  async function getConfig(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido' });

      const result = await conSistema(async (client) => {
        const ctx = await contextoSalon(client, salonId);
        if (!ctx) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };
        const r = await client.query(
          `SELECT m.user_id, COALESCE(NULLIF(u.nombre, ''), u.email) AS nombre, u.email, u.worker_type,
                  m.role, m.sub_rol, m.comision_porcentaje, m.recibe_pagos, m.status
             FROM memberships m
             LEFT JOIN usuarios u ON u.id = m.user_id
            WHERE m.business_profile_id = $1 AND m.status = 'ACTIVE'
            ORDER BY m.user_id`,
          [ctx.business_profile_id]
        );
        const workers = r.rows.map((row) => ({
          user_id: Number(row.user_id),
          nombre: row.nombre || 'Trabajador',
          email: row.email || null,
          worker_type: row.worker_type || null,
          rol: row.role,
          sub_rol: subRolDe(row),
          comision_porcentaje: row.comision_porcentaje === null ? null : Number(row.comision_porcentaje),
          recibe_pagos: row.recibe_pagos === true,
          es_trabajador: esTrabajadorEfectivo(row),
        }));
        return {
          status: 200,
          body: { success: true, periodo: ctx.periodo_liquidacion, workers },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR getWorkerConfig:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo leer la configuración de trabajadores.' });
    }
  }

  /** PUT /api/salon/:salonId/workers/:workerId/config */
  async function updateWorkerConfig(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const workerId = enteroPositivo(req.params.workerId ?? req.body?.worker_id);
      if (!salonId || !workerId) {
        return res.status(400).json({ success: false, error: 'salon_id o worker_id inválido.' });
      }
      const body = req.body || {};
      const tieneComision = Object.prototype.hasOwnProperty.call(body, 'comision_porcentaje');
      const tieneRecibe = Object.prototype.hasOwnProperty.call(body, 'recibe_pagos');

      let comision = null;
      if (tieneComision && body.comision_porcentaje !== null && body.comision_porcentaje !== '') {
        comision = Number(body.comision_porcentaje);
        if (!Number.isFinite(comision) || comision < 0 || comision > 100) {
          return res.status(400).json({ success: false, error: 'comision_porcentaje debe estar entre 0 y 100.' });
        }
      }

      const result = await conSistema(async (client) => {
        const ctx = await contextoSalon(client, salonId);
        if (!ctx) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };
        const m = await membresiaDe(client, ctx.business_profile_id, workerId);
        if (!m) return { status: 404, body: { success: false, error: 'El trabajador no es miembro activo del salón.' } };

        const sets = [];
        const params = [];
        let i = 1;
        if (tieneComision) { sets.push(`comision_porcentaje = $${i++}`); params.push(comision); }
        if (tieneRecibe) { sets.push(`recibe_pagos = $${i++}`); params.push(body.recibe_pagos === true); }
        if (!sets.length) {
          return { status: 400, body: { success: false, error: 'Nada que actualizar.' } };
        }
        params.push(ctx.business_profile_id, workerId);
        const upd = await client.query(
          `UPDATE memberships SET ${sets.join(', ')}
            WHERE business_profile_id = $${i++} AND user_id = $${i} AND status = 'ACTIVE'
            RETURNING user_id, role, sub_rol, comision_porcentaje, recibe_pagos`,
          params
        );
        const row = upd.rows[0];
        return {
          status: 200,
          body: {
            success: true,
            worker: {
              user_id: Number(row.user_id),
              sub_rol: subRolDe(row),
              comision_porcentaje: row.comision_porcentaje === null ? null : Number(row.comision_porcentaje),
              recibe_pagos: row.recibe_pagos === true,
            },
          },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR updateWorkerConfig:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo actualizar la configuración del trabajador.' });
    }
  }

  /** PUT /api/salon/:salonId/workers/payout-period */
  async function updatePayoutPeriod(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const periodo = String(req.body?.periodo || '').trim().toUpperCase();
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
      if (!PERIODOS.has(periodo)) {
        return res.status(400).json({ success: false, error: 'periodo debe ser SEMANA, QUINCENA o MES.' });
      }
      const result = await conSistema(async (client) => {
        const ctx = await contextoSalon(client, salonId);
        if (!ctx) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };
        await client.query(
          `UPDATE business_profiles SET periodo_liquidacion = $1 WHERE id = $2`,
          [periodo, ctx.business_profile_id]
        );
        return { status: 200, body: { success: true, periodo } };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR updatePayoutPeriod:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo guardar la periodicidad.' });
    }
  }

  // ── Liquidaciones ─────────────────────────────────────────────────────────

  const SQL_BRUTO = `
    SELECT COUNT(*)::int AS n, COALESCE(SUM(m.monto), 0)::numeric AS bruto
      FROM caja_movimientos m
     WHERE m.salon_id = $1
       AND m.persona_id = $2
       AND m.tipo = 'INGRESO'
       AND m.concepto = 'SERVICIO'
       AND m.booking_id IS NOT NULL
       AND m.fecha_movimiento >= $3
       AND m.fecha_movimiento <= $4
       AND NOT EXISTS (
         SELECT 1 FROM salon_worker_payout_items i WHERE i.caja_movimiento_id = m.id
       )
  `;

  /** GET /api/salon/:salonId/workers/liquidaciones?desde&hasta */
  async function getLiquidaciones(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });

      const result = await conSistema(async (client) => {
        const ctx = await contextoSalon(client, salonId);
        if (!ctx) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };

        let rango;
        if (req.query?.desde || req.query?.hasta) {
          rango = rangoTimestamps(String(req.query.desde || ''), String(req.query.hasta || ''));
          if (!rango) return { status: 400, body: { success: false, error: 'Rango de fechas inválido.' } };
          rango = {
            tipo: ctx.periodo_liquidacion,
            desde: String(req.query.desde),
            hasta: String(req.query.hasta),
            inicio: rango.inicio,
            fin: rango.fin,
          };
        } else {
          const p = periodoActual(ctx.periodo_liquidacion);
          const t = rangoTimestamps(p.desde, p.hasta);
          rango = { ...p, ...t };
        }

        const miembros = await client.query(
          `SELECT m.user_id, COALESCE(NULLIF(u.nombre, ''), u.email) AS nombre, u.worker_type,
                  m.role, m.sub_rol, m.comision_porcentaje, m.recibe_pagos
             FROM memberships m
             LEFT JOIN usuarios u ON u.id = m.user_id
            WHERE m.business_profile_id = $1 AND m.status = 'ACTIVE'
            ORDER BY m.user_id`,
          [ctx.business_profile_id]
        );

        const workers = [];
        for (const row of miembros.rows) {
          const workerId = Number(row.user_id);

          // Si el periodo ya fue liquidado (pago PAGADA), devolver las cifras
          // reales de esa liquidación; si no, los movimientos quedan excluidos
          // del cálculo de "por liquidar" y todo saldría en 0.
          // Liquidaciones del periodo: puede haber varias si hubo complementos
          // (servicios cobrados después del cierre). Se suman todas.
          const liqRes = await client.query(
            `SELECT COUNT(*)::int AS liquidaciones,
                    COALESCE(SUM(p.monto_bruto), 0)::numeric AS monto_bruto,
                    (ARRAY_AGG(p.comision_porcentaje ORDER BY p.pagado_en DESC, p.id DESC))[1] AS comision_porcentaje,
                    COALESCE(SUM(p.monto_comision), 0)::numeric AS monto_comision,
                    COALESCE(SUM(p.monto_adelantos), 0)::numeric AS monto_adelantos,
                    COALESCE(SUM(p.monto_neto), 0)::numeric AS monto_neto,
                    (SELECT COUNT(*)::int FROM salon_worker_payout_items i
                      WHERE i.payout_id IN (SELECT id FROM salon_worker_payouts
                                             WHERE salon_id = $1 AND worker_id = $2 AND estado = 'PAGADA'
                                               AND periodo_desde = $3::date AND periodo_hasta = $4::date)) AS servicios
               FROM salon_worker_payouts p
              WHERE p.salon_id = $1 AND p.worker_id = $2 AND p.estado = 'PAGADA'
                AND p.periodo_desde = $3::date AND p.periodo_hasta = $4::date`,
            [salonId, workerId, rango.desde, rango.hasta]
          );
          const liqRow = liqRes.rows[0] || null;
          const liq = liqRow && Number(liqRow.liquidaciones || 0) > 0 ? liqRow : null;

          const brutoRes = await client.query(SQL_BRUTO, [salonId, workerId, rango.inicio, rango.fin]);
          const advRes = await client.query(
            `SELECT COALESCE(SUM(monto), 0)::numeric AS total
               FROM salon_worker_advances
              WHERE salon_id = $1 AND worker_id = $2 AND estado = 'PENDIENTE_DESCUENTO'`,
            [salonId, workerId]
          );

          const pct = liq
            ? Number(liq.comision_porcentaje)
            : (row.comision_porcentaje === null ? 100 : Number(row.comision_porcentaje));

          let servicios = Number(brutoRes.rows[0]?.n || 0);
          let bruto = money(brutoRes.rows[0]?.bruto);
          const adelantosPendientes = money(advRes.rows[0]?.total);
          // Pendientes reales del periodo (servicios cobrados aún sin liquidar,
          // incluso si el periodo ya tuvo una liquidación cerrada → complemento).
          const pctPendiente = row.comision_porcentaje === null ? 100 : Number(row.comision_porcentaje);
          const pendientesServicios = Number(brutoRes.rows[0]?.n || 0);
          const pendientesBruto = money(brutoRes.rows[0]?.bruto);
          const pendientesComision = money((pendientesBruto * pctPendiente) / 100);
          const pendientesAdelantos = money(Math.min(adelantosPendientes, pendientesComision));
          const pendientesNeto = money(pendientesComision - pendientesAdelantos);
          let comision = money((bruto * pct) / 100);
          let aplicables = money(Math.min(adelantosPendientes, comision));
          let neto = money(comision - aplicables);
          let yaLiquidado = false;

          if (liq) {
            yaLiquidado = true;
            servicios = Number(liq.servicios || 0);
            bruto = money(liq.monto_bruto);
            comision = money(liq.monto_comision);
            aplicables = money(liq.monto_adelantos);
            neto = money(liq.monto_neto);
          }

          // Se incluye si está configurado como trabajador (rol/selector) o si
          // tiene actividad que liquidar (servicios pagados en caja, adelantos
          // pendientes o una liquidación del periodo). Así el dueño que también
          // presta servicios aparece aunque no haya activado 'recibe pagos'.
          const tieneActividad = yaLiquidado || bruto > 0 || servicios > 0
            || pendientesServicios > 0
            || adelantosPendientes > 0 || aplicables > 0;
          if (!esTrabajadorEfectivo(row) && !tieneActividad) continue;

          workers.push({
            user_id: workerId,
            nombre: row.nombre || 'Trabajador',
            sub_rol: subRolDe(row),
            comision_porcentaje: pct,
            comision_configurada: row.comision_porcentaje !== null,
            servicios,
            bruto,
            comision,
            adelantos_pendientes: adelantosPendientes,
            adelantos_aplicables: aplicables,
            neto,
            ya_liquidado: yaLiquidado,
            pendientes: {
              servicios: pendientesServicios,
              bruto: pendientesBruto,
              comision: pendientesComision,
              adelantos_aplicables: pendientesAdelantos,
              neto: pendientesNeto,
            },
            tiene_pendientes: pendientesServicios > 0,
          });
        }

        const totales = workers.reduce(
          (acc, w) => ({
            bruto: money(acc.bruto + w.bruto),
            comision: money(acc.comision + w.comision),
            adelantos: money(acc.adelantos + w.adelantos_aplicables),
            neto: money(acc.neto + w.neto),
          }),
          { bruto: 0, comision: 0, adelantos: 0, neto: 0 }
        );
        const totalesPendientes = workers.reduce(
          (acc, w) => ({
            servicios: acc.servicios + Number(w.pendientes?.servicios || 0),
            bruto: money(acc.bruto + Number(w.pendientes?.bruto || 0)),
            comision: money(acc.comision + Number(w.pendientes?.comision || 0)),
            neto: money(acc.neto + Number(w.pendientes?.neto || 0)),
          }),
          { servicios: 0, bruto: 0, comision: 0, neto: 0 }
        );

        return {
          status: 200,
          body: {
            success: true,
            periodo: { tipo: rango.tipo, desde: rango.desde, hasta: rango.hasta },
            workers,
            totales,
            totales_pendientes: totalesPendientes,
          },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR getLiquidaciones:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudieron calcular las liquidaciones.' });
    }
  }

  /** POST /api/salon/:salonId/workers/:workerId/payouts */
  async function createPayout(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const workerId = enteroPositivo(req.params.workerId ?? req.body?.worker_id);
      if (!salonId || !workerId) {
        return res.status(400).json({ success: false, error: 'salon_id o worker_id inválido.' });
      }
      const body = req.body || {};
      const metodoPago = String(body.metodo_pago || 'EFECTIVO').trim().toUpperCase();
      if (!METODOS.has(metodoPago)) {
        return res.status(400).json({ success: false, error: 'metodo_pago no válido.' });
      }

      const result = await conSistema(async (client) => {
        const ctx = await contextoSalon(client, salonId);
        if (!ctx) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };
        const m = await membresiaDe(client, ctx.business_profile_id, workerId);
        if (!m) return { status: 404, body: { success: false, error: 'El trabajador no es miembro activo del salón.' } };
        if (!puedeRecibirPagos(m)) {
          return { status: 403, body: { success: false, error: 'El miembro no está configurado para recibir pagos como trabajador.' } };
        }

        await client.query(
          'SELECT pg_advisory_xact_lock(hashtext($1))',
          [`worker-payout:${salonId}:${workerId}`]
        );

        let rango;
        if (body.periodo_desde || body.periodo_hasta) {
          rango = rangoTimestamps(String(body.periodo_desde || ''), String(body.periodo_hasta || ''));
          if (!rango) return { status: 400, body: { success: false, error: 'Rango de fechas inválido.' } };
          rango = { tipo: ctx.periodo_liquidacion, desde: String(body.periodo_desde), hasta: String(body.periodo_hasta), ...rango };
        } else {
          const p = periodoActual(ctx.periodo_liquidacion);
          rango = { ...p, ...rangoTimestamps(p.desde, p.hasta) };
        }

        // El periodo puede liquidarse en varios pagos: si ya hubo cierre y
        // después entraron servicios cobrados, se permite un complemento con
        // los movimientos aún sin liquidar.
        const prevRes = await client.query(
          `SELECT COUNT(*)::int AS n FROM salon_worker_payouts
            WHERE salon_id = $1 AND worker_id = $2 AND estado = 'PAGADA'
              AND periodo_desde = $3::date AND periodo_hasta = $4::date`,
          [salonId, workerId, rango.desde, rango.hasta]
        );
        const pagosPrevios = Number(prevRes.rows[0]?.n || 0);

        const movRes = await client.query(
          `SELECT m.id, m.monto
             FROM caja_movimientos m
            WHERE m.salon_id = $1
              AND m.persona_id = $2
              AND m.tipo = 'INGRESO'
              AND m.concepto = 'SERVICIO'
              AND m.booking_id IS NOT NULL
              AND m.fecha_movimiento >= $3
              AND m.fecha_movimiento <= $4
              AND NOT EXISTS (SELECT 1 FROM salon_worker_payout_items i WHERE i.caja_movimiento_id = m.id)
            ORDER BY m.fecha_movimiento ASC
            FOR UPDATE OF m`,
          [salonId, workerId, rango.inicio, rango.fin]
        );
        if (!movRes.rows.length) {
          return { status: 409, body: { success: false, code: 'NO_SERVICES', error: 'No hay servicios por liquidar en este periodo.' } };
        }

        const bruto = money(movRes.rows.reduce((s, r) => s + Number(r.monto), 0));
        const pct = m.comision_porcentaje === null ? 100 : Number(m.comision_porcentaje);
        const comision = money((bruto * pct) / 100);

        const advRes = await client.query(
          `SELECT id, monto
             FROM salon_worker_advances
            WHERE salon_id = $1 AND worker_id = $2 AND estado = 'PENDIENTE_DESCUENTO'
            ORDER BY creado_en ASC, id ASC
            FOR UPDATE`,
          [salonId, workerId]
        );
        const aplicados = [];
        let restante = comision;
        for (const adv of advRes.rows) {
          const montoAdv = Number(adv.monto);
          if (montoAdv <= restante) {
            aplicados.push({ id: adv.id, monto: montoAdv });
            restante = money(restante - montoAdv);
          }
        }
        const totalAdelantos = money(aplicados.reduce((s, a) => s + a.monto, 0));
        const neto = money(comision - totalAdelantos);
        if (neto <= 0) {
          return {
            status: 409,
            body: {
              success: false,
              code: 'NET_ZERO',
              error: 'Los adelantos cubren o superan la comisión del periodo; anula o ajusta un adelanto antes de liquidar.',
            },
          };
        }

        const sub = subRolDe(m);
        const concepto = sub === 'PRESTADOR_INDEPENDIENTE' ? 'COMISION' : 'NOMINA';
        const voucher = nuevoVoucher('LP', salonId);
        const idempotencyKey = body.idempotency_key
          ? String(body.idempotency_key).trim().slice(0, 100)
          : (pagosPrevios === 0
            ? `payout-${salonId}-${workerId}-${rango.desde}-${rango.hasta}`
            : `payout-${salonId}-${workerId}-${rango.desde}-${rango.hasta}-m${movRes.rows[0].id}`);
        const yaMismo = await client.query(
          `SELECT id, voucher_ref, pagado_en FROM salon_worker_payouts
            WHERE salon_id = $1 AND worker_id = $2 AND idempotency_key = $3 LIMIT 1`,
          [salonId, workerId, idempotencyKey]
        );
        if (yaMismo.rows.length) {
          return {
            status: 200,
            body: {
              success: true,
              idempotente: true,
              payout: {
                id: yaMismo.rows[0].id,
                voucher_ref: yaMismo.rows[0].voucher_ref,
                pagado_en: yaMismo.rows[0].pagado_en,
              },
            },
          };
        }

        const descripcionCaja = pagosPrevios > 0
          ? `Complemento liquidación ${voucher} (${rango.desde} a ${rango.hasta})`
          : `Pago a trabajador liquidación ${voucher} (${rango.desde} a ${rango.hasta})`;

        const payoutRes = await client.query(
          `INSERT INTO salon_worker_payouts
             (tenant_id, salon_id, worker_id, periodo_tipo, periodo_desde, periodo_hasta,
              monto_bruto, comision_porcentaje, monto_comision, monto_adelantos, monto_neto,
              concepto_caja, metodo_pago, voucher_ref, estado, pagado_por, descripcion, idempotency_key)
           VALUES ($1,$2,$3,$4,$5::date,$6::date,$7,$8,$9,$10,$11,$12,$13,$14,'PAGADA',$15,$16,$17)
           RETURNING id, voucher_ref, pagado_en`,
          [
            ctx.tenant_id, salonId, workerId, rango.tipo, rango.desde, rango.hasta,
            bruto, pct, comision, totalAdelantos, neto,
            concepto, metodoPago, voucher, req.user.id,
            body.descripcion ? String(body.descripcion).slice(0, 500) : descripcionCaja, idempotencyKey,
          ]
        );
        const payout = payoutRes.rows[0];

        for (const mov of movRes.rows) {
          const montoServicio = money(mov.monto);
          const montoComision = money((montoServicio * pct) / 100);
          await client.query(
            `INSERT INTO salon_worker_payout_items (payout_id, caja_movimiento_id, monto_servicio, monto_comision)
             VALUES ($1, $2, $3, $4)`,
            [payout.id, mov.id, montoServicio, montoComision]
          );
        }
        for (const adv of aplicados) {
          await client.query(
            `INSERT INTO salon_worker_advance_items (payout_id, advance_id, monto) VALUES ($1, $2, $3)`,
            [payout.id, adv.id, adv.monto]
          );
          await client.query(
            `UPDATE salon_worker_advances SET estado = 'DESCONTADO', payout_id = $1 WHERE id = $2`,
            [payout.id, adv.id]
          );
        }

        const movCaja = await client.query(
          `INSERT INTO caja_movimientos
             (tenant_id, salon_id, tipo, concepto, descripcion, monto, metodo_pago,
              persona_id, booking_id, constancia_ref, registrado_por, idempotency_key)
           VALUES ($1,$2,'GASTO',$3,$4,$5,$6,$7,NULL,$8,$9,$10)
           ON CONFLICT (tenant_id, salon_id, idempotency_key)
             WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING id, tipo, concepto, monto, metodo_pago, constancia_ref`,
          [
            ctx.tenant_id, salonId, concepto, descripcionCaja, neto, metodoPago,
            workerId, nuevaConstancia(salonId), req.user.id, `worker-payout-${payout.id}`,
          ]
        );
        if (movCaja.rows[0]) {
          await client.query(
            `UPDATE salon_worker_payouts SET caja_movimiento_id = $1 WHERE id = $2`,
            [movCaja.rows[0].id, payout.id]
          );
        }

        return {
          status: 201,
          body: {
            success: true,
            payout: {
              id: payout.id,
              voucher_ref: payout.voucher_ref,
              pagado_en: payout.pagado_en,
              worker_id: workerId,
              periodo: { tipo: rango.tipo, desde: rango.desde, hasta: rango.hasta },
              monto_bruto: bruto,
              comision_porcentaje: pct,
              monto_comision: comision,
              monto_adelantos: totalAdelantos,
              monto_neto: neto,
              complemento: pagosPrevios > 0,
              concepto_caja: concepto,
              metodo_pago: metodoPago,
              servicios: movRes.rows.length,
              adelantos_aplicados: aplicados.length,
            },
          },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      if (error && error.code === '23505') {
        return res.status(409).json({ success: false, code: 'DUPLICATE', error: 'La liquidación ya existe (operación repetida).' });
      }
      console.error('❌ ERROR createPayout:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo registrar la liquidación.' });
    }
  }

  // ── Adelantos (vouchers) ─────────────────────────────────────────────────

  /** POST /api/salon/:salonId/workers/:workerId/advances */
  async function createAdvance(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const workerId = enteroPositivo(req.params.workerId ?? req.body?.worker_id);
      if (!salonId || !workerId) {
        return res.status(400).json({ success: false, error: 'salon_id o worker_id inválido.' });
      }
      const body = req.body || {};
      const monto = money(body.monto);
      if (!Number.isFinite(monto) || monto <= 0) {
        return res.status(400).json({ success: false, error: 'monto debe ser mayor que cero.' });
      }
      const metodo = String(body.metodo_pago || 'EFECTIVO').trim().toUpperCase();
      if (!METODOS.has(metodo)) {
        return res.status(400).json({ success: false, error: 'metodo_pago no válido.' });
      }

      const result = await conSistema(async (client) => {
        const ctx = await contextoSalon(client, salonId);
        if (!ctx) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };
        const m = await membresiaDe(client, ctx.business_profile_id, workerId);
        if (!m) return { status: 404, body: { success: false, error: 'El trabajador no es miembro activo del salón.' } };
        if (!puedeRecibirPagos(m)) {
          return { status: 403, body: { success: false, error: 'El miembro no está configurado para recibir pagos como trabajador.' } };
        }
        const voucher = nuevoVoucher('AD', salonId);
        const idem = body.idempotency_key ? String(body.idempotency_key).trim().slice(0, 100) : null;
        const ins = await client.query(
          `INSERT INTO salon_worker_advances
             (tenant_id, salon_id, worker_id, monto, descripcion, metodo_pago, voucher_ref, creado_por, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (tenant_id, salon_id, idempotency_key)
             WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING id, voucher_ref, monto, descripcion, estado, creado_en`,
          [ctx.tenant_id, salonId, workerId, monto, body.descripcion ? String(body.descripcion).slice(0, 500) : null,
            metodo, voucher, req.user.id, idem]
        );
        if (!ins.rows.length) {
          const prev = await client.query(
            `SELECT id, voucher_ref, monto, descripcion, estado, creado_en
               FROM salon_worker_advances
              WHERE tenant_id = $1 AND salon_id = $2 AND idempotency_key = $3 LIMIT 1`,
            [ctx.tenant_id, salonId, idem]
          );
          return { status: 200, body: { success: true, repetido: true, advance: { ...prev.rows[0], monto: Number(prev.rows[0].monto) } } };
        }
        return { status: 201, body: { success: true, advance: { ...ins.rows[0], monto: Number(ins.rows[0].monto) } } };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR createAdvance:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo registrar el adelanto.' });
    }
  }

  /** GET /api/salon/:salonId/workers/:workerId/advances */
  async function listAdvances(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const workerId = enteroPositivo(req.params.workerId ?? req.query?.worker_id);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });

      const result = await conSistema(async (client) => {
        const params = [salonId];
        let where = 'WHERE a.salon_id = $1';
        if (workerId) { params.push(workerId); where += ` AND a.worker_id = $${params.length}`; }
        const r = await client.query(
          `SELECT a.id, a.worker_id, COALESCE(NULLIF(u.nombre, ''), u.email) AS worker_nombre,
                  a.monto, a.descripcion, a.metodo_pago, a.voucher_ref, a.estado, a.payout_id,
                  a.creado_en, a.anulado_en
             FROM salon_worker_advances a
             LEFT JOIN usuarios u ON u.id = a.worker_id
             ${where}
            ORDER BY a.creado_en DESC
            LIMIT 200`,
          params
        );
        return {
          status: 200,
          body: {
            success: true,
            advances: r.rows.map((row) => ({ ...row, monto: Number(row.monto) })),
          },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR listAdvances:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudieron leer los adelantos.' });
    }
  }

  /** PATCH /api/salon/:salonId/workers/advances/:advanceId/anular */
  async function annulAdvance(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      const advanceId = enteroPositivo(req.params.advanceId);
      if (!salonId || !advanceId) {
        return res.status(400).json({ success: false, error: 'salon_id o advanceId inválido.' });
      }
      const result = await conSistema(async (client) => {
        const r = await client.query(
          `UPDATE salon_worker_advances
              SET estado = 'ANULADO', anulado_por = $1, anulado_en = NOW()
            WHERE id = $2 AND salon_id = $3 AND estado = 'PENDIENTE_DESCUENTO'
            RETURNING id, estado`,
          [req.user.id, advanceId, salonId]
        );
        if (!r.rows.length) {
          return { status: 409, body: { success: false, error: 'El adelanto no existe o ya fue descontado/anulado.' } };
        }
        return { status: 200, body: { success: true, advance: r.rows[0] } };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR annulAdvance:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo anular el adelanto.' });
    }
  }

  // ── Vista del trabajador (solo lo propio) ────────────────────────────────

  /** GET /api/salon/:salonId/me/agenda */
  async function myAgenda(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
      const userId = req.user.id;
      const rows = await runAsSystem({ pool: dbPool, systemPool: sysPool }, (client) => client.query(
        `SELECT b.id, b.booking_number, b.scheduled_at, b.estado AS status, b.payment_status, b.payment_mode,
                b.valor_bruto AS total_amount, b.service_address,
                s.name AS service_name, s.price, s.duration_minutes,
                u.nombre AS client_name, u.phone AS client_phone
           FROM bookings b
           JOIN services s ON s.id = b.service_id
           JOIN usuarios u ON u.id = b.client_id
          WHERE b.provider_id = $1 AND b.salon_id = $2
          ORDER BY b.scheduled_at ASC`,
        [userId, salonId]
      ));
      const data = rows.rows.map((row) => ({
        id: row.id,
        booking_number: row.booking_number,
        scheduled_at: row.scheduled_at ? new Date(row.scheduled_at).toISOString() : null,
        status: row.status,
        payment_status: row.payment_status || null,
        payment_mode: row.payment_mode || 'GATEWAY',
        finalizada: row.payment_status === 'paid',
        total_amount: Number(row.total_amount) || 0,
        service_address: row.service_address || '',
        service_name: row.service_name,
        price: Number(row.price) || 0,
        duration_minutes: Number(row.duration_minutes) || 0,
        client_name: row.client_name,
        client_phone: row.client_phone,
      }));
      return res.json({ success: true, count: data.length, data });
    } catch (error) {
      console.error('❌ ERROR myAgenda:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudo cargar tu agenda.' });
    }
  }

  /** GET /api/salon/:salonId/me/earnings */
  async function myEarnings(req, res) {
    try {
      const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
      if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
      const userId = req.user.id;

      const result = await conSistema(async (client) => {
        const ctx = await contextoSalon(client, salonId);
        if (!ctx) return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };
        const m = await membresiaDe(client, ctx.business_profile_id, userId);
        const pct = m && m.comision_porcentaje !== null ? Number(m.comision_porcentaje) : 100;

        const p = periodoActual(ctx.periodo_liquidacion);
        const rango = rangoTimestamps(p.desde, p.hasta);

        const movRes = await client.query(
          `SELECT m.id, m.monto, m.metodo_pago, m.fecha_movimiento, m.constancia_ref, m.booking_id,
                  s.name AS service_name, u.nombre AS client_name, b.scheduled_at,
                  (i.caja_movimiento_id IS NOT NULL) AS liquidado,
                  p.voucher_ref AS payout_voucher, p.pagado_en
             FROM caja_movimientos m
             LEFT JOIN bookings b ON b.id = m.booking_id
             LEFT JOIN services s ON s.id = b.service_id
             LEFT JOIN usuarios u ON u.id = b.client_id
             LEFT JOIN salon_worker_payout_items i ON i.caja_movimiento_id = m.id
             LEFT JOIN salon_worker_payouts p ON p.id = i.payout_id
            WHERE m.salon_id = $1 AND m.persona_id = $2
              AND m.tipo = 'INGRESO' AND m.concepto = 'SERVICIO' AND m.booking_id IS NOT NULL
            ORDER BY m.fecha_movimiento DESC
            LIMIT 200`,
          [salonId, userId]
        );

        const advRes = await client.query(
          `SELECT id, monto, descripcion, metodo_pago, voucher_ref, estado, creado_en
             FROM salon_worker_advances
            WHERE salon_id = $1 AND worker_id = $2
            ORDER BY creado_en DESC LIMIT 100`,
          [salonId, userId]
        );

        const payoutRes = await client.query(
          `SELECT id, periodo_tipo, periodo_desde, periodo_hasta, monto_bruto, comision_porcentaje,
                  monto_comision, monto_adelantos, monto_neto, concepto_caja, metodo_pago,
                  voucher_ref, estado, pagado_en
             FROM salon_worker_payouts
            WHERE salon_id = $1 AND worker_id = $2
            ORDER BY pagado_en DESC LIMIT 100`,
          [salonId, userId]
        );

        const periodoRes = await client.query(SQL_BRUTO, [salonId, userId, rango.inicio, rango.fin]);
        const brutoPeriodo = money(periodoRes.rows[0]?.bruto);
        const comisionPeriodo = money((brutoPeriodo * pct) / 100);

        return {
          status: 200,
          body: {
            success: true,
            comision_porcentaje: pct,
            periodo: { tipo: p.tipo, desde: p.desde, hasta: p.hasta },
            periodo_actual: {
              bruto: brutoPeriodo,
              comision: comisionPeriodo,
              servicios: Number(periodoRes.rows[0]?.n || 0),
            },
            servicios: movRes.rows.map((row) => ({
              id: row.id,
              fecha: row.fecha_movimiento,
              monto: Number(row.monto),
              metodo_pago: row.metodo_pago,
              constancia_ref: row.constancia_ref,
              booking_id: row.booking_id,
              service_name: row.service_name,
              client_name: row.client_name,
              scheduled_at: row.scheduled_at,
              liquidado: row.liquidado === true,
              payout_voucher: row.payout_voucher || null,
              pagado_en: row.pagado_en || null,
            })),
            advances: advRes.rows.map((row) => ({ ...row, monto: Number(row.monto) })),
            payouts: payoutRes.rows.map((row) => ({
              ...row,
              monto_bruto: Number(row.monto_bruto),
              comision_porcentaje: Number(row.comision_porcentaje),
              monto_comision: Number(row.monto_comision),
              monto_adelantos: Number(row.monto_adelantos),
              monto_neto: Number(row.monto_neto),
            })),
          },
        };
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR myEarnings:', error.message);
      return res.status(500).json({ success: false, error: 'No se pudieron cargar tus ganancias.' });
    }
  }

  return {
    getConfig,
    updateWorkerConfig,
    updatePayoutPeriod,
    getLiquidaciones,
    createPayout,
    createAdvance,
    listAdvances,
    annulAdvance,
    myAgenda,
    myEarnings,
  };
}

module.exports = { ...crearSalonWorkersController(), crearSalonWorkersController, periodoActual, rangoTimestamps, nuevoVoucher };
