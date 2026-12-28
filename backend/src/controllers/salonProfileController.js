const { pool } = require('../config/db');
const tenantRouting = require('../config/tenantRouting');
const salonNameService = require('../services/salonNameService');

const PROFILE_FIELDS = Object.freeze({
  // business_profiles.name has VARCHAR(150); keep both representations valid.
  nombre_salon: { column: 'nombre_salon', max: 150 },
  nit: { column: 'nit', max: 50 },
  direccion: { column: 'direccion', max: 500 },
  telefono: { column: 'telefono', max: 50 },
  ciudad: { column: 'ciudad', max: 100 },
});

function validateSchedule(schedule) {
  if (schedule === null) return null;
  if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) {
    throw new Error('El horario debe ser un objeto por días de la semana.');
  }
  const days = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
  const normalized = {};
  for (const day of days) {
    const value = schedule[day];
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || typeof value.open !== 'boolean') {
      throw new Error(`El horario de ${day} no es válido.`);
    }
    if (!value.open) {
      normalized[day] = { open: false };
      continue;
    }
    const validTime = (time) => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
    if (!validTime(value.start) || !validTime(value.end) || value.start >= value.end) {
      throw new Error(`Indica una hora de apertura y cierre válidas para ${day}.`);
    }
    normalized[day] = { open: true, start: value.start, end: value.end };
  }
  if (!Object.keys(normalized).length) throw new Error('Agrega al menos un día al horario.');
  return normalized;
}

exports.getSalonProfile = async (req, res) => {
  try {
    const payload = await tenantRouting.runAsSystem({ pool }, async (client) => {
      const result = await client.query(
        `SELECT id, nombre_salon, nit, direccion, telefono, ciudad, latitude,
                longitude, location_enabled, location_public, horario_atencion, updated_at, business_profile_id
           FROM salones WHERE id = $1`,
        [req.salonId]
      );
      if (!result.rows.length) return null;
      const nameChange = await salonNameService.getSalonNameState(client, req.salonId);
      const historyRes = await client.query(
        `SELECT id, nombre_anterior, nombre_nuevo, estado, motivo_revision, origen,
                cambiado_por, revisado_en, creado_en
           FROM salon_name_history
          WHERE salon_id = $1
          ORDER BY creado_en DESC
          LIMIT 10`,
        [req.salonId]
      );
      nameChange.historial = historyRes.rows || [];
      return { ...result.rows[0], name_change: nameChange };
    });
    if (!payload) return res.status(404).json({ error: 'No encontramos el salón.' });
    return res.json({ success: true, salon: payload });
  } catch (error) {
    console.error('Error al consultar el perfil del salón:', error.message);
    return res.status(500).json({ error: 'No pudimos cargar los datos del salón.' });
  }
};

