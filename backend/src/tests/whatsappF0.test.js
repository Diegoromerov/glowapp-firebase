// backend/src/tests/whatsappF0.test.js
//
// Fase 0 de WhatsApp (Cloud API): firma del webhook, verificación, cifrado de
// tokens, parseo/ingesta de eventos entrantes (idempotencia y resolución de
// salón), outbox con reintentos, y ruta HTTP del webhook.

'use strict';

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

const { verifySignature, verifyChallenge, maskPhone } = require('../services/whatsappSignature');
const { encryptSecret, decryptSecret, generarClave } = require('../services/whatsappCrypto');
const { crearWhatsAppClient, WhatsAppError } = require('../services/whatsappClient');
const { parseWebhook, procesarConCliente } = require('../services/whatsappInboundService');
const { processOutbox } = require('../services/whatsappOutboxService');
const { crearWhatsappWebhookRouter } = require('../routes/whatsappWebhook');

const APP_SECRET = 'secreto-de-prueba-meta';

const loggerSilencioso = { log() {}, warn() {}, error() {} };

function firmar(cuerpo, secreto = APP_SECRET) {
  const hex = crypto.createHmac('sha256', secreto).update(cuerpo).digest('hex');
  return `sha256=${hex}`;
}

describe('whatsappSignature', () => {
  test('firma válida vs cuerpo alterado', () => {
    const cuerpo = Buffer.from(JSON.stringify({ hola: 'mundo' }));
    const header = firmar(cuerpo);
    expect(verifySignature(cuerpo, header, APP_SECRET)).toBe(true);
    expect(verifySignature(Buffer.from('{"hola":"alterado"}'), header, APP_SECRET)).toBe(false);
    expect(verifySignature(cuerpo, header, 'otro-secreto')).toBe(false);
  });

  test('sin secreto, sin header o formato inválido → false', () => {
    expect(verifySignature('x', 'sha256=' + 'a'.repeat(64), '')).toBe(false);
    expect(verifySignature('x', undefined, APP_SECRET)).toBe(false);
    expect(verifySignature('x', 'sha1=abc', APP_SECRET)).toBe(false);
  });

  test('verifyChallenge valida modo y token', () => {
    const q = { 'hub.mode': 'subscribe', 'hub.verify_token': 'tok', 'hub.challenge': '12345' };
    expect(verifyChallenge(q, 'tok')).toBe('12345');
    expect(verifyChallenge(q, 'otro')).toBeNull();
    expect(verifyChallenge({ ...q, 'hub.mode': 'otro' }, 'tok')).toBeNull();
  });

  test('maskPhone enmascara', () => {
    expect(maskPhone('573001234567')).toBe('5730***4567');
    expect(maskPhone('')).toBe('');
  });
});

describe('whatsappCrypto', () => {
  test('cifra y descifra con WHATSAPP_TOKEN_KEY', () => {
    const clave = generarClave();
    const enc = encryptSecret('EAAG-token-secreto', clave);
    expect(enc).not.toContain('EAAG');
    expect(decryptSecret(enc, clave)).toBe('EAAG-token-secreto');
    expect(decryptSecret(enc, generarClave())).toBeNull();
    expect(decryptSecret('basura', clave)).toBeNull();
  });

  test('sin clave no cifra (falla cerrado)', () => {
    expect(() => encryptSecret('x', '   ')).toThrow(/WHATSAPP_TOKEN_KEY/);
  });
});

