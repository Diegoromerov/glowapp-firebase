// backend/src/services/salonNotificationsService.js
//
// Fase 4 · T4 — Avisos y correos de constancia para los contextos de salón
// (D9.3 · D10.2):
//   · adelanto_solicitado   → dueño/admin del salón
//   · adelanto_aprobado     → trabajadora + dueño/admin
//   · adelanto_rechazado    → trabajadora + dueño/admin
//   · adelanto_retirado     → trabajadora + dueño/admin
//   · horario_cambiado      → trabajadora + dueño/admin
//   · cita_cancelada        → clienta registrada + prestadora + dueño/admin
//
// Cada aviso sale por push (si la persona tiene token FCM) y por correo (si hay
// proveedor configurado: BREVO_API_KEY o SMTP). Se registra cada intento en
// `notificaciones_log` por canal. Best-effort: un fallo de notificación nunca
// revierte la operación de negocio.

'use strict';

const { pool, systemPool } = require('../config/db');
const { runAsSystem } = require('../config/tenantRouting');
const emailService = require('./emailService');
const fcm = require('./fcmNotificationService');

const EVENTOS = Object.freeze({
  ADELANTO_SOLICITADO: 'adelanto_solicitado',
  ADELANTO_APROBADO: 'adelanto_aprobado',
  ADELANTO_RECHAZADO: 'adelanto_rechazado',
  ADELANTO_RETIRADO: 'adelanto_retirado',
  HORARIO_CAMBIADO: 'horario_cambiado',
  CITA_CANCELADA: 'cita_cancelada',
});

const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];

function formatearMonto(n) {
  const v = Math.round(Number(n || 0) * 100) / 100;
  const entero = Math.trunc(Math.abs(v)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimales = Math.round((Math.abs(v) - Math.trunc(Math.abs(v))) * 100);
  const signo = v < 0 ? '-' : '';
  return `$${signo}${entero}${decimales ? `,${String(decimales).padStart(2, '0')}` : ''}`;
}

function escaparHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resumenHorario(horario) {
  let obj = horario;
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch (_) { obj = null; }
  }
  if (!obj || typeof obj !== 'object') return 'sin horario';
  const partes = [];
  for (const dia of DIAS) {
    const d = obj[dia];
    if (d && d.open === true && d.start && d.end) partes.push(`${dia} ${d.start}–${d.end}`);
  }
  return partes.length ? partes.join(', ') : 'sin días abiertos';
}