exports.updateSalonProfile = async (req, res) => {
  const salonId = req.salonId;
  const updates = [];
  const params = [salonId];
  const body = req.body || {};
  const hasLatitude = Object.prototype.hasOwnProperty.call(body, 'latitude');
  const hasLongitude = Object.prototype.hasOwnProperty.call(body, 'longitude');
  const hasCoordinates = hasLatitude || hasLongitude;
  const hasLocationPublic = Object.prototype.hasOwnProperty.call(body, 'location_public');
  const hasNombre = Object.prototype.hasOwnProperty.call(body, 'nombre_salon');

  try {
    if (hasLatitude !== hasLongitude) {
      return res.status(400).json({ error: 'Envía latitud y longitud juntas.' });
    }
    if (hasLocationPublic && typeof body.location_public !== 'boolean') {
      return res.status(400).json({ error: 'location_public debe ser booleano.' });
    }

    let latitude = null;
    let longitude = null;
    if (hasCoordinates) {
      const latitudeIsNull = body.latitude === null;
      const longitudeIsNull = body.longitude === null;
      if (latitudeIsNull !== longitudeIsNull) {
        return res.status(400).json({ error: 'Envía ambas coordenadas o ninguna.' });
      }
      if (!latitudeIsNull) {
        if ((typeof body.latitude === 'string' && !body.latitude.trim()) ||
            (typeof body.longitude === 'string' && !body.longitude.trim())) {
          return res.status(400).json({ error: 'La ubicación del mapa no es válida.' });
        }
        latitude = Number(body.latitude);
        longitude = Number(body.longitude);
        if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
            !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
          return res.status(400).json({ error: 'La ubicación del mapa no es válida.' });
        }
      }
      if (latitudeIsNull && body.location_public === true) {
        return res.status(400).json({ error: 'Confirma una ubicación antes de publicarla.' });
      }
    }

    // nombre_salon: tipo se valida aquí; forma (3..60, sin URLs/teléfonos),
    // límite anual, unicidad y revisión se aplican dentro de la transacción.
    let requestedNombre = null;
    if (hasNombre) {
      if (body.nombre_salon !== null && typeof body.nombre_salon !== 'string') {
        return res.status(400).json({ error: 'nombre_salon debe ser texto.' });
      }
      requestedNombre = body.nombre_salon === null ? '' : body.nombre_salon;
    }

    for (const [field, config] of Object.entries(PROFILE_FIELDS)) {
      if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
      if (field === 'nombre_salon') continue;
      if (body[field] !== null && typeof body[field] !== 'string') {
        return res.status(400).json({ error: `${field} debe ser texto.` });
      }
      const value = body[field] === null ? null : String(body[field]).trim();
      if (value !== null && value.length > config.max) {
        return res.status(400).json({ error: `${field} supera el máximo de ${config.max} caracteres.` });
      }
      params.push(value || null);
      updates.push(`${config.column} = $${params.length}`);
    }

    let schedule = undefined;
    if (Object.prototype.hasOwnProperty.call(body, 'horario_atencion')) {
      try {
        schedule = validateSchedule(body.horario_atencion);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      params.push(schedule === null ? null : JSON.stringify(schedule));
      updates.push(`horario_atencion = $${params.length}::jsonb`);
    }

    if (hasCoordinates) {
      params.push(latitude, longitude);
      const latitudeParam = params.length - 1;
      const longitudeParam = params.length;
      // Un solo tipo para cada parámetro: `double precision` en todas las
      // apariciones. Mezclar `::numeric` con ST_MakePoint(float8) hacía que
      // PostgreSQL fallara con "inconsistent types deduced for parameter $N".
      updates.push(
        `latitude = $${latitudeParam}::double precision`,
        `longitude = $${longitudeParam}::double precision`
      );
      updates.push(
        `ubicacion = CASE WHEN $${latitudeParam}::double precision IS NULL THEN NULL ` +
        `ELSE ST_SetSRID(ST_MakePoint($${longitudeParam}::double precision, $${latitudeParam}::double precision), 4326)::geography END`,
        `location_enabled = ($${latitudeParam}::double precision IS NOT NULL AND $${longitudeParam}::double precision IS NOT NULL)`
      );
    }

    if (hasLocationPublic) {
      if (body.location_public === true && !hasCoordinates) {
        // Do not allow enabling map visibility when this salon has no saved pin.
        updates.push(`location_public = $${params.length + 1}`);
        params.push(true);
      } else {
        params.push(body.location_public);
        updates.push(`location_public = $${params.length}`);
      }
    }

    if (!updates.length && !hasNombre) return res.status(400).json({ error: 'No se recibieron datos para actualizar.' });

    const requireExistingCoordinates = hasLocationPublic && body.location_public === true && !hasCoordinates;
    const outcome = await tenantRouting.runAsSystem({ pool }, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(73002, $1::integer)', [salonId]);
      const currentRes = await client.query(
        `SELECT id, business_profile_id, nombre_salon, ciudad, latitude, longitude
           FROM salones WHERE id = $1 FOR UPDATE`,
        [salonId]
      );
      const current = currentRes.rows[0];
      if (!current) return { status: 404, body: { error: 'No encontramos el salón.' } };

      const finalUpdates = updates.slice();
      const finalParams = params.slice();
      let nameStatus = 'sin_cambio';
      let nameMessage = null;
      let approvedName = null;

      if (hasNombre) {
        const shape = salonNameService.validateDisplayName(requestedNombre);
        if (!shape.ok) {
          return { status: 400, body: { error: shape.error, code: 'SALON_NAME_INVALID' } };
        }
        const candidate = shape.value;
        const currentNormalized = salonNameService.normalizeDisplayName(current.nombre_salon || '');
        if (candidate !== currentNormalized) {
          const state = await salonNameService.getSalonNameState(client, salonId);
          if (state.solicitud_pendiente) {
            return {
              status: 409,
              body: {
                error: 'Ya tienes un cambio de nombre en revisión. Te avisaremos cuando se apruebe.',
                code: 'SALON_NAME_CHANGE_PENDING',
              },
            };
          }
          if (state.cambios_restantes <= 0) {
            const hasta = state.proximo_cambio_permitido
              ? new Date(state.proximo_cambio_permitido).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' })
              : 'más adelante';
            return {
              status: 409,
              body: {
                error: `Ya usaste los ${state.max_cambios_por_anio} cambios de nombre permitidos este año. Podrás cambiarlo de nuevo el ${hasta}.`,
                code: 'SALON_NAME_CHANGE_LIMIT',
                proximo_cambio_permitido: state.proximo_cambio_permitido,
              },
            };
          }
          const taken = await salonNameService.isNameTakenByOtherSalon(client, salonId, candidate);
          if (taken) {
            return {
              status: 409,
              body: {
                error: 'Ese nombre ya está en uso por otro salón. Elige uno distinto.',
                code: 'SALON_NAME_TAKEN',
              },
            };
          }
          const risk = salonNameService.detectSuspiciousName(candidate);
          if (risk.suspicious) {
            await client.query(
              `INSERT INTO salon_name_history
                 (salon_id, nombre_anterior, nombre_nuevo, estado, motivo_revision, cambiado_por, origen)
               VALUES ($1, $2, $3, 'pendiente', $4, $5, 'dueno')`,
              [salonId, current.nombre_salon, candidate, risk.reasons.join('; ').slice(0, 300), req.user?.id ?? null]
            );
            nameStatus = 'pendiente';
            nameMessage = 'Tu cambio de nombre quedó en revisión. El salón conserva su nombre actual mientras lo revisamos.';
          } else {
            finalParams.push(candidate);
            finalUpdates.push(`nombre_salon = $${finalParams.length}`);
            await client.query(
              `INSERT INTO salon_name_history
                 (salon_id, nombre_anterior, nombre_nuevo, estado, cambiado_por, origen)
               VALUES ($1, $2, $3, 'aprobado', $4, 'dueno')`,
              [salonId, current.nombre_salon, candidate, req.user?.id ?? null]
            );
            approvedName = candidate;
            nameStatus = 'aprobado';
            nameMessage = 'Nombre del salón actualizado.';
          }
        }
      }

      if (finalUpdates.length) {
        finalUpdates.push('updated_at = CURRENT_TIMESTAMP');
        const updateRes = await client.query(
          `UPDATE salones
              SET ${finalUpdates.join(', ')}
            WHERE id = $1
              ${requireExistingCoordinates ? 'AND latitude IS NOT NULL AND longitude IS NOT NULL' : ''}
            RETURNING id, business_profile_id, nombre_salon, nit, direccion,
                      telefono, ciudad, latitude, longitude, location_enabled, location_public,
                      horario_atencion, updated_at`,
          finalParams
        );
        if (!updateRes.rows.length) {
          if (requireExistingCoordinates) {
            return { status: 400, body: { error: 'Confirma una ubicación antes de publicarla.' } };
          }
          return { status: 404, body: { error: 'No encontramos el salón.' } };
        }
      } else if (requireExistingCoordinates && (current.latitude == null || current.longitude == null)) {
        return { status: 400, body: { error: 'Confirma una ubicación antes de publicarla.' } };
      }

      const finalRes = await client.query(
        `SELECT id, business_profile_id, nombre_salon, nit, direccion, telefono, ciudad,
                latitude, longitude, location_enabled, location_public, horario_atencion, updated_at
           FROM salones WHERE id = $1`,
        [salonId]
      );
      const finalSalon = finalRes.rows[0] || current;

      // Mantener nombre (solo si se aprobó) y ciudad SaaS alineados dentro de
      // la misma transacción.
      const profileUpdates = [];
      const profileParams = [finalSalon.business_profile_id];
      if (approvedName) {
        profileParams.push(approvedName);
        profileUpdates.push(`name = $${profileParams.length}`);
      }
      if (Object.prototype.hasOwnProperty.call(body, 'ciudad')) {
        profileParams.push(finalSalon.ciudad);
        profileUpdates.push(`city = $${profileParams.length}`);
      }
      if (profileUpdates.length && finalSalon.business_profile_id) {
        await client.query(
          `UPDATE business_profiles SET ${profileUpdates.join(', ')}, updated_at = CURRENT_TIMESTAMP
            WHERE id = $1`,
          profileParams
        );
      }

      const nameChange = await salonNameService.getSalonNameState(client, salonId);
      return {
        status: 200,
        body: {
          success: true,
          salon: finalSalon,
          name_status: nameStatus,
          name_message: nameMessage,
          name_change: nameChange,
        },
      };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (error) {
    console.error('Error al actualizar el perfil del salón:', error.message);
    return res.status(500).json({ error: 'No pudimos guardar los datos del salón.' });
  }
};

exports.validateSchedule = validateSchedule;