describe('whatsappClient', () => {
  test('sin configuración lanza NOT_CONFIGURED y no simula', async () => {
    const cliente = crearWhatsAppClient({ env: {}, http: { post: jest.fn() } });
    expect(cliente.isConfigured()).toBe(false);
    await expect(cliente.sendText({ to: '573001234567', text: 'hola' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  test('sendTemplate arma el payload de Meta y devuelve wamid', async () => {
    const post = jest.fn().mockResolvedValue({ data: { messages: [{ id: 'wamid.1' }] } });
    const cliente = crearWhatsAppClient({
      env: {
        META_WHATSAPP_ACCESS_TOKEN: 'token',
        META_WHATSAPP_PHONE_NUMBER_ID: '999',
        META_WHATSAPP_GRAPH_VERSION: 'v21.0',
        META_WHATSAPP_BASE_URL: 'https://graph.facebook.com',
      },
      http: { post },
    });
    const res = await cliente.sendTemplate({
      to: '573001234567',
      templateName: 'recordatorio_cita',
      language: 'es',
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'Laura' }] }],
    });
    expect(res.wamid).toBe('wamid.1');
    const [url, payload, opts] = post.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v21.0/999/messages');
    expect(payload).toMatchObject({
      messaging_product: 'whatsapp',
      to: '573001234567',
      type: 'template',
      template: { name: 'recordatorio_cita', language: { code: 'es' } },
    });
    expect(opts.headers.Authorization).toBe('Bearer token');
  });

  test('error HTTP de Meta se expone como WhatsAppError con status y code', async () => {
    const post = jest.fn().mockRejectedValue({
      response: { status: 400, data: { error: { message: 'Template no aprobada', code: 132000 } } },
    });
    const cliente = crearWhatsAppClient({
      env: { META_WHATSAPP_ACCESS_TOKEN: 't', META_WHATSAPP_PHONE_NUMBER_ID: '999' },
      http: { post },
    });
    await expect(cliente.sendText({ to: '573001234567', text: 'hola' })).rejects.toMatchObject({
      name: 'WhatsAppError',
      status: 400,
      code: '132000',
    });
  });
});

function payloadEntrante({ wamid = 'wamid.in.1', texto = 'Hola quiero cita REF-21', from = '573001234567', phoneId = '555' } = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15550001111', phone_number_id: phoneId },
              messages: [
                { from, id: wamid, timestamp: '1790000000', type: 'text', text: { body: texto } },
              ],
            },
          },
        ],
      },
    ],
  };
}

function clienteEntranteFalso({ salonRef = { rows: [] }, thread = { rows: [{ id: 77 }] } } = {}) {
  const llamadas = [];
  const query = async (sql, params = []) => {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    llamadas.push({ sql: s, params });
    if (/FROM whatsapp_accounts/.test(s)) return { rows: [] };
    if (/FROM salones s/.test(s) && /WHERE s\.id = \$1/.test(s)) return salonRef;
    if (/FROM whatsapp_threads/.test(s) && /SELECT salon_id, tenant_id/.test(s)) return { rows: [] };
    if (/FROM usuarios u/.test(s)) return { rows: [] };
    if (/INSERT INTO whatsapp_threads/.test(s)) return thread;
    if (/INSERT INTO whatsapp_messages/.test(s)) return { rows: [{ id: 1001 }] };
    return { rows: [], rowCount: 0 };
  };
  return { llamadas, query };
}

