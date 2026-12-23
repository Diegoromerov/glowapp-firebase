// backend/src/controllers/chatController.js
const { sequelize } = require('../config/database');
const { QueryTypes } = require('sequelize');
const { processAssistantMessage, AI_USER_ID } = require('../services/geminiService');
const { notifyUserChatMessage } = require('../services/websocketService');
const { pool } = require('../config/db');
const tenantRouting = require('../config/tenantRouting');

// GET /api/chat/conversations → Listar conversaciones activas
exports.getConversations = async (req, res) => {
  try {
    const userId = req.user.id;

    const query = `
      SELECT DISTINCT ON (conversation_partner_id)
        m.conversation_partner_id,
        u.nombre as partner_name,
        u.foto_url as partner_avatar,
        CASE WHEN u.rol = 'PRESTADOR' THEN 'provider' ELSE 'client' END as partner_role,
        m.message as last_message,
        m.created_at as last_message_time,
        m.sender_id,
        (
          SELECT COUNT(*)::int 
          FROM messages 
          WHERE sender_id = m.conversation_partner_id 
            AND receiver_id = :userId 
            AND is_read = false
        ) as unread_count
      FROM (
        SELECT 
          CASE WHEN sender_id = :userId THEN receiver_id ELSE sender_id END as conversation_partner_id,
          message,
          created_at,
          sender_id
        FROM messages
        WHERE sender_id = :userId OR receiver_id = :userId
        ORDER BY created_at DESC
      ) m
      JOIN usuarios u ON u.id = m.conversation_partner_id
      ORDER BY m.conversation_partner_id, m.created_at DESC;
    `;

    // El interlocutor suele ser de otro inquilino: con el contexto del usuario,
    // RLS oculta su fila en `usuarios` y el JOIN deja la lista de conversaciones
    // VACÍA aunque los mensajes existan. El WHERE ya limita a los mensajes del
    // propio usuario, así que leer con rol de sistema no amplía nada.
    const results = await sequelize.transaction(async (t) => {
      await sequelize.query('SET LOCAL ROLE app_system', { transaction: t });
      return sequelize.query(query, {
        replacements: { userId },
        type: QueryTypes.SELECT,
        transaction: t,
      });
    });
    
    const conversations = results.map(row => ({
      ...row,
      conversation_partner_id: row.conversation_partner_id.toString()
    }));

    conversations.sort((a, b) => new Date(b.last_message_time) - new Date(a.last_message_time));

    res.json({
      success: true,
      count: conversations.length,
      data: conversations
    });
  } catch (error) {
    console.error('❌ ERROR EN GET /api/chat/conversations:', error);
    res.status(500).json({ error: 'Error al obtener conversaciones' });
  }
};

// GET /api/chat/messages/:partnerId → Historial de mensajes con un socio
exports.getMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const partnerId = req.params.partnerId;
    const resolvedPartnerId = (partnerId === '0' || partnerId === '00000000-0000-0000-0000-000000000000' || partnerId === AI_USER_ID.toString()) ? 0 : parseInt(partnerId);
    if (isNaN(resolvedPartnerId)) {
      return res.status(400).json({ error: 'El ID de socio no es un identificador válido' });
    }

    const query = `
      SELECT id, sender_id, receiver_id, message, is_read, created_at
      FROM messages
      WHERE (sender_id = :userId AND receiver_id = :resolvedPartnerId)
         OR (sender_id = :resolvedPartnerId AND receiver_id = :userId)
      ORDER BY created_at ASC;
    `;
    const results = await sequelize.query(query, {
      replacements: { userId, resolvedPartnerId },
      type: QueryTypes.SELECT
    });
    
    const formattedMessages = results.map(row => ({
      ...row,
      sender_id: row.sender_id.toString(),
      receiver_id: row.receiver_id.toString()
    }));

    res.json({
      success: true,
      count: formattedMessages.length,
      data: formattedMessages
    });
  } catch (error) {
    console.error('❌ ERROR EN GET /api/chat/messages/:partnerId:', error);
    res.status(500).json({ error: 'Error al obtener mensajes' });
  }
};

