// backend/src/tests/whatsappF1.test.js
//
// Fase 1 de WhatsApp: plantillas de recordatorio (render + botones), cron que
// encola 24 h / 2 h con opt-in, respuesta de botones Confirmar / Cancelar y
// actualización del ledger por la outbox.

'use strict';

const {
  normalizarTelefono,
  sufijoTelefono,
  formatearFechaHora,
  construirComponentesRecordatorio,
  nombrePlantilla,
  idiomaPlantilla,
} = require('../services/whatsappTemplates');
const {
  encolarRecordatorios,
  procesarRespuestaBoton,
} = require('../services/whatsappReminderService');
const { parseWebhook, procesarConCliente } = require('../services/whatsappInboundService');
const { processOutbox } = require('../services/whatsappOutboxService');

const loggerSilencioso = { log() {}, warn() {}, error() {} };
const cuotaOk = { consumeUsage: async () => ({ allowed: true, plan: 'BASIC', limit: 500 }) };

describe('whatsappTemplates', () => {
  test('normaliza teléfonos colombianos y rechaza basura', () => {
    expect(normalizarTelefono('300 123 4567')).toBe('573001234567');
    expect(normalizarTelefono('+57 300 123 4567')).toBe('573001234567');
    expect(normalizarTelefono('12345')).toBeNull();
    expect(normalizarTelefono('')).toBeNull();
    expect(normalizarTelefono(null)).toBeNull();
    expect(sufijoTelefono('+57 300 123 4567')).toBe('3001234567');
  });

  test('formatea la fecha en hora de Colombia', () => {
    // 2026-12-28T20:30:00Z = 3:30 p. m. en Bogotá
    const texto = formatearFechaHora(new Date('2026-12-28T20:30:00Z'));
    expect(texto).toContain('28');
    expect(texto).toContain('diciembre');
    expect(texto).toMatch(/3:30/);
    expect(texto).toMatch(/p\.\s?m\./);
    expect(formatearFechaHora('no-es-fecha')).toBe('');
  });

  test('componentes de recordatorio: 5 variables + 2 botones rápidos con payloads', () => {
    const comps = construirComponentesRecordatorio({
      bookingId: 123,
      clienteNombre: '  Laura   Gómez ',
      servicio: 'Manicure',
      profesional: 'Ana',
      fechaHora: 'lunes, 28 de diciembre, 3:30 p. m.',
      salon: 'Glow Studio - Cra 10 #20-30',
    });
    expect(comps).toHaveLength(3);
    expect(comps[0].type).toBe('body');
    expect(comps[0].parameters.map((p) => p.text)).toEqual([
      'Laura Gómez',
      'Manicure',
      'Ana',
      'lunes, 28 de diciembre, 3:30 p. m.',
      'Glow Studio - Cra 10 #20-30',
    ]);
    expect(comps[1]).toMatchObject({
      type: 'button',
      sub_type: 'quick_reply',
      index: '0',
      parameters: [{ type: 'payload', payload: 'CONFIRM:123' }],
    });
    expect(comps[2]).toMatchObject({
      index: '1',
      parameters: [{ type: 'payload', payload: 'CANCEL:123' }],
    });
    // Valores vacíos no rompen la plantilla; sin bookingId no se arma.
    expect(construirComponentesRecordatorio({ bookingId: 1 }).every((c) => c.type));
    expect(construirComponentesRecordatorio({ clienteNombre: 'x' })).toBeNull();
  });

  test('nombre e idioma de plantilla configurables por entorno', () => {
    expect(nombrePlantilla('APPOINTMENT_24H', {})).toBe('recordatorio_cita_24h');
    expect(nombrePlantilla('APPOINTMENT_2H', {})).toBe('recordatorio_cita_2h');
    expect(nombrePlantilla('APPOINTMENT_2H', { META_WHATSAPP_TEMPLATE_2H: 'cita_2h_co' })).toBe('cita_2h_co');
    expect(nombrePlantilla('OTRO', {})).toBeNull();
    expect(idiomaPlantilla({})).toBe('es_CO');
    expect(idiomaPlantilla({ META_WHATSAPP_TEMPLATE_LANG: 'es_MX' })).toBe('es_MX');
  });
});