function formatearFechaCita(iso) {
  if (!iso) return 'la fecha acordada';
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return 'la fecha acordada';
  try {
    return new Intl.DateTimeFormat('es-CO', {
      timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(d);
  } catch (_) {
    return d.toISOString();
  }
}

function aReferenciaId(valor) {
  if (valor === null || valor === undefined) return null;
  const n = Number(valor);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function crearSalonNotificationsService(deps = {}) {
  const conSistema = deps.conSistema || ((fn) => runAsSystem({ pool, systemPool }, fn));
  const sendEmail = deps.sendEmail || ((args) => emailService.sendEmail(args));
  const sendPush = deps.sendPush || ((token, payload) => fcm.sendPushNotification(token, payload));
  const env = deps.env || process.env;

  function emailConfigurado() {
    return Boolean(env.BREVO_API_KEY || (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS));
  }

  async function registrarLog(client, {
    usuarioId, eventoTipo, canal, estado, asunto, cuerpo,
    errorMensaje = null, proveedor = null, referenciaTipo = null, referenciaId = null,
  }) {
    try {
      await client.query(
        `INSERT INTO notificaciones_log
           (usuario_id, tenant_id, evento_tipo, canal, proveedor_respuesta, estado_envio, error_mensaje,
            referencia_tipo, referencia_id, asunto, cuerpo, enviado_en)
         VALUES ($1, 0, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10,
                 CASE WHEN $5 = 'enviado' THEN NOW() ELSE NULL END)`,
        [
          usuarioId, eventoTipo, canal,
          proveedor ? JSON.stringify(proveedor) : null,
          estado, errorMensaje, referenciaTipo, aReferenciaId(referenciaId), asunto, cuerpo,
        ]
      );
    } catch (e) {
      console.error('[salonNotifications] log fallido:', e.message);
    }
  }

  async function quiere(client, usuarioId, eventoTipo, canal) {
    const r = await client.query(
      `SELECT habilitado FROM usuario_notificaciones_prefs
        WHERE usuario_id = $1 AND evento_tipo = $2 AND canal = $3`,
      [usuarioId, eventoTipo, canal]
    );
    return r.rows.length ? r.rows[0].habilitado !== false : true; // opt-in por defecto
  }

  /** Administración del salón: dueño (salones.id_dueno) + memberships OWNER/ADMIN activos. */
  async function destinatariosAdministracion(client, { salonId, businessProfileId }) {
    const r = await client.query(
      `SELECT DISTINCT uid FROM (
          SELECT s.id_dueno AS uid FROM salones s WHERE s.id = $1
          UNION
          SELECT m.user_id AS uid FROM memberships m
           WHERE m.business_profile_id = $2
             AND m.status = 'ACTIVE'
             AND m.role IN ('OWNER', 'ADMIN')
       ) t
       WHERE uid IS NOT NULL
       ORDER BY uid`,
      [salonId, businessProfileId || null]
    );
    return (r.rows || [])
      .map((row) => Number(row.uid))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
  }

  /**
   * Envía un aviso (push + correo según disponibilidad y preferencias) a UNA persona.
   * Nunca lanza: devuelve el resultado por canal.
   */
  async function enviarAviso(usuarioId, {
    eventoTipo, asunto, texto, html = null, data = {}, referenciaTipo = null, referenciaId = null,
  }) {
    try {
      return await conSistema(async (client) => {
        const uRes = await client.query(
          'SELECT id, email, fcm_token, is_active FROM usuarios WHERE id = $1',
          [usuarioId]
        );
        const u = uRes.rows && uRes.rows[0];
        if (!u || u.is_active === false) {
          return { usuario_id: usuarioId, skipped: 'usuario_no_disponible' };
        }
        const cuerpoHtml = html || `<p>${escaparHtml(texto)}</p>`;
        const salida = { usuario_id: usuarioId };

        // Correo
        if (u.email && await quiere(client, usuarioId, eventoTipo, 'email')) {
          if (emailConfigurado()) {
            try {
              const res = await sendEmail({ to: u.email, subject: asunto, data: { html: cuerpoHtml, text: texto } });
              salida.email = { success: true, messageId: (res && res.messageId) || null };
              await registrarLog(client, {
                usuarioId, eventoTipo, canal: 'email', estado: 'enviado', asunto, cuerpo: texto,
                proveedor: res || null, referenciaTipo, referenciaId,
              });
            } catch (err) {
              salida.email = { success: false, error: err.message };
              await registrarLog(client, {
                usuarioId, eventoTipo, canal: 'email', estado: 'fallido', asunto, cuerpo: texto,
                errorMensaje: err.message, referenciaTipo, referenciaId,
              });
            }
          } else {
            salida.email = { skipped: 'email_no_configurado' };
          }
        } else if (!u.email) {
          salida.email = { skipped: 'sin_email' };
        } else {
          salida.email = { skipped: 'preferencia_deshabilitada' };
        }

        // Push
        if (u.fcm_token && await quiere(client, usuarioId, eventoTipo, 'push')) {
          try {
            const res = await sendPush(u.fcm_token, {
              title: asunto,
              body: texto,
              data: { ...data, evento: eventoTipo },
            });
            const ok = res && res.success !== false;
            salida.push = ok ? { success: true, messageId: (res && res.messageId) || null } : { success: false, error: res && res.error };
            await registrarLog(client, {
              usuarioId, eventoTipo, canal: 'push', estado: ok ? 'enviado' : 'fallido',
              asunto, cuerpo: texto, proveedor: res || null,
              errorMensaje: ok ? null : (res && res.error) || 'push fallida',
              referenciaTipo, referenciaId,
            });
          } catch (err) {
            salida.push = { success: false, error: err.message };
            await registrarLog(client, {
              usuarioId, eventoTipo, canal: 'push', estado: 'fallido', asunto, cuerpo: texto,
              errorMensaje: err.message, referenciaTipo, referenciaId,
            });
          }
        } else if (!u.fcm_token) {
          salida.push = { skipped: 'sin_token' };
        } else {
          salida.push = { skipped: 'preferencia_deshabilitada' };
        }

        return salida;
      });
    } catch (error) {
      console.error('[salonNotifications] enviarAviso falló:', error.message);
      return { usuario_id: usuarioId, error: error.message };
    }
  }

  async function enviarAAdministracionY({ salonId, businessProfileId, incluir = [], excluir = [] }, aviso) {
    let admins = [];
    try {
      admins = await conSistema((client) => destinatariosAdministracion(client, { salonId, businessProfileId }));
    } catch (e) {
      console.error('[salonNotifications] no se pudieron cargar destinatarios admin:', e.message);
    }
    const excluidos = new Set((excluir || []).map(Number).filter(Boolean));
    const destinatarios = [...new Set([...admins, ...(incluir || []).map(Number)])]
      .filter((id) => Number.isSafeInteger(id) && id > 0 && !excluidos.has(id));
    const resultados = [];
    for (const id of destinatarios) {
      resultados.push(await enviarAviso(id, aviso));
    }
    return resultados;
  }

  async function nombreDeUsuario(usuarioId) {
    try {
      const nombre = await conSistema(async (client) => {
        const r = await client.query(
          `SELECT COALESCE(NULLIF(nombre, ''), email) AS nombre FROM usuarios WHERE id = $1`,
          [usuarioId]
        );
        return (r.rows && r.rows[0] && r.rows[0].nombre) || null;
      });
      return nombre;
    } catch (_) {
      return null;
    }
  }

  // ── Avisos concretos ───────────────────────────────────────────────────────

  /** evento: 'solicitado' | 'aprobado' | 'rechazado' | 'retirado' */
  async function notificarAdelanto({
    evento, salonId, businessProfileId, workerId, workerNombre, monto, motivo, nota,
    actorId = null, requestId = null,
  }) {
    const nombre = workerNombre || (await nombreDeUsuario(workerId)) || 'La trabajadora';
    const montoTxt = formatearMonto(monto);
    let eventoTipo;
    let asunto;
    let texto;
    let incluir;
    let excluir;
    if (evento === 'solicitado') {
      eventoTipo = EVENTOS.ADELANTO_SOLICITADO;
      asunto = 'Nueva solicitud de adelanto';
      texto = `${nombre} solicitó un adelanto de ${montoTxt}. Motivo: ${motivo || 'sin motivo'}. Entra a GlowApp → Equipo → Solicitudes de adelanto para aprobar o rechazar.`;
      incluir = [];
      excluir = actorId ? [actorId] : [];
    } else if (evento === 'aprobado') {
      eventoTipo = EVENTOS.ADELANTO_APROBADO;
      asunto = 'Adelanto aprobado';
      texto = `El adelanto de ${montoTxt} solicitado por ${nombre} fue aprobado.${nota ? ` Nota: ${nota}.` : ''}`;
      incluir = [workerId];
      excluir = [];
    } else if (evento === 'rechazado') {
      eventoTipo = EVENTOS.ADELANTO_RECHAZADO;
      asunto = 'Solicitud de adelanto rechazada';
      texto = `La solicitud de adelanto de ${montoTxt} de ${nombre} fue rechazada.${nota ? ` Nota: ${nota}.` : ''}`;
      incluir = [workerId];
      excluir = [];
    } else {
      eventoTipo = EVENTOS.ADELANTO_RETIRADO;
      asunto = 'Solicitud de adelanto retirada';
      texto = `${nombre} retiró su solicitud de adelanto de ${montoTxt}.`;
      incluir = [workerId];
      excluir = [];
    }

    return enviarAAdministracionY(
      { salonId, businessProfileId, incluir, excluir },
      {
        eventoTipo, asunto, texto,
        data: {
          tipo: 'ADVANCE_REQUEST',
          evento_adelanto: evento,
          solicitud_id: requestId ? String(requestId) : null,
          monto: String(monto),
        },
        referenciaTipo: 'adelanto_solicitud',
        referenciaId: requestId,
      }
    );
  }

  async function notificarHorarioCambiado({
    salonId, businessProfileId, workerId, workerNombre, horario, actorId = null,
  }) {
    const nombre = workerNombre || (await nombreDeUsuario(workerId)) || 'La trabajadora';
    const resumen = resumenHorario(horario);
    const asunto = 'Horario actualizado en el salón';
    const texto = `${nombre} actualizó su horario en el salón: ${resumen}.`;
    return enviarAAdministracionY(
      { salonId, businessProfileId, incluir: [workerId], excluir: actorId ? [actorId] : [] },
      {
        eventoTipo: EVENTOS.HORARIO_CAMBIADO,
        asunto, texto,
        data: { tipo: 'SALON_SCHEDULE' },
        referenciaTipo: 'horario_salon',
        referenciaId: null,
      }
    );
  }

  async function notificarCancelacionCita({
    salonId, businessProfileId, providerId, providerNombre,
    clientId = null, clientEmail = null, servicio, scheduledAt, canceladaPor = null,
    actorId = null, bookingId = null,
  }) {
    const clienteRegistrado = clientId
      && clientEmail
      && !/^mostrador\+salon\d*@glowapp\.local$/i.test(String(clientEmail));
    const incluir = [];
    if (clienteRegistrado) incluir.push(Number(clientId));
    if (providerId) incluir.push(Number(providerId));

    const asunto = `Cita cancelada — ${servicio || 'Servicio'}`;
    const fecha = formatearFechaCita(scheduledAt);
    const texto = `La cita de ${servicio || 'Servicio'}${providerNombre ? ` con ${providerNombre}` : ''} programada para el ${fecha} fue cancelada.${canceladaPor ? ` Cancelada por: ${canceladaPor}.` : ''}`;

    return enviarAAdministracionY(
      { salonId, businessProfileId, incluir, excluir: actorId ? [actorId] : [] },
      {
        eventoTipo: EVENTOS.CITA_CANCELADA,
        asunto, texto,
        data: { tipo: 'BOOKING_CANCELLED', booking_id: bookingId ? String(bookingId) : null },
        referenciaTipo: 'booking',
        referenciaId: null,
      }
    );
  }

  return {
    enviarAviso,
    destinatariosAdministracion,
    notificarAdelanto,
    notificarHorarioCambiado,
    notificarCancelacionCita,
  };
}

module.exports = {
  ...crearSalonNotificationsService(),
  crearSalonNotificationsService,
  EVENTOS,
  formatearMonto,
  resumenHorario,
  formatearFechaCita,
};
