// backend/src/controllers/auraSalonController.js
// F1 — «Aura en el salón»: consultas de LECTURA sobre los datos del salón.
//
//  · POST /api/salon/:salonId/aura/ask  → responde caja / agenda / liquidaciones
//    (detección de intención por reglas, sin LLM) y registra la pregunta para
//    «Preguntas frecuentes de tu salón».
//  · GET  /api/salon/:salonId/aura/faq  → preguntas más frecuentes del salón.
//
// Reglas:
//  · Respeta el rol: el colaborador no ve la caja completa ni las liquidaciones;
//    su agenda sólo muestra sus propias citas.
//  · No inventa cifras: si una consulta falla, lo dice.
//  · Sin acciones de escritura en F1 (solo lectura).

'use strict';

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const salonWorkersController = require('./salonWorkersController');

const SUGERENCIAS = [
  '¿Cuánto ingresó hoy?',
  '¿Qué citas hay hoy?',
  '¿Qué citas hay mañana?',
  '¿Cuánto debo liquidar este periodo?',
];

const MAX_PREGUNTA = 300;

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
  if (/\b(liquidacion|liquidaciones|liquidar|comision|comisiones|adelanto|adelantos|nomina|pagarle|debo pagar|pago a|a quien le pago)\b/.test(q)) {
    return 'liquidaciones';
  }
  if (/\b(citas?|agenda|turnos?|reservas?|atenciones?|huecos?)\b/.test(q)) return 'agenda';
  if (/\b(caja|ingresos?|ingreso|entro|entraron|dinero|plata|ventas?|facturacion|facturo|gastos?|egresos?|neto)\b/.test(q)) {
    return 'caja';
  }
  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|gracias)\b/.test(q)) return 'saludo';
  return 'desconocido';
}

function detectarPeriodo(q) {
  if (/\bmanana\b/.test(q)) return 'manana';
  if (/\bayer\b/.test(q)) return 'ayer';
  if (/\bsemana\b|\bsemanal\b/.test(q)) return 'semana';
  if (/\bmes\b|\bmensual\b/.test(q)) return 'mes';
  return 'hoy';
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
  if (periodo === 'ayer') {
    const ds = ymd(y, m, d - 1);
    return { etiqueta: 'Ayer', desde: ds, hasta: ds };
  }
  if (periodo === 'manana') {
    const ds = ymd(y, m, d + 1);
    return { etiqueta: 'Mañana', desde: ds, hasta: ds };
  }
  if (periodo === 'semana') {
    const offset = (dow + 6) % 7;
    return {
      etiqueta: 'Esta semana',
      desde: ymd(y, m, d - offset),
      hasta: ymd(y, m, d - offset + 6),
    };
  }
  if (periodo === 'mes') {
    return { etiqueta: 'Este mes', desde: ymd(y, m, 1), hasta: ymd(y, m + 1, 0) };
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

function horaColombia(valor) {
  const dt = new Date(valor);
  if (Number.isNaN(dt.getTime())) return '--:--';
  const co = new Date(dt.getTime() - 5 * 3600 * 1000);
  return `${String(co.getUTCHours()).padStart(2, '0')}:${String(co.getUTCMinutes()).padStart(2, '0')}`;
}

function crearAuraSalonController(deps = {}) {
  const dbPool = deps.pool || pool;
  const sysPool = deps.systemPool || systemPool;
  const conSistema =
    deps.runAsSystem || ((fn) => runAsSystem({ pool: dbPool, systemPool: sysPool }, fn));
  const liquidacionesHandler = deps.getLiquidaciones || salonWorkersController.getLiquidaciones;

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
    const etiqueta = rango.etiqueta.toLowerCase();
    const texto =
      movimientos === 0
        ? `No hay movimientos en la caja de ${etiqueta}.`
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
          AND b.estado::text NOT IN ('CANCELADA', 'CANCELLED')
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
    const etiqueta = rango.etiqueta.toLowerCase();
    const texto =
      total === 0
        ? `No hay citas programadas para ${etiqueta}.`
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
      const periodoKey = detectarPeriodo(q);
      const rangoSel = rangoDe(periodoKey);

      const subRol = String((req.salonMembership && req.salonMembership.sub_rol) || '').toUpperCase();
      const veTodo = ['DUEÑO', 'ADMINISTRADOR', 'RECEPCIONISTA', 'MANAGER'].includes(subRol);
      const esAdmin = ['DUEÑO', 'ADMINISTRADOR'].includes(subRol);
      const soloAgendaPropia = ['EMPLEADO', 'PRESTADOR_INDEPENDIENTE'].includes(subRol);

      const result = await conSistema(async (client) => {
        const ctxRes = await client.query(
          `SELECT s.id, s.business_profile_id, bp.tenant_id
             FROM salones s
             LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
            WHERE s.id = $1`,
          [salonId]
        );
        const ctx = ctxRes.rows[0];
        if (!ctx) {
          return { status: 404, body: { success: false, error: 'Salón no encontrado.' } };
        }

        let base;
        let intent = intencionBase;

        if (intencionBase === 'caja' && !veTodo) {
          intent = 'caja_restringida';
          base = {
            texto: 'Tu rol no puede ver la caja completa del salón. Pregunta a un administrador o revisa tus ganancias.',
            detalle: [],
            fuente: null,
            datos: null,
          };
        } else if (intencionBase === 'liquidaciones' && !esAdmin) {
          intent = 'liquidaciones_restringida';
          base = {
            texto: 'Solo el dueño o un administrador puede consultar las liquidaciones.',
            detalle: [],
            fuente: null,
            datos: null,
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
            texto: 'Hola. Pregúntame por la caja, la agenda o las liquidaciones de tu salón.',
            detalle: [],
            fuente: null,
            datos: null,
          };
        } else {
          base = {
            texto: 'Todavía no puedo responder eso. Prueba con una de estas preguntas:',
            detalle: [],
            fuente: null,
            datos: null,
            sugerencias: SUGERENCIAS,
          };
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
          periodo: base.periodo || {
            etiqueta: rangoSel.etiqueta,
            desde: rangoSel.desde,
            hasta: rangoSel.hasta,
          },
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
        return { status: 200, body };
      });

      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('❌ ERROR askAura:', error.message);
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
              AND intencion NOT IN ('desconocido', 'saludo')
              AND intencion NOT LIKE '%restringida'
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
              ? SUGERENCIAS.map((p) => ({ pregunta: p, intencion: '', veces: 0, fijada: false }))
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

  return { askAura, getFaq, putFaq };
}

module.exports = { ...crearAuraSalonController(), crearAuraSalonController, SUGERENCIAS };