function filaCandidata(over = {}) {
  return {
    booking_id: 501,
    business_profile_id: 'bp-1',
    salon_id: 21,
    tenant_id: 'tenant-21',
    servicio: 'Manicure',
    cliente_nombre: 'Laura',
    client_phone: '3001234567',
    profesional: 'Ana',
    salon_nombre: 'Glow Studio',
    salon_direccion: 'Cra 10 #20-30',
    scheduled_at: new Date('2026-12-28T20:30:00Z'),
    ...over,
  };
}

function clienteEncolar({ candidatos = [filaCandidata()], claim = { rows: [{ id: 900 }] } } = {}) {
  const llamadas = [];
  const query = async (sql, params = []) => {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    llamadas.push({ sql: s, params });
    if (/^SELECT b\.id AS booking_id/.test(s)) {
      // devuelve candidatos solo para la primera ventana llamada
      return { rows: candidatos };
    }
    if (/INSERT INTO booking_reminder_deliveries/.test(s)) return claim;
    if (/INSERT INTO whatsapp_messages/.test(s)) return { rows: [{ id: 1 }] };
    return { rows: [], rowCount: 0 };
  };
  return { llamadas, query };
}

describe('whatsappReminderService.encolarRecordatorios', () => {
  test('encola plantilla UTILITY para las dos ventanas con ledger PENDING', async () => {
    const client = clienteEncolar();
    // segunda ventana sin candidatos para contar una sola vez
    let n = 0;
    const original = client.query;
    client.query = async (sql, params) => {
      if (/^SELECT b\.id AS booking_id/.test(String(sql).replace(/\s+/g, ' ').trim())) {
        n += 1;
        if (n > 1) return { rows: [] };
      }
      return original(sql, params);
    };
    const res = await encolarRecordatorios({ client, ahora: new Date('2026-12-27T20:30:00Z'), env: {}, logger: loggerSilencioso, cuota: cuotaOk });
    expect(res).toMatchObject({ revisados: 1, encolados: 1 });

    const sel = client.llamadas.find((c) => /^SELECT b\.id AS booking_id/.test(c.sql));
    expect(sel.params.slice(0, 4)).toEqual(['APPOINTMENT_24H', expect.any(Date), 2, 24]);
    expect(sel.sql).toContain('whatsapp_optins');
    expect(sel.sql).toContain("b.estado::text IN ('CONFIRMADA', 'PENDIENTE_PAGO')");

    const ledger = client.llamadas.find((c) => /INSERT INTO booking_reminder_deliveries/.test(c.sql));
    expect(ledger.params).toEqual(['bp-1', 501, 'APPOINTMENT_24H', expect.any(Date)]);
    expect(ledger.sql).toContain("channel, provider, status");
    expect(ledger.sql).toContain("'WHATSAPP', 'META', 'PENDING'");

    const msg = client.llamadas.find((c) => /INSERT INTO whatsapp_messages/.test(c.sql));
    expect(msg.sql).toContain("'OUT'");
    expect(msg.sql).toContain("'TEMPLATE'");
    expect(msg.sql).toContain("'UTILITY'");
    expect(msg.sql).toContain("'QUEUED'");
    expect(msg.params.slice(0, 4)).toEqual(['tenant-21', 21, '573001234567', 'recordatorio_cita_24h']);
    const payload = JSON.parse(msg.params[4]);
    expect(payload).toMatchObject({ language: 'es_CO', delivery_id: 900, booking_id: 501 });
    expect(payload.components[1].parameters[0].payload).toBe('CONFIRM:501');
  });

  test('no encola si el ledger ya estaba registrado o el teléfono es inválido', async () => {
    const client = clienteEncolar({ claim: { rows: [] } });
    const res = await encolarRecordatorios({ client, ahora: new Date(), env: {}, logger: loggerSilencioso, cuota: cuotaOk });
    expect(res.encolados).toBe(0);
    expect(res.yaRegistrados).toBeGreaterThan(0);
    expect(client.llamadas.find((c) => /INSERT INTO whatsapp_messages/.test(c.sql))).toBeFalsy();

    const sinTel = clienteEncolar({ candidatos: [filaCandidata({ client_phone: 'abc' })] });
    const r2 = await encolarRecordatorios({ client: sinTel, ahora: new Date(), env: {}, logger: loggerSilencioso, cuota: cuotaOk });
    expect(r2.encolados).toBe(0);
    expect(r2.sinTelefono).toBeGreaterThan(0);
  });

  test('un error de SQL en una ventana se registra y no tumba la otra', async () => {
    const errores = [];
    let n = 0;
    const client = {
      query: async (sql) => {
        const s = String(sql).replace(/\s+/g, ' ').trim();
        if (/^SELECT b\.id AS booking_id/.test(s)) {
          n += 1;
          if (n === 1) throw new Error('boom');
          return { rows: [] };
        }
        return { rows: [], rowCount: 0 };
      },
    };
    const logger = { ...loggerSilencioso, error: (m) => errores.push(m) };
    const res = await encolarRecordatorios({ client, ahora: new Date(), env: {}, logger, cuota: cuotaOk });
    expect(res.encolados).toBe(0);
    expect(errores.some((m) => /wa_rem_error/.test(m))).toBe(true);
  });
});