// POST /api/chat/messages → Enviar un mensaje
exports.sendMessage = async (req, res) => {
  try {
    const senderId = req.user.id;
    const { receiver_id, message, image_path } = req.body;

    if (!receiver_id || !message || message.trim() === '') {
      return res.status(400).json({ error: 'receiver_id y message son obligatorios' });
    }

    const targetReceiver = (receiver_id === '0' || receiver_id === '00000000-0000-0000-0000-000000000000' || receiver_id === AI_USER_ID.toString()) ? 0 : parseInt(receiver_id);
    if (isNaN(targetReceiver)) {
      return res.status(400).json({ error: 'El ID de receptor no es un identificador válido' });
    }

    // Sistema de Detección y Prevención de Evasión (Anti-Circumvention Filter)
    const onlyDigits = message.replace(/\D/g, '');
    const containsPhone = /3[0-9]{9}|60[0-9]{8}/.test(onlyDigits);
    const containsEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(message);
    const containsSocial = /@[a-zA-Z0-9_._]+/.test(message);
    
    const forbiddenPatterns = [
      'por fuera', 'pago directo', 'pago en efectivo', 'efectivo directo', 
      'whatsapp', 'wpp', 'escríbame', 'escribame', 'nequi directo', 
      'transferencia directa', 'llámeme', 'llamame', 'escríbeme', 'escribeme',
      'mi cel', 'mi número', 'mi numero', 'número de contacto', 'numero de contacto'
    ];
    
    const lowerMessage = message.toLowerCase();
    const containsForbiddenPattern = forbiddenPatterns.some(pat => lowerMessage.includes(pat));

    if (targetReceiver !== 0) {
      if (containsPhone || containsEmail || containsSocial || containsForbiddenPattern) {
        return res.status(400).json({ 
          error: 'Por motivos de seguridad y políticas de la plataforma, no está permitido compartir información de contacto directo (teléfonos, correos, redes sociales) ni negociar pagos externos fuera de la aplicación. Por favor, mantenga su comunicación y transacciones dentro de Belleza App.' 
        });
      }
    }

    const query = `
      INSERT INTO messages (sender_id, receiver_id, message)
      VALUES (:senderId, :targetReceiver, :message)
      RETURNING id, sender_id, receiver_id, message, is_read, created_at;
    `;
    const results = await sequelize.query(query, {
      replacements: { senderId, targetReceiver, message: message.trim() },
      type: QueryTypes.INSERT
    });
    
    // results en INSERT en pg retorna [rows, metadata]
    const row = results?.[0]?.[0];
    if (!row) {
      return res.status(500).json({ error: 'No se pudo registrar el mensaje' });
    }
    const formatted = {
      ...row,
      sender_id: row.sender_id.toString(),
      receiver_id: row.receiver_id.toString()
    };

    res.status(201).json({
      success: true,
      data: formatted
    });

    // Notificar al receptor en tiempo real vía WebSocket
    notifyUserChatMessage(targetReceiver, formatted);

    if (targetReceiver === 0) {
      const senderRole = req.user?.rol || 'client';
      // SaaS metrics and Aura business tools use the canonical business profile
      // from the verified session, never the legacy numeric tenant partition.
      const senderTenantId = req.user?.businessProfileId || null;
      const tenantId = req.user?.tenant_id ?? null;

      // El asistente corre DESPUÉS de responder. La transacción de la petición
      // ya hizo COMMIT y soltó su conexión: el app.tenant_id local se perdió y,
      // bajo RLS (FORCE), las consultas del asistente devuelven 0 filas —
      // respondía "0 citas" y "catálogo de servicios vacío" aunque hubiera
      // datos. Se le abre su propia transacción con el tenant del usuario.
      const ejecutarAsistente = async () => {
        try {
          if (tenantRouting.isPerRequestTransactionEnabled() && typeof pool.connect === 'function') {
            await tenantRouting.runInTenantTransaction(
              { pool },
              tenantId,
              senderId,
              () => processAssistantMessage(senderId, message.trim(), image_path, senderRole, senderTenantId)
            );
          } else {
            await processAssistantMessage(senderId, message.trim(), image_path, senderRole, senderTenantId);
          }
        } catch (err) {
          console.error('❌ Error en procesamiento asíncrono del Asistente de IA:', err);
        }
      };

      ejecutarAsistente();
    }

  } catch (error) {
    console.error('❌ ERROR EN POST /api/chat/messages:', error);
    res.status(500).json({ error: 'Error al enviar el mensaje' });
  }
};

