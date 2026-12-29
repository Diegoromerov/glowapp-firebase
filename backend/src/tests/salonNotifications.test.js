// backend/src/tests/salonNotifications.test.js
//
// Fase 4 · T4 — Avisos y correos de constancia (D9.3 · D10.2).

'use strict';

jest.mock('../config/db', () => ({ pool: {}, systemPool: {} }));

const {
  crearSalonNotificationsService,
  EVENTOS,
  formatearMonto,
  resumenHorario,
} = require('../services/salonNotificationsService');

const SONIA_ID = 64;
const DUENO_ID = 10;
const ADMIN_ID = 11;
const CLIENTA_ID = 900;

const USUARIOS = {
  [SONIA_ID]: { id: SONIA_ID, email: 'sonia@test.co', fcm_token: 'tok-sonia', is_active: true },
  [DUENO_ID]: { id: DUENO_ID, email: 'dueno@salon.co', fcm_token: null, is_active: true },
  [ADMIN_ID]: { id: ADMIN_ID, email: 'admin@salon.co', fcm_token: 'tok-admin', is_active: true },
  [CLIENTA_ID]: { id: CLIENTA_ID, email: 'clienta@mail.co', fcm_token: null, is_active: true },
};

function clienteFalso(opts = {}) {
  const llamadas = [];
  return {
    llamadas,
    query: async (sql, params = []) => {
      const limpio = String(sql).replace(/\s+/g, ' ').trim();
      llamadas.push({ sql: limpio, params });
      if (/SELECT id, email, fcm_token, is_active FROM usuarios WHERE id = \$1/.test(limpio)) {
        const u = USUARIOS[params[0]];
        return { rows: u ? [opts.usuarioOverride?.[params[0]] || u] : [] };
      }
      if (/SELECT COALESCE\(NULLIF\(nombre, ''\), email\) AS nombre FROM usuarios WHERE id = \$1/.test(limpio)) {
        return { rows: params[0] === SONIA_ID ? [{ nombre: 'Sonia Herrera' }] : [] };
      }
      if (/SELECT DISTINCT uid FROM \(/.test(limpio)) {
        return { rows: (opts.admins || [{ uid: DUENO_ID }, { uid: ADMIN_ID }]) };
      }
      if (/SELECT habilitado FROM usuario_notificaciones_prefs/.test(limpio)) {
        const key = `${params[0]}:${params[1]}:${params[2]}`;
        const prefs = opts.prefs || {};
        return { rows: key in prefs ? [{ habilitado: prefs[key] }] : [] };
      }
      if (/INSERT INTO notificaciones_log/.test(limpio)) return { rows: [] };
      return { rows: [] };
    },
  };
}

function servicio(opts = {}) {
  const client = opts.client || clienteFalso(opts);
  const sendEmail = opts.sendEmail || jest.fn(async () => ({ messageId: 'brevo-1' }));
  const sendPush = opts.sendPush || jest.fn(async () => ({ success: true, messageId: 'fcm-1' }));
  const svc = crearSalonNotificationsService({
    conSistema: async (fn) => fn(client),
    sendEmail,
    sendPush,
    env: opts.env || { BREVO_API_KEY: 'llave-prueba' },
  });
  return { svc, client, sendEmail, sendPush };
}

function logsDe(client, canal) {
  return client.llamadas.filter((c) => c.sql.startsWith('INSERT INTO notificaciones_log')
    && (!canal || c.params[2] === canal));
}

describe('formato', () => {
  test('formatearMonto y resumenHorario', () => {
    expect(formatearMonto(50000)).toBe('$50.000');
    expect(formatearMonto(50500.5)).toBe('$50.500,50');
    expect(formatearMonto(0)).toBe('$0');
    expect(resumenHorario({
      lunes: { open: true, start: '09:00', end: '13:00' },
      martes: { open: false },
      sabado: { open: true, start: '10:00', end: '14:00' },
    })).toBe('lunes 09:00–13:00, sabado 10:00–14:00');
    expect(resumenHorario({ lunes: { open: false } })).toBe('sin días abiertos');
  });
});

describe('notificarAdelanto', () => {
  test('solicitado: correo + push al dueño y al admin (no a quien la pidió)', async () => {
    const { svc, client, sendEmail, sendPush } = servicio();
    await svc.notificarAdelanto({
      evento: 'solicitado', salonId: 21, businessProfileId: 'bp-1', workerId: SONIA_ID,
      monto: 50000, motivo: 'Cita médica', actorId: SONIA_ID, requestId: 301,
    });

    const enviados = sendEmail.mock.calls.map((c) => c[0].to).sort();
    expect(enviados).toEqual(['admin@salon.co', 'dueno@salon.co']);
    const primero = sendEmail.mock.calls[0][0];
    expect(primero.subject).toBe('Nueva solicitud de adelanto');
    expect(primero.data.text).toContain('Sonia Herrera');
    expect(primero.data.text).toContain('$50.000');
    expect(primero.data.text).toContain('Cita médica');
    expect(primero.data.html).toContain('Sonia Herrera');

    // Solo el admin tiene token FCM
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][0]).toBe('tok-admin');
    expect(sendPush.mock.calls[0][1]).toMatchObject({ title: 'Nueva solicitud de adelanto' });
    expect(sendPush.mock.calls[0][1].data).toMatchObject({ tipo: 'ADVANCE_REQUEST', evento: EVENTOS.ADELANTO_SOLICITADO, solicitud_id: '301' });

    const logsEmail = logsDe(client, 'email');
    expect(logsEmail).toHaveLength(2);
    expect(logsEmail[0].params[4]).toBe('enviado'); // estado_envio
    expect(logsEmail[0].params[1]).toBe(EVENTOS.ADELANTO_SOLICITADO); // evento_tipo
    expect(logsDe(client, 'push')).toHaveLength(1);
  });

  test('solicitado: si quien la pide es el dueño (10), el dueño no se notifica a sí mismo', async () => {
    const { svc, sendEmail } = servicio();
    await svc.notificarAdelanto({
      evento: 'solicitado', salonId: 21, businessProfileId: 'bp-1', workerId: DUENO_ID,
      monto: 50000, motivo: 'x', actorId: DUENO_ID, requestId: 302,
    });
    expect(sendEmail.mock.calls.map((c) => c[0].to)).toEqual(['admin@salon.co']);
  });

  test('aprobado: notifica a la trabajadora y al dueño/admin, e incluye la nota', async () => {
    const { svc, sendEmail } = servicio();
    await svc.notificarAdelanto({
      evento: 'aprobado', salonId: 21, businessProfileId: 'bp-1', workerId: SONIA_ID,
      monto: 50000, motivo: 'Cita médica', nota: 'Listo, pásalo a las 4', actorId: DUENO_ID, requestId: 301,
    });
    const enviados = sendEmail.mock.calls.map((c) => c[0].to).sort();
    expect(enviados).toEqual(['admin@salon.co', 'dueno@salon.co', 'sonia@test.co']);
    expect(sendEmail.mock.calls[0][0].subject).toBe('Adelanto aprobado');
    expect(sendEmail.mock.calls[0][0].data.text).toContain('Listo, pásalo a las 4');
  });

  test('rechazado y retirado usan su propio asunto', async () => {
    const a = servicio();
    await a.svc.notificarAdelanto({ evento: 'rechazado', salonId: 21, businessProfileId: 'bp-1', workerId: SONIA_ID, monto: 20000, actorId: DUENO_ID, requestId: 301 });
    expect(a.sendEmail.mock.calls[0][0].subject).toBe('Solicitud de adelanto rechazada');

    const b = servicio();
    await b.svc.notificarAdelanto({ evento: 'retirado', salonId: 21, businessProfileId: 'bp-1', workerId: SONIA_ID, monto: 20000, actorId: SONIA_ID, requestId: 301 });
    expect(b.sendEmail.mock.calls[0][0].subject).toBe('Solicitud de adelanto retirada');
    // A ella también le llega constancia (incluir incluye workerId aunque sea actor)
    expect(b.sendEmail.mock.calls.map((c) => c[0].to)).toContain('sonia@test.co');
  });
});

