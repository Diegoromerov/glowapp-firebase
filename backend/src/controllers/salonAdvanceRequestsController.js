// backend/src/controllers/salonAdvanceRequestsController.js
//
// Fase 3 · T3 — Solicitudes de adelanto del trabajador con aprobación (D8.3).
//
//   Trabajadora (cualquier miembro activo del salón):
//     POST  /api/salon/:salonId/me/advance-requests            { monto, motivo, idempotency_key }
//     GET   /api/salon/:salonId/me/advance-requests
//     PATCH /api/salon/:salonId/me/advance-requests/:requestId/withdraw
//   Dueño / administrador:
//     GET   /api/salon/:salonId/advance-requests?estado=SOLICITADO
//     PATCH /api/salon/:salonId/advance-requests/:requestId/resolve  { decision: 'APROBAR'|'RECHAZAR', nota? }
//
// Reglas:
//  · Tope = devengado neto del periodo actual (bruto de caja de sus servicios
//    del periodo × comision_porcentaje/100) − adelantos pendientes de
//    descuento − solicitud pendiente. No se puede pedir más que el cupo.
//  · Una sola solicitud SOLICITADO por (salon_id, worker_id).
//  · Solo se aprueba el monto pedido: al aprobar se crea `salon_worker_advances`
//    (PENDIENTE_DESCUENTO) por ese monto y se enlaza. Si se acuerda otro monto,
//    se rechaza y la trabajadora crea una nueva.

'use strict';

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const { periodoActual, rangoTimestamps, nuevoVoucher } = require('./salonWorkersController');
const salonNotifications = require('../services/salonNotificationsService');

const ROLES_ADMIN = new Set(['DUEÑO', 'ADMINISTRADOR']);
const ESTADOS = new Set(['SOLICITADO', 'APROBADO', 'RECHAZADO', 'RETIRADO']);
const TOPE_MONTO = 1_000_000_000;