describe('whatsappInboundService', () => {
  test('parseWebhook extrae mensajes y estados', () => {
    const parsed = parseWebhook(payloadEntrante());
    expect(parsed.mensajes).toHaveLength(1);
    expect(parsed.mensajes[0]).toMatchObject({ wamid: 'wamid.in.1', from: '573001234567', texto: 'Hola quiero cita REF-21' });
    const st = parseWebhook({
      entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.out', status: 'delivered', timestamp: '1' }] } }] }],
    });
    expect(st.estados).toHaveLength(1);
    expect(st.estados[0]).toMatchObject({ wamid: 'wamid.out', status: 'delivered' });
  });

  test('mensaje con REF-21 resuelve salón 21, crea hilo y guarda el mensaje', async () => {
    const client = clienteEntranteFalso({
      salonRef: { rows: [{ salon_id: 21, tenant_id: 'tenant-21' }] },
    });
    const resumen = await procesarConCliente(
      payloadEntrante({ wamid: 'wamid.ref' }),
      client,
      loggerSilencioso
    );
    expect(resumen).toMatchObject({ inbound: 1, duplicados: 0 });
    const insThread = client.llamadas.find((c) => /INSERT INTO whatsapp_threads/.test(c.sql));
    expect(insThread.params).toEqual(['tenant-21', 21, '573001234567']);
    const insMsg = client.llamadas.find((c) => /INSERT INTO whatsapp_messages/.test(c.sql));
    expect(insMsg.params.slice(0, 6)).toEqual(['tenant-21', 21, 77, 'wamid.ref', '573001234567', 'TEXT']);
    expect(JSON.parse(insMsg.params[6])).toMatchObject({ tipo: 'text', texto: 'Hola quiero cita REF-21' });
  });

  test('mensaje sin salón identificable se guarda en whatsapp-shared (sin hilo)', async () => {
    const client = clienteEntranteFalso();
    const resumen = await procesarConCliente(
      payloadEntrante({ wamid: 'wamid.sinsalon', texto: 'Hola, quiero una cita' }),
      client,
      loggerSilencioso
    );
    expect(resumen).toMatchObject({ inbound: 1, sinSalon: 1 });
    expect(client.llamadas.find((c) => /INSERT INTO whatsapp_threads/.test(c.sql))).toBeFalsy();
    const insMsg = client.llamadas.find((c) => /INSERT INTO whatsapp_messages/.test(c.sql));
    expect(insMsg.params[0]).toBe('whatsapp-shared');
    expect(insMsg.params[1]).toBeNull();
  });

  test('duplicado por wamid: ON CONFLICT DO NOTHING devuelve 0 filas → duplicados=1', async () => {
    const client = clienteEntranteFalso({ salonRef: { rows: [{ salon_id: 21, tenant_id: 'tenant-21' }] } });
    client.query = (() => {
      const base = clienteEntranteFalso({ salonRef: { rows: [{ salon_id: 21, tenant_id: 'tenant-21' }] } });
      return async (sql, params = []) => {
        if (/INSERT INTO whatsapp_messages/.test(sql)) return { rows: [] };
        return base.query(sql, params);
      };
    })();
    const resumen = await procesarConCliente(payloadEntrante({ wamid: 'wamid.dup' }), client, loggerSilencioso);
    expect(resumen.duplicados).toBe(1);
    expect(resumen.inbound).toBe(0);
  });

  test('status delivered actualiza el mensaje saliente por wamid', async () => {
    const llamadas = [];
    const client = {
      query: async (sql, params = []) => {
        llamadas.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
        return { rows: [], rowCount: 1 };
      },
    };
    const body = {
      entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.out.1', status: 'delivered', errors: [{ code: 0 }] }] } }] }],
    };
    const resumen = await procesarConCliente(body, client, loggerSilencioso);
    expect(resumen.estados).toBe(1);
    const upd = llamadas.find((c) => /UPDATE whatsapp_messages/.test(c.sql));
    expect(upd.params).toEqual(['DELIVERED', '0', 'wamid.out.1']);
  });
});

function clienteOutbox(filas) {
  const llamadas = [];
  return {
    llamadas,
    query: async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      llamadas.push({ sql: s, params });
      if (/WITH c AS/.test(s)) return { rows: filas };
      return { rows: [], rowCount: 1 };
    },
  };
}

