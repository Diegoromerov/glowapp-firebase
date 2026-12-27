// backend/src/services/salonActionService.js
// Acciones de escritura propuestas desde el Co-Pilot IA (Aura Business Engine).
// Igual que Aura F3 de la barra: la propuesta se guarda en salon_aura_actions
// con estado PROPUESTA y un token de un solo uso; el usuario confirma desde el
// chat (POST /api/chat/aura/confirm) y solo entonces se ejecuta.
// El cliente recibido debe ser de sistema (app_system / BYPASSRLS) porque
// salon_aura_actions tiene RLS por tenant.

'use strict';

const crypto = require('crypto');
const { cop, rangoDe } = require('./salonDataService');

const ROLES_CAJA = ['DUEÑO', 'ADMINISTRADOR', 'RECEPCIONISTA', 'MANAGER'];
const ROLES_ADMIN = ['DUEÑO', 'ADMINISTRADOR'];
const ROLES_AGENDA = ['DUEÑO', 'ADMINISTRADOR', 'RECEPCIONISTA', 'MANAGER'];
const METODOS_PAGO = ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA'];
const CONCEPTOS_CAJA = ['SERVICIO', 'PRODUCTO', 'PROPINA', 'ALQUILER', 'COMISION', 'INSUMO', 'NOMINA', 'OTRO'];
const TITULOS = {
  agendar_cita: 'Agendar cita',
  caja_movimiento: 'Registrar movimiento en Caja',
  adelanto: 'Registrar adelanto (vale)',
  walk_in: 'Registrar servicio sin cita',
};