describe('notificarHorarioCambiado', () => {
  test('avisa a la trabajadora y al dueño/admin con el resumen del horario', async () => {
    const { svc, sendEmail } = servicio();
    await svc.notificarHorarioCambiado({
      salonId: 21, businessProfileId: 'bp-1', workerId: SONIA_ID,
      horario: { lunes: { open: true, start: '09:00', end: '13:00' }, martes: { open: false } },
    });
    const enviados = sendEmail.mock.calls.map((c) => c[0].to).sort();
    expect(enviados).toEqual(['admin@salon.co', 'dueno@salon.co', 'sonia@test.co']);
    expect(sendEmail.mock.calls[0][0].subject).toBe('Horario actualizado en el salón');
    expect(sendEmail.mock.calls[0][0].data.text).toContain('lunes 09:00–13:00');
  });
});

describe('notificarCancelacionCita', () => {
  test('avisa a la clienta registrada, a la prestadora y a administración; excluye a quien canceló', async () => {
    const { svc, sendEmail } = servicio();
    await svc.notificarCancelacionCita({
      salonId: 21, businessProfileId: 'bp-1', providerId: SONIA_ID,
      clientId: CLIENTA_ID, clientEmail: 'clienta@mail.co', servicio: 'Corte',
      scheduledAt: '2026-12-30T15:00:00.000Z', canceladaPor: 'la profesional',
      actorId: SONIA_ID, bookingId: 'uuid-1',
    });
    const enviados = sendEmail.mock.calls.map((c) => c[0].to).sort();
    expect(enviados).toEqual(['admin@salon.co', 'clienta@mail.co', 'dueno@salon.co']);
    expect(sendEmail.mock.calls[0][0].subject).toContain('Cita cancelada');
    expect(sendEmail.mock.calls[0][0].data.text).toContain('Corte');
    expect(sendEmail.mock.calls[0][0].data.text).toContain('cancelada');
  });

  test('cliente de mostrador (placeholder) no recibe aviso', async () => {
    const { svc, sendEmail } = servicio();
    await svc.notificarCancelacionCita({
      salonId: 21, businessProfileId: 'bp-1', providerId: SONIA_ID,
      clientId: 555, clientEmail: 'mostrador+salon21@glowapp.local', servicio: 'Corte',
      scheduledAt: '2026-12-30T15:00:00.000Z', actorId: DUENO_ID, bookingId: 'uuid-2',
    });
    const enviados = sendEmail.mock.calls.map((c) => c[0].to).sort();
    expect(enviados).toEqual(['admin@salon.co', 'sonia@test.co']);
  });
});