function clienteBoton({ cita = { rows: [{ id: 501, estado: 'CONFIRMADA', scheduled_at: '2026-12-28T20:30:00Z', servicio: 'Manicure', salon_nombre: 'Glow Studio' }] }, update = { rowCount: 1 } } = {}) {
  const llamadas = [];
  const query = async (sql, params = []) => {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    llamadas.push({ sql: s, params });
    if (/^SELECT b\.id, b\.estado::text AS estado/.test(s)) return cita;
    if (/^UPDATE bookings/.test(s)) return update;
    if (/INSERT INTO whatsapp_messages/.test(s)) return { rows: [{ id: 2 }] };
    return { rows: [], rowCount: 0 };
  };
  return { llamadas, query };
}

describe('whatsappReminderService.procesarRespuestaBoton', () => {
  test('CONFIRM confirma la cita del salón del hilo y responde texto', async () => {
    const client = clienteBoton();
    const res = await procesarRespuestaBoton({
      client,
      payloadBoton: 'CONFIRM:501',
      salonId: 21,
      tenantId: 'tenant-21',
      threadId: 77,
      from: '573001234567',
      logger: loggerSilencioso,
    });
    expect(res).toMatchObject({ accion: 'CONFIRM', aplicada: true, bookingId: 501 });
    const upd = client.llamadas.find((c) => /^UPDATE bookings/.test(c.sql));
    expect(upd.sql).toContain("estado = 'CONFIRMADA'");
    expect(upd.params).toEqual([501, 21]);
    const out = client.llamadas.find((c) => /INSERT INTO whatsapp_messages/.test(c.sql));
    expect(out.sql).toContain("'OUT'");
    expect(out.sql).toContain("'TEXT'");
    expect(out.params).toEqual(['tenant-21', 21, 77, '573001234567', expect.any(String)]);
    expect(JSON.parse(out.params[4]).text).toMatch(/quedó confirmada/);
  });

  test('CANCEL cancela con cancelado_por CLIENTE', async () => {
    const client = clienteBoton();
    const res = await procesarRespuestaBoton({
      client,
      payloadBoton: 'CANCEL:501',
      salonId: 21,
      tenantId: 'tenant-21',
      from: '573001234567',
      logger: loggerSilencioso,
    });
    expect(res).toMatchObject({ accion: 'CANCEL', aplicada: true });
    const upd = client.llamadas.find((c) => /^UPDATE bookings/.test(c.sql));
    expect(upd.sql).toContain("estado = 'CANCELADA', cancelado_por = 'CLIENTE'");
    expect(upd.sql).toContain('AND salon_id = $2');
  });

  test('cita de otro salón o ya cancelada no se toca y responde genérico', async () => {
    const otroSalon = clienteBoton({ cita: { rows: [] } });
    const r1 = await procesarRespuestaBoton({
      client: otroSalon,
      payloadBoton: 'CONFIRM:501',
      salonId: 21,
      tenantId: 't',
      from: '573001234567',
      logger: loggerSilencioso,
    });
    expect(r1).toMatchObject({ accion: 'CONFIRM', aplicada: false, motivo: 'no_encontrada' });
    expect(otroSalon.llamadas.find((c) => /^UPDATE bookings/.test(c.sql))).toBeFalsy();
    expect(JSON.parse(otroSalon.llamadas.find((c) => /INSERT INTO whatsapp_messages/.test(c.sql)).params[4]).text)
      .toMatch(/No pudimos actualizar/);

    const cancelada = clienteBoton({
      cita: { rows: [{ id: 501, estado: 'CANCELADA', scheduled_at: '2026-12-28T20:30:00Z', servicio: 'Manicure', salon_nombre: 'G' }] },
    });
    const r2 = await procesarRespuestaBoton({
      client: cancelada,
      payloadBoton: 'CONFIRM:501',
      salonId: 21,
      tenantId: 't',
      from: '573001234567',
      logger: loggerSilencioso,
    });
    expect(r2.aplicada).toBe(false);
    expect(cancelada.llamadas.find((c) => /^UPDATE bookings/.test(c.sql))).toBeFalsy();
  });

  test('payload desconocido o sin salón no hace nada', async () => {
    const client = clienteBoton();
    const r = await procesarRespuestaBoton({ client, payloadBoton: 'OTRO:1', salonId: 21, tenantId: 't', logger: loggerSilencioso });
    expect(r.accion).toBeNull();
    expect(client.llamadas).toHaveLength(0);
  });
});