function numero(valor) {
  if (typeof valor === 'number') return valor;
  const s = String(valor === undefined || valor === null ? '' : valor).replace(/[^0-9.-]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function metodoPago(valor) {
  const m = String(valor || 'EFECTIVO').trim().toUpperCase();
  return METODOS_PAGO.includes(m) ? m : 'EFECTIVO';
}

function normalizar(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

/** Busca trabajador activo del salón por user_id o por nombre (parcial). */
async function buscarTrabajador(client, ctx, { workerUserId, workerNombre }) {
  const r = await client.query(
    `SELECT m.user_id, COALESCE(NULLIF(u.nombre, ''), u.email) AS nombre
       FROM memberships m LEFT JOIN usuarios u ON u.id = m.user_id
      WHERE m.business_profile_id = $1 AND m.status = 'ACTIVE'
      ORDER BY m.user_id`,
    [ctx.business_profile_id]
  );
  const lista = r.rows || [];
  const id = workerUserId !== undefined && workerUserId !== null ? Number(workerUserId) : null;
  if (id && Number.isInteger(id)) {
    const porId = lista.find((w) => Number(w.user_id) === id);
    if (porId) return { user_id: Number(porId.user_id), nombre: porId.nombre };
  }
  const q = normalizar(workerNombre);
  if (q) {
    const exacto = lista.find((w) => normalizar(w.nombre) === q);
    if (exacto) return { user_id: Number(exacto.user_id), nombre: exacto.nombre };
    const tokens = q.split(/\s+/).filter((t) => t.length >= 3);
    for (const w of lista) {
      const n = normalizar(w.nombre);
      if (tokens.some((t) => n.includes(t))) return { user_id: Number(w.user_id), nombre: w.nombre };
    }
  }
  return null;
}

/** Busca servicio activo del salón por id o por nombre. */
/**
 * Resuelve el servicio y detecta ambigüedad: si el texto coincide con varios
 * servicios con el mismo puntaje (p. ej. "manicure" → Manicure tradicional /
 * Manicure semipermanente), devuelve la lista para que se pregunte al usuario
 * en vez de agendar uno al azar.
 */
async function coincidenciasServicio(client, ctx, { serviceId, serviceNombre }) {
  const r = await client.query(
    `SELECT id::text AS id, name, price, duration_minutes
       FROM services
      WHERE is_active = true
        AND (salon_id = $1 OR (salon_id IS NULL AND business_profile_id = $2))
      ORDER BY name`,
    [ctx.salonId, ctx.business_profile_id]
  );
  const lista = r.rows || [];
  if (serviceId) {
    const porId = lista.find((s) => String(s.id) === String(serviceId));
    if (porId) return { item: porId, ambiguos: [] };
  }
  const q = normalizar(serviceNombre);
  if (!q) return { item: null, ambiguos: [] };
  const texto = ` ${q} `;
  const puntuados = [];
  for (const s of lista) {
    const n = normalizar(s.name);
    if (!n) continue;
    if (texto.includes(` ${n} `)) { puntuados.push({ s, score: 1000 }); continue; }
    let mejor = 0;
    for (const t of n.split(' ')) {
      if (t.length >= 3 && texto.includes(` ${t} `) && t.length > mejor) mejor = t.length;
    }
    if (mejor > 0) puntuados.push({ s, score: mejor });
  }
  puntuados.sort((a, b) => b.score - a.score);
  if (!puntuados.length) return { item: null, ambiguos: [] };
  const top = puntuados[0].score;
  const empate = puntuados.filter((x) => x.score === top);
  if (top < 1000 && empate.length > 1) {
    return { item: null, ambiguos: empate.map((x) => x.s.name) };
  }
  return { item: puntuados[0].s, ambiguos: [] };
}

async function buscarServicio(client, ctx, { serviceId, serviceNombre }) {
  const r = await client.query(
    `SELECT id::text AS id, name, price, duration_minutes
       FROM services
      WHERE is_active = true
        AND (salon_id = $1 OR (salon_id IS NULL AND business_profile_id = $2))
      ORDER BY name`,
    [ctx.salonId, ctx.business_profile_id]
  );
  const lista = r.rows || [];
  if (serviceId) {
    const porId = lista.find((s) => String(s.id) === String(serviceId));
    if (porId) return porId;
  }
  const q = normalizar(serviceNombre);
  if (q) {
    const exacto = lista.find((s) => normalizar(s.name) === q);
    if (exacto) return exacto;
    const tokens = q.split(/\s+/).filter((t) => t.length >= 3);
    for (const s of lista) {
      const n = normalizar(s.name);
      if (n.includes(q) || tokens.every((t) => n.includes(t))) return s;
    }
    for (const s of lista) {
      const n = normalizar(s.name);
      if (tokens.some((t) => n.includes(t))) return s;
    }
  }
  return null;
}

/** F5: enmascara un teléfono dejando solo los 4 últimos dígitos ("***4567"). */
function enmascararTelefono(valor) {
  const t = valor ? String(valor).trim().slice(0, 30) : '';
  if (!t) return null;
  const digitos = t.replace(/\D/g, '');
  return `***${(digitos || t).slice(-4)}`;
}

/** Construye scheduled_at (UTC ISO) a partir de fecha YYYY-MM-DD y hora HH:MM en Colombia. */
function fechaHoraColombiaAIso(fecha, hora) {
  const f = String(fecha || '').trim();
  const h = String(hora || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return null;
  if (!/^\d{1,2}:\d{2}$/.test(h)) return null;
  const [hh, mm] = h.split(':').map((x) => parseInt(x, 10));
  if (hh > 23 || mm > 59) return null;
  const isoLocal = `${f}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000-05:00`;
  const dt = new Date(isoLocal);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function hoyColombia() {
  return rangoDe('hoy').desde;
}

async function insertarPropuesta(client, ctx, userId, accion, parametros, resumen) {
  const token = crypto.randomUUID();
  await client.query(
    `INSERT INTO salon_aura_actions (token, tenant_id, salon_id, user_id, accion, parametros, resumen, estado)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'PROPUESTA')`,
    [
      token,
      ctx.tenant_id || 'default',
      ctx.salonId,
      userId,
      accion,
      JSON.stringify(parametros),
      resumen.join('\n'),
    ]
  );
  return token;
}

/**
 * Valida y guarda una propuesta de acción. No ejecuta nada: devuelve el token
 * que el usuario debe confirmar.
 *
 * @returns {Promise<{token:string, accion:string, titulo:string, resumen:string[]}|{error:string}>}
 */
async function proponerAccion(client, ctx, { userId, subRol, accion, parametros = {} }) {
  const rol = String(subRol || '').toUpperCase();
  const tipo = String(accion || '').trim().toLowerCase();
  if (!TITULOS[tipo]) return { error: 'Acción no soportada. Usa agendar_cita, caja_movimiento, adelanto o walk_in.' };
  if (!ROL_ES_PERMITIDO(tipo, rol)) {
    return { error: `Tu rol (${rol || 'sin rol'}) no puede realizar esta acción.` };
  }

  let pars = {};
  let resumen = [];

  if (tipo === 'caja_movimiento') {
    const tipoMov = String(parametros.tipo || '').toUpperCase();
    if (!['INGRESO', 'GASTO'].includes(tipoMov)) {
      return { error: 'Indica si es un INGRESO o un GASTO.' };
    }
    const monto = Math.round(numero(parametros.monto));
    if (!Number.isFinite(monto) || monto <= 0 || monto > 999999999) {
      return { error: 'El monto debe ser un número en pesos mayor que 0.' };
    }
    const concepto = String(parametros.concepto || 'OTRO').toUpperCase();
    const metodo = metodoPago(parametros.metodo_pago);
    const descripcion = parametros.descripcion ? String(parametros.descripcion).slice(0, 200) : null;
    pars = {
      tipo: tipoMov,
      concepto: CONCEPTOS_CAJA.includes(concepto) ? concepto : 'OTRO',
      monto,
      metodo_pago: metodo,
      descripcion: descripcion || `Movimiento registrado con Aura (Co-Pilot)`,
    };
    resumen = [
      `Tipo: ${tipoMov}`,
      `Concepto: ${pars.concepto}`,
      `Monto: ${cop(monto)}`,
      `Método: ${pars.metodo_pago}`,
      `Descripción: ${pars.descripcion}`,
    ];
  } else if (tipo === 'adelanto') {
    const monto = Math.round(numero(parametros.monto));
    if (!Number.isFinite(monto) || monto <= 0 || monto > 999999999) {
      return { error: 'El monto del adelanto debe ser un número en pesos mayor que 0.' };
    }
    const worker = await buscarTrabajador(client, ctx, {
      workerUserId: parametros.worker_user_id ?? parametros.worker_id,
      workerNombre: parametros.worker_nombre ?? parametros.worker_name ?? parametros.trabajador,
    });
    if (!worker) return { error: 'No encontré a ese trabajador entre los miembros activos del salón.' };
    const metodo = metodoPago(parametros.metodo_pago);
    pars = {
      worker_id: worker.user_id,
      worker_nombre: worker.nombre,
      monto,
      metodo_pago: metodo,
      descripcion: parametros.descripcion ? String(parametros.descripcion).slice(0, 200) : null,
    };
    resumen = [
      `Trabajador: ${worker.nombre}`,
      `Monto: ${cop(monto)}`,
      `Método: ${metodo}`,
      ...(pars.descripcion ? [`Descripción: ${pars.descripcion}`] : []),
    ];
  } else if (tipo === 'walk_in') {
    const worker = await buscarTrabajador(client, ctx, {
      workerUserId: parametros.worker_user_id ?? parametros.provider_id ?? parametros.worker_id,
      workerNombre: parametros.worker_nombre ?? parametros.worker_name ?? parametros.profesional,
    });
    if (!worker) return { error: '¿Qué profesional atiende el servicio sin cita? Dime su nombre como está en Mi Equipo.' };
    const sres = await coincidenciasServicio(client, ctx, {
      serviceId: parametros.service_id,
      serviceNombre: parametros.service_nombre ?? parametros.service_name ?? parametros.servicio,
    });
    const servicio = sres.item;
    if (!servicio) {
      if (sres.ambiguos.length > 1) {
        return { error: `Hay varios servicios que coinciden: ${sres.ambiguos.join(', ')}. Pide al usuario que diga el nombre exacto del servicio.` };
      }
      return { error: '¿Qué servicio es? Dime su nombre como está en el catálogo.' };
    }
    const precio = Math.round(Number(servicio.price) || 0);
    const metodo = metodoPago(parametros.metodo_pago);
    pars = {
      provider_id: worker.user_id,
      professional_nombre: worker.nombre,
      service_ids: [servicio.id],
      service_nombre: servicio.name,
      precio,
      metodo_pago: metodo,
    };
    resumen = [
      `Profesional: ${worker.nombre}`,
      `Servicio: ${servicio.name}`,
      `Monto: ${cop(precio)}`,
      `Método: ${metodo}`,
    ];
  } else if (tipo === 'agendar_cita') {
    const worker = await buscarTrabajador(client, ctx, {
      workerUserId: parametros.worker_user_id ?? parametros.provider_id ?? parametros.worker_id,
      workerNombre: parametros.worker_nombre ?? parametros.worker_name ?? parametros.profesional,
    });
    if (!worker) return { error: '¿Con qué profesional es la cita? Dime su nombre como está en Mi Equipo.' };
    const sres = await coincidenciasServicio(client, ctx, {
      serviceId: parametros.service_id,
      serviceNombre: parametros.service_nombre ?? parametros.service_name ?? parametros.servicio,
    });
    const servicio = sres.item;
    if (!servicio) {
      if (sres.ambiguos.length > 1) {
        return { error: `Hay varios servicios que coinciden: ${sres.ambiguos.join(', ')}. Pide al usuario que diga el nombre exacto del servicio.` };
      }
      return { error: '¿Qué servicio es la cita? Dime su nombre como está en el catálogo.' };
    }
    if (!parametros.fecha || !parametros.hora) {
      return { error: 'Indica la fecha (YYYY-MM-DD) y la hora (HH:MM, hora Colombia) de la cita.' };
    }
    const dt = fechaHoraColombiaAIso(parametros.fecha, parametros.hora);
    if (!dt) return { error: 'La fecha u hora no son válidas. Usa fecha YYYY-MM-DD y hora HH:MM.' };
    if (dt.getTime() <= Date.now()) {
      return { error: 'La cita debe ser en una fecha y hora futuras (hora Colombia).' };
    }
    const clienteNombre = parametros.client_name ? String(parametros.client_name).trim().slice(0, 120) : null;
    const clienteTelefono = parametros.client_phone ? String(parametros.client_phone).trim().slice(0, 30) : null;
    // F5 (privacidad): el teléfono completo del cliente no se guarda en la
    // propuesta; solo se conservan los 4 últimos dígitos para reconocerlo en el
    // resumen. Al confirmar, un teléfono enmascarado se envía como null.
    const telefonoVisible = enmascararTelefono(clienteTelefono);
    pars = {
      provider_id: worker.user_id,
      professional_nombre: worker.nombre,
      service_ids: [servicio.id],
      service_nombre: servicio.name,
      precio: Math.round(Number(servicio.price) || 0),
      duracion_minutos: Number(servicio.duration_minutes) || null,
      scheduled_at: dt.toISOString(),
      fecha: String(parametros.fecha),
      hora: String(parametros.hora),
      client_name: clienteNombre,
      client_phone: telefonoVisible,
      notes: parametros.notes ? String(parametros.notes).slice(0, 300) : null,
    };
    resumen = [
      `Fecha: ${pars.fecha} ${pars.hora} (hora Colombia)`,
      `Servicio: ${servicio.name}`,
      `Profesional: ${worker.nombre}`,
      `Precio: ${cop(pars.precio)}`,
      ...(clienteNombre ? [`Cliente: ${clienteNombre}`] : []),
      ...(telefonoVisible ? [`Teléfono: ${telefonoVisible}`] : []),
      ...(pars.notes ? [`Notas: ${pars.notes}`] : []),
    ];
  }

  const token = await insertarPropuesta(client, ctx, Number(userId), tipo, pars, resumen);
  return { token, accion: tipo, titulo: TITULOS[tipo], resumen, parametros: pars };
}

function ROL_ES_PERMITIDO(tipo, rol) {
  if (tipo === 'adelanto') return ROLES_ADMIN.includes(rol);
  if (tipo === 'agendar_cita') return ROLES_AGENDA.includes(rol);
  return ROLES_CAJA.includes(rol);
}

module.exports = {
  proponerAccion,
  buscarTrabajador,
  buscarServicio,
  fechaHoraColombiaAIso,
  enmascararTelefono,
  TITULOS,
};