describe('destinatariosAdministracion: dueño + OWNER/ADMIN activos', () => {
  test('dueño y admins activos del negocio', async () => {
    const client = clienteFalso({ admins: [{ uid: 10 }, { uid: 11 }] });
    const { svc } = servicio({ client });
    const admins = await svc.destinatariosAdministracion(client, { salonId: 21, businessProfileId: 'bp-1' });
    expect(admins).toEqual([10, 11]);
    const q = client.llamadas[0];
    expect(q.sql).toContain("m.role IN ('OWNER', 'ADMIN')");
    expect(q.params).toEqual([21, 'bp-1']);
  });
});

describe('cableado en los controladores', () => {
  const fs = require('fs');
  const path = require('path');
  const leer = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

  test('cancelBooking (cancelación iniciada por la clienta) llama a notificarCancelacionCita antes de responder', () => {
    const src = leer('controllers/bookingController.js');
    const inicio = src.indexOf('exports.cancelBooking =');
    expect(inicio).toBeGreaterThan(-1);
    const fin = src.indexOf('message: isHomeDelivery', inicio);
    const notif = src.indexOf('salonNotifications.notificarCancelacionCita', inicio);
    expect(fin).toBeGreaterThan(inicio);
    expect(notif).toBeGreaterThan(inicio);
    expect(notif).toBeLessThan(fin);
    expect(src).toContain("canceladaPor: 'la clienta'");
  });

  test('adelantos y horario disparan sus avisos', () => {
    const adv = leer('controllers/salonAdvanceRequestsController.js');
    expect(adv.match(/notificarAdelanto\(/g) || []).toHaveLength(3);
    expect(adv).toContain("evento: 'solicitado'");
    expect(adv).toContain("evento: 'retirado'");
    expect(adv).toContain("evento: result.body.request.estado === 'APROBADO' ? 'aprobado' : 'rechazado'");
    const sched = leer('controllers/salonScheduleController.js');
    expect(sched).toContain('notificarHorarioCambiado(');
    const bookings = leer('controllers/salonBookingController.js');
    expect(bookings).toContain('notificarCancelacionCita(');
  });
});

describe('canales y preferencias (best-effort)', () => {
  test('sin proveedor de correo configurado: no envía email y lo marca skipped; el push sí sale', async () => {
    const { svc, sendEmail, sendPush } = servicio({ env: {} });
    const res = await svc.enviarAviso(SONIA_ID, { eventoTipo: 'adelanto_aprobado', asunto: 'x', texto: 'hola' });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(res.email).toEqual({ skipped: 'email_no_configurado' });
    expect(res.push).toMatchObject({ success: true });
  });

  test('respeta la preferencia deshabilitada por canal', async () => {
    const { svc, sendEmail, sendPush } = servicio({
      prefs: { [`${SONIA_ID}:adelanto_aprobado:email`]: false },
    });
    const res = await svc.enviarAviso(SONIA_ID, { eventoTipo: 'adelanto_aprobado', asunto: 'x', texto: 'hola' });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(res.email).toEqual({ skipped: 'preferencia_deshabilitada' });
  });

  test('un fallo del proveedor de correo se registra como fallido y no lanza', async () => {
    const sendEmail = jest.fn(async () => { throw new Error('Brevo 500'); });
    const { svc, client } = servicio({
      sendEmail,
      env: { SMTP_HOST: 'smtp.x', SMTP_USER: 'u', SMTP_PASS: 'p' },
    });
    const res = await svc.enviarAviso(DUENO_ID, { eventoTipo: 'horario_cambiado', asunto: 'Asunto', texto: 'Cuerpo' });
    expect(res.email).toEqual({ success: false, error: 'Brevo 500' });
    const logs = logsDe(client, 'email');
    expect(logs).toHaveLength(1);
    expect(logs[0].params[4]).toBe('fallido');
    expect(logs[0].params[5]).toBe('Brevo 500');
  });

  test('usuario inactivo o inexistente: se omite sin romper', async () => {
    const { svc, sendEmail } = servicio({ usuarioOverride: { [SONIA_ID]: { ...USUARIOS[SONIA_ID], is_active: false } } });
    const res = await svc.enviarAviso(SONIA_ID, { eventoTipo: 'x', asunto: 'a', texto: 'b' });
    expect(res.skipped).toBe('usuario_no_disponible');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('destinatariosAdministracion: dueño + OWNER/ADMIN activos', async () => {
    const client = clienteFalso({ admins: [{ uid: 10 }, { uid: 11 }] });
    const { svc } = servicio({ client });
    const admins = await svc.destinatariosAdministracion(client, { salonId: 21, businessProfileId: 'bp-1' });
    expect(admins).toEqual([10, 11]);
    const q = client.llamadas[0];
    expect(q.sql).toContain("m.role IN ('OWNER', 'ADMIN')");
    expect(q.params).toEqual([21, 'bp-1']);
  });
});
