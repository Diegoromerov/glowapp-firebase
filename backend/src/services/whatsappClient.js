// backend/src/services/whatsappClient.js
//
// Cliente HTTP de WhatsApp Cloud API (Meta Graph API v21+), mismo patrón que
// wompiClient.js: configuración por entorno, isConfigured() como compuerta,
// errores tipados y NUNCA simula un envío exitoso si falta configuración.
//
// Envíos:
//   POST {base}/{phone_number_id}/messages
//     type=template → mensaje de plantilla aprobada (recordatorios, confirmaciones)
//     type=text     → respuesta libre dentro de la ventana de 24 h
// Soporta además markRead (marcar leído) y getPhoneStatus (verificación).

'use strict';

const axios = require('axios');

const GRAPH_DEFAULT = 'https://graph.facebook.com';

class WhatsAppError extends Error {
  constructor(message, { status = null, body = null, code = null, cause = null } = {}) {
    super(message);
    this.name = 'WhatsAppError';
    this.status = status;
    this.body = body;
    this.code = code;
    if (cause) this.cause = cause;
  }
}

function crearWhatsAppClient({ env = process.env, http = axios } = {}) {
  const timeout = parseInt(env.WHATSAPP_TIMEOUT_MS || '', 10) || 15000;

  const getToken = () => env.META_WHATSAPP_ACCESS_TOKEN;
  const getPhoneNumberId = (override) => override || env.META_WHATSAPP_PHONE_NUMBER_ID;
  const getGraphVersion = () => env.META_WHATSAPP_GRAPH_VERSION || 'v21.0';
  const getBaseUrl = () => String(env.META_WHATSAPP_BASE_URL || GRAPH_DEFAULT).replace(/\/$/, '');

  const isConfigured = () => Boolean(getToken() && env.META_WHATSAPP_PHONE_NUMBER_ID);

  async function postMensaje(payload, phoneNumberId) {
    if (!isConfigured() && !phoneNumberId) {
      throw new WhatsAppError('WhatsApp Cloud API no configurado (META_WHATSAPP_ACCESS_TOKEN / PHONE_NUMBER_ID).', {
        code: 'NOT_CONFIGURED',
      });
    }
    const token = getToken();
    if (!token) {
      throw new WhatsAppError('Falta META_WHATSAPP_ACCESS_TOKEN.', { code: 'NOT_CONFIGURED' });
    }
    const phoneId = getPhoneNumberId(phoneNumberId);
    if (!phoneId) {
      throw new WhatsAppError('Falta el phone_number_id del WhatsApp.', { code: 'NOT_CONFIGURED' });
    }
    const url = `${getBaseUrl()}/${getGraphVersion()}/${phoneId}/messages`;
    try {
      const resp = await http.post(url, payload, {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        timeout,
      });
      const data = resp && resp.data ? resp.data : {};
      const wamid = data.messages && data.messages[0] ? data.messages[0].id : null;
      if (!wamid) {
        throw new WhatsAppError('Respuesta de WhatsApp sin id de mensaje.', {
          status: resp && resp.status,
          body: data,
          code: 'NO_WAMID',
        });
      }
      return { wamid, raw: data };
    } catch (e) {
      if (e instanceof WhatsAppError) throw e;
      const status = e.response ? e.response.status : null;
      const body = e.response ? e.response.data : null;
      const detalle =
        (body && body.error && (body.error.message || body.error.code)) || e.message || 'Error de red';
      throw new WhatsAppError(`WhatsApp API: ${detalle}`, {
        status,
        body,
        code: body && body.error && body.error.code != null ? String(body.error.code) : 'HTTP_ERROR',
        cause: e,
      });
    }
  }

  /**
   * Envía una plantilla aprobada. `components` sigue el formato de Meta
   * ({type:'body', parameters:[{type:'text', text:'...'}]}) y `language`
   * el locale aprobado (p. ej. 'es' o 'es_MX'; confirmar cuál admite Meta).
   */
  async function sendTemplate({ to, templateName, language = 'es', components, phoneNumberId } = {}) {
    if (!to || !templateName) throw new WhatsAppError('to y templateName son obligatorios.', { code: 'INVALID_ARGS' });
    const template = { name: templateName, language: { code: language } };
    if (Array.isArray(components) && components.length) template.components = components;
    return postMensaje(
      { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template },
      phoneNumberId
    );
  }

  /** Envía texto libre (solo válido dentro de la ventana de 24 h). */
  async function sendText({ to, text, phoneNumberId, previewUrl = false } = {}) {
    if (!to || !text) throw new WhatsAppError('to y text son obligatorios.', { code: 'INVALID_ARGS' });
    return postMensaje(
      { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { body: String(text), preview_url: !!previewUrl } },
      phoneNumberId
    );
  }

  /** Marca como leído un mensaje entrante (opcional; no es obligatorio). */
  async function markRead({ messageId, phoneNumberId } = {}) {
    if (!messageId) throw new WhatsAppError('messageId es obligatorio.', { code: 'INVALID_ARGS' });
    return postMensaje({ messaging_product: 'whatsapp', status: 'read', message_id: messageId }, phoneNumberId);
  }

  return {
    isConfigured,
    getGraphVersion,
    sendTemplate,
    sendText,
    markRead,
    _postMensaje: postMensaje,
  };
}

const defaultClient = crearWhatsAppClient();

module.exports = {
  WhatsAppError,
  crearWhatsAppClient,
  sendTemplate: defaultClient.sendTemplate,
  sendText: defaultClient.sendText,
  markRead: defaultClient.markRead,
  isConfigured: defaultClient.isConfigured,
  getGraphVersion: defaultClient.getGraphVersion,
};