describe('webhook: respuesta rápida de plantilla', () => {
  test('parseWebhook extrae el payload del botón', () => {
    const body = {
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '123456123' },
            messages: [{
              from: '573001234567', id: 'wamid.btn', timestamp: '1790000000', type: 'button',
              button: { text: 'Confirmar', payload: 'CONFIRM:501' },
            }],
          },
        }],
      }],
    };
    const p = parseWebhook(body);
    expect(p.mensajes[0]).toMatchObject({ boton: 'Confirmar', botonPayload: 'CONFIRM:501', tipo: 'button' });
  });

  test('botón con hilo del salón actualiza la cita (integración con inbound)', async () => {
    const llamadas = [];
    const query = async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      llamadas.push({ s, params });
      if (/FROM whatsapp_accounts/.test(s)) return { rows: [] };
      if (/FROM whatsapp_threads .*WHERE phone_e164/.test(s)) return { rows: [{ salon_id: 21, tenant_id: 'tenant-21' }] };
      if (/INSERT INTO whatsapp_threads/.test(s)) return { rows: [{ id: 77 }] };
      if (/INSERT INTO whatsapp_messages/.test(s)) return { rows: [{ id: 10 }] };
      if (/^SELECT b\.id, b\.estado::text AS estado/.test(s)) {
        return { rows: [{ id: 501, estado: 'CONFIRMADA', scheduled_at: '2026-12-28T20:30:00Z', servicio: 'Manicure', salon_nombre: 'Glow' }] };
      }
      if (/^UPDATE bookings/.test(s)) return { rowCount: 1 };
      return { rows: [], rowCount: 0 };
    };
    const body = {
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: '123456123' },
            messages: [{ from: '573001234567', id: 'wamid.btn2', timestamp: '1790000000', type: 'button', button: { text: 'Cancelar', payload: 'CANCEL:501' } }],
          },
        }],
      }],
    };
    const resumen = await procesarConCliente(body, { query }, loggerSilencioso);
    expect(resumen.inbound).toBe(1);
    const upd = llamadas.find((c) => /^UPDATE bookings/.test(c.s));
    expect(upd).toBeTruthy();
    expect(upd.s).toContain("estado = 'CANCELADA'");
  });
});