describe('whatsappOutboxService', () => {
  const filaBase = {
    id: 5,
    direction: 'OUT',
    kind: 'TEMPLATE',
    status: 'SENDING',
    attempts: 1,
    phone_e164: '573001234567',
    template_name: 'recordatorio_cita',
    payload: { language: 'es', components: [] },
  };

  test('envía plantilla y marca SENT con wamid', async () => {
    const client = clienteOutbox([filaBase]);
    const waClient = {
      isConfigured: () => true,
      sendTemplate: jest.fn().mockResolvedValue({ wamid: 'wamid.out.1' }),
    };
    const r = await processOutbox({ client, waClient, logger: loggerSilencioso });
    expect(r).toMatchObject({ reclamados: 1, enviados: 1, fallidos: 0 });
    expect(waClient.sendTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '573001234567', templateName: 'recordatorio_cita', language: 'es' })
    );
    const upd = client.llamadas.find((c) => /SET status = 'SENT'/.test(c.sql));
    expect(upd.params).toEqual([5, 'wamid.out.1']);
  });

  test('error 5xx reintenta con backoff (vuelve a QUEUED)', async () => {
    const client = clienteOutbox([filaBase]);
    const waClient = {
      isConfigured: () => true,
      sendTemplate: jest.fn().mockRejectedValue(new WhatsAppError('caído', { status: 503, code: 'HTTP_ERROR' })),
    };
    const r = await processOutbox({ client, waClient, logger: loggerSilencioso, ahora: new Date('2026-12-27T00:00:00Z') });
    expect(r).toMatchObject({ reclamados: 1, reintentos: 1, fallidos: 0 });
    const upd = client.llamadas.find((c) => /SET status = 'QUEUED'/.test(c.sql));
    expect(upd.params[0]).toBe(5);
    expect(upd.params[3]).toBe(1);
  });

  test('error 400 (plantilla inválida) falla sin reintento', async () => {
    const client = clienteOutbox([filaBase]);
    const waClient = {
      isConfigured: () => true,
      sendTemplate: jest.fn().mockRejectedValue(new WhatsAppError('plantilla', { status: 400, code: '132000' })),
    };
    const r = await processOutbox({ client, waClient, logger: loggerSilencioso });
    expect(r).toMatchObject({ fallidos: 1, reintentos: 0 });
    const upd = client.llamadas.find((c) => /SET status = 'FAILED'/.test(c.sql));
    expect(upd.params).toEqual([5, '132000']);
  });

  test('tercer intento fallido con 5xx → FAILED', async () => {
    const client = clienteOutbox([{ ...filaBase, attempts: 3 }]);
    const waClient = {
      isConfigured: () => true,
      sendTemplate: jest.fn().mockRejectedValue(new WhatsAppError('caído', { status: 500 })),
    };
    const r = await processOutbox({ client, waClient, logger: loggerSilencioso });
    expect(r.fallidos).toBe(1);
  });

  test('sin configuración no reclama filas', async () => {
    const client = clienteOutbox([filaBase]);
    const r = await processOutbox({ client, waClient: { isConfigured: () => false }, logger: loggerSilencioso });
    expect(r.omitido).toBe('no_configurado');
    expect(client.llamadas).toHaveLength(0);
  });
});

describe('ruta /api/webhooks/whatsapp', () => {
  function appDePrueba({ procesar, env }) {
    const app = express();
    app.use(
      express.json({
        verify: (req, res, buf) => {
          req.rawBody = Buffer.from(buf);
        },
      })
    );
    app.use('/api/webhooks/whatsapp', crearWhatsappWebhookRouter({ env, procesar, logger: loggerSilencioso }));
    return app;
  }

  test('GET verificación devuelve el challenge con el verify token correcto', async () => {
    const app = appDePrueba({ procesar: jest.fn(), env: { META_WHATSAPP_VERIFY_TOKEN: 'tok' } });
    const ok = await request(app).get(
      '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=tok&hub.challenge=99123'
    );
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('99123');
    const mal = await request(app).get(
      '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=99123'
    );
    expect(mal.status).toBe(403);
  });

  test('POST con firma inválida → 401 y no procesa', async () => {
    const procesar = jest.fn();
    const app = appDePrueba({ procesar, env: { META_WHATSAPP_APP_SECRET: APP_SECRET } });
    const res = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', 'sha256=' + '0'.repeat(64))
      .send(JSON.stringify(payloadEntrante()));
    expect(res.status).toBe(401);
    expect(procesar).not.toHaveBeenCalled();
  });

  test('POST firmado → 200 inmediato y procesa en segundo plano', async () => {
    const procesar = jest.fn().mockResolvedValue({ inbound: 1, duplicados: 0, estados: 0 });
    const app = appDePrueba({ procesar, env: { META_WHATSAPP_APP_SECRET: APP_SECRET } });
    const cuerpo = JSON.stringify(payloadEntrante({ wamid: 'wamid.http' }));
    const res = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', firmar(Buffer.from(cuerpo)))
      .send(cuerpo);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    await new Promise((r) => setImmediate(r));
    expect(procesar).toHaveBeenCalledTimes(1);
    expect(procesar.mock.calls[0][0].entry).toHaveLength(1);
  });
});