// POST /api/chat/aura/confirm → confirma o rechaza una propuesta creada desde
// el Co-Pilot (tool propose_salon_action). Reutiliza confirmAura de Aura F3.
exports.confirmAuraAction = async (req, res) => {
  try {
    const token = String((req.body || {}).token || '').trim().slice(0, 64);
    const confirmar = (req.body || {}).confirmar !== false;
    if (!token) return res.status(400).json({ success: false, error: 'token inválido.' });

    const propRes = await pool.query(
      `SELECT a.salon_id, a.user_id, a.estado, a.accion, s.business_profile_id
         FROM salon_aura_actions a
         JOIN salones s ON s.id = a.salon_id
        WHERE a.token = $1
        LIMIT 1`,
      [token]
    );
    const prop = propRes.rows[0];
    if (!prop) return res.status(404).json({ success: false, error: 'La propuesta no existe.' });
    if (Number(prop.user_id) !== Number(req.user.id)) {
      return res.status(403).json({ success: false, error: 'Esta propuesta la pidió otro usuario.' });
    }

    const memRes = await pool.query(
      `SELECT role, sub_rol FROM memberships
        WHERE business_profile_id = $1 AND user_id = $2 AND status = 'ACTIVE'
        LIMIT 1`,
      [prop.business_profile_id, req.user.id]
    );
    const mem = memRes.rows[0];
    if (!mem) {
      return res.status(403).json({ success: false, error: 'No tienes una membresía activa en el salón.' });
    }

    const auraSalonController = require('./auraSalonController');
    let capturado = null;
    const fakeReq = {
      user: req.user,
      params: { salonId: String(prop.salon_id) },
      salonId: Number(prop.salon_id),
      salonMembership: {
        user_id: req.user.id,
        sub_rol: mem.sub_rol,
        role: mem.role,
        business_profile_id: prop.business_profile_id,
      },
      body: { token, confirmar },
    };
    const fakeRes = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { capturado = { status: this.statusCode, body }; return this; },
    };
    await auraSalonController.confirmAura(fakeReq, fakeRes);
    if (!capturado) return res.status(500).json({ success: false, error: 'Aura no respondió.' });

    // El resultado queda en el historial como mensaje de Aura (sender 0).
    if (capturado.status < 400 && capturado.body && capturado.body.success === true) {
      const b = capturado.body;
      const lineas = [String(b.texto || '')];
      for (const d of b.detalle || []) lineas.push(String(d));
      const texto = lineas.filter((s) => s && s.trim()).join('\n');
      if (texto) {
        try {
          await pool.query(
            `INSERT INTO messages (sender_id, receiver_id, message) VALUES (0, $1, $2)`,
            [req.user.id, texto]
          );
        } catch (e) {
          console.error('⚠️ No se pudo guardar el mensaje de Aura:', e.message);
        }
      }
    }
    return res.status(capturado.status).json(capturado.body);
  } catch (error) {
    console.error('❌ ERROR confirmAuraAction:', error.message);
    return res.status(500).json({ success: false, error: 'Aura no pudo confirmar la acción.' });
  }
};

// PATCH /api/chat/messages/:partnerId/read → Marcar mensajes recibidos como leídos
exports.readMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const partnerId = req.params.partnerId;
    const resolvedPartnerId = (partnerId === '0' || partnerId === '00000000-0000-0000-0000-000000000000' || partnerId === AI_USER_ID.toString()) ? 0 : parseInt(partnerId);
    if (isNaN(resolvedPartnerId)) {
      return res.status(400).json({ error: 'El ID de socio no es un identificador válido' });
    }

    const query = `
      UPDATE messages
      SET is_read = true
      WHERE sender_id = :resolvedPartnerId AND receiver_id = :userId AND is_read = false
      RETURNING id;
    `;
    const results = await sequelize.query(query, {
      replacements: { resolvedPartnerId, userId },
      type: QueryTypes.UPDATE
    });
    
    // En UPDATE, pg retorna [rows, metadata] o similar
    const rows = results?.[0] || [];
    res.json({
      success: true,
      count: rows.length
    });
  } catch (error) {
    console.error('❌ ERROR EN PATCH /api/chat/messages/:partnerId/read:', error);
    res.status(500).json({ error: 'Error al marcar mensajes como leídos' });
  }
};