function enteroPositivo(valor) {
  const texto = String(valor ?? '').trim();
  if (!/^\d+$/.test(texto)) return null;
  const n = Number(texto);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function money(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function conSistema(fn) {
  return runAsSystem({ pool, systemPool }, fn);
}

function subRolDe(req) {
  return String((req.salonMembership && req.salonMembership.sub_rol) || '').trim().toUpperCase();
}

function esAdmin(req) {
  return ROLES_ADMIN.has(subRolDe(req));
}

function mapearSolicitud(row) {
  if (!row) return null;
  return { ...row, monto: Number(row.monto) };
}

function mapearAdelanto(row) {
  if (!row) return null;
  return { ...row, monto: Number(row.monto) };
}

async function contextoSalon(client, salonId) {
  const r = await client.query(
    `SELECT s.id, s.business_profile_id, bp.tenant_id,
            COALESCE(bp.periodo_liquidacion, 'QUINCENA') AS periodo_liquidacion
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

/**
 * Devengado del periodo actual para el trabajador y su cupo de adelanto.
 * @returns {{periodo, bruto_periodo, comision_porcentaje, devengado_neto, adelantos_pendientes, cupo}}
 */
async function resumenCupo(client, { salonId, ctx, workerId, membership }) {
  const pct = membership && membership.comision_porcentaje !== null && membership.comision_porcentaje !== undefined
    ? Number(membership.comision_porcentaje)
    : 100;
  const p = periodoActual(ctx.periodo_liquidacion);
  const rango = rangoTimestamps(p.desde, p.hasta);

  const brutoRes = await client.query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(m.monto), 0)::numeric AS bruto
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
        )`,
    [salonId, workerId, rango.inicio, rango.fin]
  );
  const bruto = money(brutoRes.rows[0]?.bruto);
  const neto = money((bruto * pct) / 100);

  const advRes = await client.query(
    `SELECT COALESCE(SUM(monto), 0)::numeric AS total
       FROM salon_worker_advances
      WHERE salon_id = $1 AND worker_id = $2 AND estado = 'PENDIENTE_DESCUENTO'`,
    [salonId, workerId]
  );
  const adelantosPendientes = money(advRes.rows[0]?.total);

  const cupo = money(Math.max(0, neto - adelantosPendientes));
  return {
    periodo: { tipo: p.tipo, desde: p.desde, hasta: p.hasta },
    bruto_periodo: bruto,
    comision_porcentaje: pct,
    devengado_neto: neto,
    adelantos_pendientes: adelantosPendientes,
    cupo,
  };
}

// ── Trabajadora ──────────────────────────────────────────────────────────────

/** POST /api/salon/:salonId/me/advance-requests */
async function createMyAdvanceRequest(req, res) {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    const workerId = enteroPositivo(req.user && req.user.id);
    if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
    if (!workerId) return res.status(401).json({ success: false, error: 'Usuario no autenticado.' });

    const body = req.body || {};
    const monto = money(body.monto);
    if (!Number.isFinite(monto) || monto <= 0 || monto > TOPE_MONTO) {
      return res.status(400).json({ success: false, code: 'ADVANCE_AMOUNT_INVALID', error: 'monto debe ser mayor que cero.' });
    }
    const motivo = String(body.motivo ?? '').trim();
    if (!motivo) {
      return res.status(400).json({ success: false, code: 'ADVANCE_REASON_REQUIRED', error: 'Cuéntanos el motivo del adelanto.' });
    }
    if (motivo.length > 500) {
      return res.status(400).json({ success: false, code: 'ADVANCE_REASON_TOO_LONG', error: 'El motivo admite máximo 500 caracteres.' });
    }
    const idem = String(body.idempotency_key ?? '').trim();
    if (!idem || idem.length > 100) {
      return res.status(400).json({
        success: false,
        code: 'ADVANCE_IDEMPOTENCY_REQUIRED',
        error: 'Envía idempotency_key (máx. 100 caracteres) para evitar solicitudes duplicadas.',
      });
    }

    let notifCtx = null;
    const result = await conSistema(async (client) => {
      const ctx = await contextoSalon(client, salonId);
      if (!ctx || !ctx.tenant_id) {
        return { status: 404, body: { success: false, code: 'SALON_NOT_FOUND', error: 'Salón no encontrado.' } };
      }
      notifCtx = ctx;
      const membership = await membresiaDe(client, ctx.business_profile_id, workerId);
      if (!membership) {
        return {
          status: 403,
          body: { success: false, code: 'NOT_SALON_MEMBER', error: 'No perteneces a este salón o tu membresía no está activa.' },
        };
      }

      const pendRes = await client.query(
        `SELECT id, monto, creado_en
           FROM salon_worker_advance_requests
          WHERE salon_id = $1 AND worker_id = $2 AND estado = 'SOLICITADO'
          LIMIT 1`,
        [salonId, workerId]
      );
      const pendiente = pendRes.rows[0] || null;
      if (pendiente) {
        return {
          status: 409,
          body: {
            success: false,
            code: 'ADVANCE_REQUEST_PENDING',
            error: 'Ya tienes una solicitud de adelanto pendiente en este salón.',
            solicitud_id: pendiente.id,
          },
        };
      }

      const cupoInfo = await resumenCupo(client, { salonId, ctx, workerId, membership });
      if (monto > cupoInfo.cupo) {
        return {
          status: 400,
          body: {
            success: false,
            code: 'ADVANCE_EXCEEDS_EARNINGS',
            error: `El monto supera tu cupo disponible (${cupoInfo.cupo}). Devengado del periodo: ${cupoInfo.devengado_neto}; adelantos pendientes: ${cupoInfo.adelantos_pendientes}.`,
            cupo: cupoInfo.cupo,
            devengado_neto: cupoInfo.devengado_neto,
            adelantos_pendientes: cupoInfo.adelantos_pendientes,
            periodo: cupoInfo.periodo,
          },
        };
      }

      let ins;
      try {
        ins = await client.query(
          `INSERT INTO salon_worker_advance_requests
             (tenant_id, salon_id, worker_id, monto, motivo, idempotency_key)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (tenant_id, salon_id, worker_id, idempotency_key)
             WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING id, tenant_id, salon_id, worker_id, monto, motivo, estado, creado_en`,
          [ctx.tenant_id, salonId, workerId, monto, motivo, idem]
        );
      } catch (err) {
        if (err && err.code === '23505') {
          return {
            status: 409,
            body: { success: false, code: 'ADVANCE_REQUEST_PENDING', error: 'Ya tienes una solicitud de adelanto pendiente en este salón.' },
          };
        }
        throw err;
      }

      if (!ins.rows.length) {
        const prev = await client.query(
          `SELECT id, tenant_id, salon_id, worker_id, monto, motivo, estado, creado_en
             FROM salon_worker_advance_requests
            WHERE tenant_id = $1 AND salon_id = $2 AND worker_id = $3 AND idempotency_key = $4
            LIMIT 1`,
          [ctx.tenant_id, salonId, workerId, idem]
        );
        return {
          status: 200,
          body: { success: true, repetido: true, request: mapearSolicitud(prev.rows[0]), cupo: cupoInfo.cupo },
        };
      }

      return {
        status: 201,
        body: {
          success: true,
          request: mapearSolicitud(ins.rows[0]),
          cupo: cupoInfo.cupo,
          devengado_neto: cupoInfo.devengado_neto,
          periodo: cupoInfo.periodo,
        },
      };
    });

    // Fase 4 · D10.2: aviso al dueño/admin (best-effort, no bloquea la respuesta).
    if (result.status === 201 && result.body && result.body.success && notifCtx) {
      try {
        await salonNotifications.notificarAdelanto({
        evento: 'solicitado',
        salonId,
        businessProfileId: notifCtx.business_profile_id,
        workerId,
        monto,
        motivo,
        actorId: req.user.id,
        requestId: result.body.request && result.body.request.id,
      });
      } catch (_) { /* aviso best-effort */ }
    }

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('❌ ERROR createMyAdvanceRequest:', error.message);
    return res.status(500).json({ success: false, error: 'No se pudo crear la solicitud de adelanto.' });
  }
}

/** GET /api/salon/:salonId/me/advance-requests */
async function listMyAdvanceRequests(req, res) {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    const workerId = enteroPositivo(req.user && req.user.id);
    if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
    if (!workerId) return res.status(401).json({ success: false, error: 'Usuario no autenticado.' });

    const result = await conSistema(async (client) => {
      const ctx = await contextoSalon(client, salonId);
      if (!ctx) return { status: 404, body: { success: false, code: 'SALON_NOT_FOUND', error: 'Salón no encontrado.' } };
      const membership = await membresiaDe(client, ctx.business_profile_id, workerId);
      if (!membership) {
        return { status: 403, body: { success: false, code: 'NOT_SALON_MEMBER', error: 'No perteneces a este salón o tu membresía no está activa.' } };
      }
      const cupoInfo = await resumenCupo(client, { salonId, ctx, workerId, membership });
      const r = await client.query(
        `SELECT r.id, r.monto, r.motivo, r.estado, r.creado_en, r.resuelto_en,
                r.nota_resolucion, r.advance_id,
                COALESCE(NULLIF(ru.nombre, ''), ru.email) AS resuelto_por_nombre
           FROM salon_worker_advance_requests r
           LEFT JOIN usuarios ru ON ru.id = r.resuelto_por
          WHERE r.salon_id = $1 AND r.worker_id = $2
          ORDER BY r.creado_en DESC
          LIMIT 100`,
        [salonId, workerId]
      );
      return {
        status: 200,
        body: {
          success: true,
          cupo: cupoInfo.cupo,
          devengado_neto: cupoInfo.devengado_neto,
          adelantos_pendientes: cupoInfo.adelantos_pendientes,
          periodo: cupoInfo.periodo,
          requests: r.rows.map(mapearSolicitud),
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('❌ ERROR listMyAdvanceRequests:', error.message);
    return res.status(500).json({ success: false, error: 'No se pudieron cargar tus solicitudes de adelanto.' });
  }
}

/** PATCH /api/salon/:salonId/me/advance-requests/:requestId/withdraw */
async function withdrawMyAdvanceRequest(req, res) {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    const workerId = enteroPositivo(req.user && req.user.id);
    const requestId = enteroPositivo(req.params.requestId ?? req.params.id);
    if (!salonId || !requestId) return res.status(400).json({ success: false, error: 'Identificadores inválidos.' });
    if (!workerId) return res.status(401).json({ success: false, error: 'Usuario no autenticado.' });

    let notifCtx = null;
    const result = await conSistema(async (client) => {
      notifCtx = await contextoSalon(client, salonId);
      const upd = await client.query(
        `UPDATE salon_worker_advance_requests
            SET estado = 'RETIRADO', resuelto_por = $4, resuelto_en = NOW()
          WHERE id = $1 AND salon_id = $2 AND worker_id = $3 AND estado = 'SOLICITADO'
          RETURNING id, monto, motivo, estado, creado_en, resuelto_en`,
        [requestId, salonId, workerId, workerId]
      );
      if (upd.rows.length) {
        return { status: 200, body: { success: true, request: mapearSolicitud(upd.rows[0]) } };
      }
      const cur = await client.query(
        `SELECT id, monto, motivo, estado, creado_en, resuelto_en
           FROM salon_worker_advance_requests
          WHERE id = $1 AND salon_id = $2 AND worker_id = $3`,
        [requestId, salonId, workerId]
      );
      if (!cur.rows.length) {
        return { status: 404, body: { success: false, code: 'ADVANCE_REQUEST_NOT_FOUND', error: 'Solicitud no encontrada.' } };
      }
      return {
        status: 409,
        body: {
          success: false,
          code: 'ADVANCE_REQUEST_NOT_PENDING',
          error: `La solicitud ya no está pendiente (estado: ${cur.rows[0].estado}).`,
          estado: cur.rows[0].estado,
          request: mapearSolicitud(cur.rows[0]),
        },
      };
    });

    if (result.status === 200 && result.body && result.body.success && notifCtx) {
      try {
        await salonNotifications.notificarAdelanto({
        evento: 'retirado',
        salonId,
        businessProfileId: notifCtx.business_profile_id,
        workerId,
        monto: result.body.request && result.body.request.monto,
        actorId: req.user.id,
        requestId: result.body.request && result.body.request.id,
      });
      } catch (_) { /* aviso best-effort */ }
    }

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('❌ ERROR withdrawMyAdvanceRequest:', error.message);
    return res.status(500).json({ success: false, error: 'No se pudo retirar la solicitud.' });
  }
}

// ── Dueño / administrador ────────────────────────────────────────────────────

/** GET /api/salon/:salonId/advance-requests?estado=SOLICITADO */
async function listAdvanceRequests(req, res) {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    if (!salonId) return res.status(400).json({ success: false, error: 'salon_id inválido.' });
    if (!esAdmin(req)) {
      return res.status(403).json({ success: false, code: 'FORBIDDEN_ROLE', error: 'Solo el dueño o administrador puede ver las solicitudes de adelanto.' });
    }
    const estadoRaw = req.query && req.query.estado !== undefined ? String(req.query.estado).trim().toUpperCase() : '';
    if (estadoRaw && !ESTADOS.has(estadoRaw)) {
      return res.status(400).json({ success: false, code: 'ADVANCE_STATE_INVALID', error: 'estado no válido.', validos: [...ESTADOS] });
    }

    const result = await conSistema(async (client) => {
      const params = [salonId];
      let filtro = '';
      if (estadoRaw) { params.push(estadoRaw); filtro = ` AND r.estado = $${params.length}`; }
      const r = await client.query(
        `SELECT r.id, r.salon_id, r.worker_id, r.monto, r.motivo, r.estado, r.creado_en,
                r.resuelto_por, r.resuelto_en, r.nota_resolucion, r.advance_id,
                COALESCE(NULLIF(u.nombre, ''), u.email) AS worker_nombre,
                COALESCE(NULLIF(ru.nombre, ''), ru.email) AS resuelto_por_nombre
           FROM salon_worker_advance_requests r
           LEFT JOIN usuarios u ON u.id = r.worker_id
           LEFT JOIN usuarios ru ON ru.id = r.resuelto_por
          WHERE r.salon_id = $1${filtro}
          ORDER BY (r.estado = 'SOLICITADO') DESC, r.creado_en DESC
          LIMIT 200`,
        params
      );
      return { status: 200, body: { success: true, requests: r.rows.map(mapearSolicitud) } };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('❌ ERROR listAdvanceRequests:', error.message);
    return res.status(500).json({ success: false, error: 'No se pudieron cargar las solicitudes de adelanto.' });
  }
}

/** PATCH /api/salon/:salonId/advance-requests/:requestId/resolve */
async function resolveAdvanceRequest(req, res) {
  try {
    const salonId = enteroPositivo(req.salonId ?? req.params.salonId);
    const requestId = enteroPositivo(req.params.requestId ?? req.params.id);
    if (!salonId || !requestId) return res.status(400).json({ success: false, error: 'Identificadores inválidos.' });
    if (!esAdmin(req)) {
      return res.status(403).json({ success: false, code: 'FORBIDDEN_ROLE', error: 'Solo el dueño o administrador puede resolver solicitudes de adelanto.' });
    }
    const body = req.body || {};
    const decisionRaw = String(body.decision ?? '').trim().toUpperCase();
    const decision = ['APROBAR', 'APROBADO'].includes(decisionRaw)
      ? 'APROBAR'
      : (['RECHAZAR', 'RECHAZADO'].includes(decisionRaw) ? 'RECHAZAR' : null);
    if (!decision) {
      return res.status(400).json({ success: false, code: 'ADVANCE_DECISION_INVALID', error: 'decision debe ser APROBAR o RECHAZAR.' });
    }
    const nota = body.nota !== undefined && body.nota !== null ? String(body.nota).trim().slice(0, 500) : null;

    let notifCtx = null;
    let notifSolicitud = null;
    const result = await conSistema(async (client) => {
      const ctx = await contextoSalon(client, salonId);
      if (!ctx || !ctx.tenant_id) {
        return { status: 404, body: { success: false, code: 'SALON_NOT_FOUND', error: 'Salón no encontrado.' } };
      }
      notifCtx = ctx;
      const reqRes = await client.query(
        `SELECT id, tenant_id, salon_id, worker_id, monto, motivo, estado, advance_id, creado_en
           FROM salon_worker_advance_requests
          WHERE id = $1 AND salon_id = $2
          FOR UPDATE`,
        [requestId, salonId]
      );
      const solicitud = reqRes.rows[0];
      notifSolicitud = solicitud || null;
      if (!solicitud) {
        return { status: 404, body: { success: false, code: 'ADVANCE_REQUEST_NOT_FOUND', error: 'Solicitud no encontrada.' } };
      }
      if (solicitud.estado !== 'SOLICITADO') {
        return {
          status: 409,
          body: {
            success: false,
            code: 'ADVANCE_REQUEST_NOT_PENDING',
            error: `La solicitud ya fue resuelta (estado: ${solicitud.estado}).`,
            estado: solicitud.estado,
            request: mapearSolicitud(solicitud),
          },
        };
      }

      if (decision === 'RECHAZAR') {
        const upd = await client.query(
          `UPDATE salon_worker_advance_requests
              SET estado = 'RECHAZADO', resuelto_por = $3, resuelto_en = NOW(), nota_resolucion = $4
            WHERE id = $1 AND salon_id = $2
            RETURNING id, salon_id, worker_id, monto, motivo, estado, creado_en, resuelto_por, resuelto_en, nota_resolucion, advance_id`,
          [requestId, salonId, req.user.id, nota]
        );
        return { status: 200, body: { success: true, request: mapearSolicitud(upd.rows[0]) } };
      }

      // APROBAR: la trabajadora debe seguir activa y el monto debe caber en el cupo.
      const membership = await membresiaDe(client, ctx.business_profile_id, solicitud.worker_id);
      if (!membership) {
        return {
          status: 409,
          body: { success: false, code: 'WORKER_NOT_ACTIVE_IN_SALON', error: 'La trabajadora ya no es miembro activo del salón.' },
        };
      }
      const cupoInfo = await resumenCupo(client, {
        salonId, ctx, workerId: solicitud.worker_id, membership,
      });
      const montoPedido = money(solicitud.monto);
      if (montoPedido > cupoInfo.cupo) {
        return {
          status: 409,
          body: {
            success: false,
            code: 'ADVANCE_EXCEEDS_EARNINGS',
            error: `El monto pedido (${montoPedido}) supera el cupo actual de la trabajadora (${cupoInfo.cupo}). Rechaza la solicitud y pide que la rehaga.`,
            cupo: cupoInfo.cupo,
            devengado_neto: cupoInfo.devengado_neto,
            adelantos_pendientes: cupoInfo.adelantos_pendientes,
            monto_solicitado: montoPedido,
          },
        };
      }

      const voucher = nuevoVoucher('AD', salonId);
      const idemAdvance = `advance-request-${solicitud.id}`;
      const descripcion = `Adelanto solicitado: ${String(solicitud.motivo || '').slice(0, 440)}`.slice(0, 500);
      let advIns = await client.query(
        `INSERT INTO salon_worker_advances
           (tenant_id, salon_id, worker_id, monto, descripcion, metodo_pago, voucher_ref, creado_por, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, 'EFECTIVO', $6, $7, $8)
         ON CONFLICT (tenant_id, salon_id, idempotency_key)
           WHERE idempotency_key IS NOT NULL DO NOTHING
         RETURNING id, voucher_ref, monto, descripcion, estado, creado_en`,
        [ctx.tenant_id, salonId, solicitud.worker_id, montoPedido, descripcion, voucher, req.user.id, idemAdvance]
      );
      if (!advIns.rows.length) {
        advIns = await client.query(
          `SELECT id, voucher_ref, monto, descripcion, estado, creado_en
             FROM salon_worker_advances
            WHERE tenant_id = $1 AND salon_id = $2 AND idempotency_key = $3
            LIMIT 1`,
          [ctx.tenant_id, salonId, idemAdvance]
        );
      }
      const advance = advIns.rows[0];

      const upd = await client.query(
        `UPDATE salon_worker_advance_requests
            SET estado = 'APROBADO', resuelto_por = $3, resuelto_en = NOW(),
                nota_resolucion = $4, advance_id = $5
          WHERE id = $1 AND salon_id = $2
          RETURNING id, salon_id, worker_id, monto, motivo, estado, creado_en, resuelto_por, resuelto_en, nota_resolucion, advance_id`,
        [requestId, salonId, req.user.id, nota, advance.id]
      );

      return {
        status: 200,
        body: {
          success: true,
          request: mapearSolicitud(upd.rows[0]),
          advance: mapearAdelanto(advance),
        },
      };
    });

    // Fase 4 · D10.2: aviso de la decisión a la trabajadora y al dueño/admin.
    if (result.status === 200 && result.body && result.body.success
        && result.body.request && notifCtx && notifSolicitud) {
      try {
        await salonNotifications.notificarAdelanto({
        evento: result.body.request.estado === 'APROBADO' ? 'aprobado' : 'rechazado',
        salonId,
        businessProfileId: notifCtx.business_profile_id,
        workerId: notifSolicitud.worker_id,
        monto: notifSolicitud.monto,
        motivo: notifSolicitud.motivo,
        nota,
        actorId: req.user.id,
        requestId: notifSolicitud.id,
      });
      } catch (_) { /* aviso best-effort */ }
    }

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('❌ ERROR resolveAdvanceRequest:', error.message);
    return res.status(500).json({ success: false, error: 'No se pudo resolver la solicitud de adelanto.' });
  }
}

module.exports = {
  createMyAdvanceRequest,
  listMyAdvanceRequests,
  withdrawMyAdvanceRequest,
  listAdvanceRequests,
  resolveAdvanceRequest,
};