describe('outbox actualiza el ledger del recordatorio', () => {
  test('SENT escribe provider_message_id; 400 marca FAILED el ledger', async () => {
    const llamadas = [];
    let fila = {
      id: 1, kind: 'TEMPLATE', phone_e164: '573001234567', template_name: 'recordatorio_cita_24h',
      attempts: 1, payload: { delivery_id: 900, language: 'es_CO', components: [] },
    };
    const client = {
      query: async (sql, params = []) => {
        const s = String(sql).replace(/\s+/g, ' ').trim();
        llamadas.push({ s, params });
        if (/WITH c AS/.test(s)) return { rows: [fila] };
        return { rows: [], rowCount: 1 };
      },
    };
    const ok = { isConfigured: () => true, sendTemplate: jest.fn().mockResolvedValue({ wamid: 'wamid.out.1' }) };
    const r = await processOutbox({ client, waClient: ok, logger: loggerSilencioso });
    expect(r.enviados).toBe(1);
    const ledger = llamadas.find((c) => /UPDATE booking_reminder_deliveries/.test(c.s) && /status = 'SENT'/.test(c.s));
    expect(ledger.params).toEqual([900, 'wamid.out.1']);

    llamadas.length = 0;
    const bad = { isConfigured: () => true, sendTemplate: jest.fn().mockRejectedValue({ status: 400, code: '132000', message: 'plantilla' }) };
    const r2 = await processOutbox({ client, waClient: bad, logger: loggerSilencioso });
    expect(r2.fallidos).toBe(1);
    const ledgerFail = llamadas.find((c) => /UPDATE booking_reminder_deliveries/.test(c.s) && /status = 'FAILED'/.test(c.s));
    expect(ledgerFail.params).toEqual([900, '132000']);
  });
});

describe('cuota WHATSAPP_MESSAGES', () => {
  test('sin cupo: el claim queda SKIPPED y no se encola mensaje', async () => {
    const avisos = [];
    const client = clienteEncolar();
    const log = { ...loggerSilencioso, warn: (m) => avisos.push(m) };
    const cuota = { consumeUsage: jest.fn().mockResolvedValue({ allowed: false, reason: 'Límite excedido', plan: 'BASIC', limit: 500 }) };
    const res = await encolarRecordatorios({ client, ahora: new Date(), env: {}, logger: log, cuota });
    expect(res.encolados).toBe(0);
    expect(res.omitidosCuota).toBeGreaterThan(0);
    expect(cuota.consumeUsage).toHaveBeenCalledWith('bp-1', 'WHATSAPP_MESSAGES', 1);
    const skip = client.llamadas.find((c) => /UPDATE booking_reminder_deliveries/.test(c.sql) && /SKIPPED/.test(c.sql));
    expect(skip).toBeTruthy();
    expect(skip.sql).toContain('CUOTA_AGOTADA');
    expect(client.llamadas.find((c) => /INSERT INTO whatsapp_messages/.test(c.sql))).toBeFalsy();
    expect(avisos.some((m) => /wa_rem_cuota/.test(m))).toBe(true);
  });

  test('error del medidor no bloquea el envío (se registra y sigue)', async () => {
    const errores = [];
    const client = clienteEncolar();
    const log = { ...loggerSilencioso, error: (m) => errores.push(m) };
    const cuota = { consumeUsage: jest.fn().mockRejectedValue(new Error('db caida')) };
    const res = await encolarRecordatorios({ client, ahora: new Date(), env: {}, logger: log, cuota });
    expect(res.encolados).toBeGreaterThan(0);
    expect(errores.some((m) => /wa_rem_cuota_error/.test(m))).toBe(true);
  });
});
