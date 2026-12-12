#!/usr/bin/env node
/**
 * Script para crear tres usuarios de prueba:
 * 1. Proveedor (PRESTADOR)
 * 2. Salón (SALON)
 * 3. Cliente (CLIENTE)
 *
 * Uso:
 *   DATABASE_URL=postgresql://... node scripts/createTestUsers.js
 *
 * Requiere: ALLOW_DEMO_SEED=1 para ejecutar (guarda de seguridad)
 */

const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const PASSWORD = 'TestGlow2026!';
const DOMINIO = '@glowapp.test';

const TEST_USERS = [
  {
    email: `proveedor.test${DOMINIO}`,
    nombre: 'Proveedor Test',
    rol: 'PRESTADOR',
    negocio: 'Studio Proveedor Test',
    descripcion: 'Proveedor de prueba para testing con clientes. Servicios de cabello, uñas y maquillaje.',
    foto: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=300&h=300&fit=crop&crop=faces&auto=format',
    servicios: [
      { nombre: 'Corte y peinado', descripcion: 'Corte con lavado y secado', precio: 65000, minutos: 45, categoria: 'Cabello' },
      { nombre: 'Manicure semipermanente', descripcion: 'Esmaltado de larga duración', precio: 55000, minutos: 50, categoria: 'Uñas' },
      { nombre: 'Maquillaje social', descripcion: 'Look de día o de noche', precio: 120000, minutos: 75, categoria: 'Maquillaje' },
    ],
    portafolio: [
      { titulo: 'Corte moderno', categoria: 'Cabello', imagen: 'https://images.unsplash.com/photo-1560869713-7d0a29430803?w=600&auto=format' },
      { titulo: 'Uñas decoradas', categoria: 'Uñas', imagen: 'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=600&auto=format' },
    ],
  },
  {
    email: `salon.test${DOMINIO}`,
    nombre: 'Salón Test',
    rol: 'SALON',
    negocio: 'Salón de Belleza Test',
    descripcion: 'Salón de prueba para testing con clientes. Múltiples estaciones y especialistas.',
    foto: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=300&h=300&fit=crop&crop=faces&auto=format',
    // Salones no tienen servicios directos ni portafolio en perfiles_prestador
    // Tienen sedes (salones) y membresías
  },
  {
    email: `cliente.test${DOMINIO}`,
    nombre: 'Cliente Test',
    rol: 'CLIENTE',
    // Clientes no tienen negocio, servicios ni portafolio
  },
];

const HORARIO = {
  lunes: { activo: true, inicio: 9, fin: 19 },
  martes: { activo: true, inicio: 9, fin: 19 },
  miercoles: { activo: true, inicio: 9, fin: 19 },
  jueves: { activo: true, inicio: 9, fin: 19 },
  viernes: { activo: true, inicio: 9, fin: 20 },
  sabado: { activo: true, inicio: 9, fin: 17 },
  domingo: { activo: false },
};

const CENTRO_POR_DEFECTO = { lat: 4.6735, lon: -74.1422 }; // Bogotá

async function main() {
  if (process.env.ALLOW_DEMO_SEED !== '1') {
    console.error('ABORTADO: exporta ALLOW_DEMO_SEED=1 para sembrar usuarios de prueba.');
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) {
    console.error('ABORTADO: falta DATABASE_URL.');
    process.exit(1);
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  let creados = 0;
  let actualizados = 0;

  try {
    await client.query('BEGIN');

    // Obtener tenant_id de plataforma
    const t = await client.query('SELECT id FROM tenants ORDER BY es_plataforma DESC, id ASC LIMIT 1');
    const tenantId = t.rows.length ? t.rows[0].id : null;
    console.log(`tenant_id plataforma: ${tenantId}`);

    // Obtener centro GPS desde platform_config
    const cfg = await client.query(
      "SELECT key, value FROM platform_config WHERE key IN ('gps_centro_latitud', 'gps_centro_longitud')"
    );
    const mapa = Object.fromEntries(cfg.rows.map((r) => [r.key, parseFloat(r.value)]));
    const CENTRO = {
      lat: Number.isFinite(mapa.gps_centro_latitud) ? mapa.gps_centro_latitud : CENTRO_POR_DEFECTO.lat,
      lon: Number.isFinite(mapa.gps_centro_longitud) ? mapa.gps_centro_longitud : CENTRO_POR_DEFECTO.lon,
    };
    console.log(`centro GPS: ${CENTRO.lat},${CENTRO.lon}`);

    const hash = await bcrypt.hash(PASSWORD, 10);

    for (const u of TEST_USERS) {
      // ── usuario: insertar o completar ─────────────────────────────────────
      const ya = await client.query('SELECT id FROM usuarios WHERE email = $1', [u.email]);
      let id;
      if (ya.rows.length) {
        id = ya.rows[0].id;
        await client.query(
          `UPDATE usuarios SET nombre = $2, foto_url = $3, onboarding_completo = true,
                  is_active = true, tenant_id = COALESCE(tenant_id, $4),
                  password_hash = COALESCE(password_hash, $5), rol = $6
            WHERE id = $1`,
          [id, u.nombre, u.foto || null, tenantId, hash, u.rol]
        );
        actualizados++;
        console.log(`✅ Actualizado: ${u.email} (ID: ${id}) - Rol: ${u.rol}`);
      } else {
        const res = await client.query(
          `INSERT INTO usuarios
             (email, nombre, foto_url, auth_provider, provider_id, rol,
              password_hash, onboarding_completo, tenant_id)
           VALUES ($1, $2, $3, 'LOCAL', $4, $5, $6, true, $7)
           RETURNING id`,
          [u.email, u.nombre, u.foto || null, `demo_${u.email.split('@')[0]}`, u.rol, hash, tenantId]
        );
        id = res.rows[0].id;
        creados++;
        console.log(`✅ Creado: ${u.email} (ID: ${id}) - Rol: ${u.rol}`);
      }

      // ── Perfil según rol ──────────────────────────────────────────────────
      if (u.rol === 'PRESTADOR') {
        // Perfil de prestador con ubicación, horario y horas activas
        await client.query(
          `INSERT INTO perfiles_prestador
               (id, business_name, description, estatus_verificacion, is_active,
                rating_avg, rating_count, tenant_id, ubicacion,
                weekly_schedule, active_start_hour, active_end_hour)
             VALUES ($1, $2, $3, 'APROBADO', true, $4, $5, $6,
                     ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography,
                     $9::jsonb, 9, 19)
             ON CONFLICT (id) DO UPDATE
               SET business_name = EXCLUDED.business_name,
                   description = EXCLUDED.description,
                   estatus_verificacion = 'APROBADO',
                   is_active = true,
                   rating_avg = EXCLUDED.rating_avg,
                   rating_count = EXCLUDED.rating_count,
                   ubicacion = EXCLUDED.ubicacion,
                   weekly_schedule = EXCLUDED.weekly_schedule,
                   active_start_hour = 9,
                   active_end_hour = 19,
                   tenant_id = COALESCE(perfiles_prestador.tenant_id, EXCLUDED.tenant_id)`,
          [id, u.negocio, u.descripcion, 4.9, 25, tenantId,
           CENTRO.lon, CENTRO.lat, JSON.stringify(HORARIO)]
        );

        // Servicios
        if (u.servicios) {
          for (const s of u.servicios) {
            const existe = await client.query(
              'SELECT id FROM services WHERE provider_id = $1 AND name = $2',
              [id, s.nombre]
            );
            if (existe.rows.length) {
              await client.query(
                `UPDATE services SET description = $3, price = $4, duration_minutes = $5,
                        category = $6, is_active = true
                  WHERE provider_id = $1 AND name = $2`,
                [id, s.nombre, s.descripcion, s.precio, s.minutos, s.categoria]
              );
            } else {
              await client.query(
                `INSERT INTO services (provider_id, name, description, price, duration_minutes, category, is_active, tenant_id)
                 VALUES ($1, $2, $3, $4, $5, $6, true, $7)`,
                [id, s.nombre, s.descripcion, s.precio, s.minutos, s.categoria, tenantId]
              );
            }
          }
        }

        // Portafolio
        if (u.portafolio) {
          await client.query('DELETE FROM portfolio_items WHERE provider_id = $1', [id]);
          for (const item of u.portafolio) {
            await client.query(
              `INSERT INTO portfolio_items (provider_id, image_url, title, category, tenant_id)
               VALUES ($1, $2, $3, $4, $5)`,
              [id, item.imagen, item.titulo, item.categoria, tenantId]
            );
          }
        }

        console.log(`   📋 Perfil prestador completado con ${u.servicios?.length || 0} servicios y ${u.portafolio?.length || 0} items de portafolio`);

      } else if (u.rol === 'SALON') {
        // Para SALON: crear business_profile y salón (sede)
        // Primero crear business_profile
        const bp = await client.query(
          `INSERT INTO business_profiles (name, city, tenant_id, created_by)
           VALUES ($1, 'Bogotá', $2, $3)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [u.negocio, tenantId, id]
        );
        let businessProfileId;
        if (bp.rows.length) {
          businessProfileId = bp.rows[0].id;
        } else {
          // Si ya existe, buscarlo
          const existing = await client.query(
            `SELECT id FROM business_profiles WHERE name = $1 AND tenant_id = $2`,
            [u.negocio, tenantId]
          );
          businessProfileId = existing.rows[0]?.id;
        }

        if (businessProfileId) {
          // Crear salón (sede) vinculado al business_profile
          const salon = await client.query(
            `INSERT INTO salones (business_profile_id, nombre, direccion, ciudad, telefono, id_dueno, is_active, tenant_id)
             VALUES ($1, $2, 'Calle 123 #45-67', 'Bogotá', '+573001234567', $3, true, $4)
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [businessProfileId, u.negocio + ' - Sede Principal', id, tenantId]
          );
          let salonId = salon.rows[0]?.id;
          if (!salonId) {
            const existingSalon = await client.query(
              `SELECT id FROM salones WHERE business_profile_id = $1 AND id_dueno = $2`,
              [businessProfileId, id]
            );
            salonId = existingSalon.rows[0]?.id;
          }

          // Crear membership para el dueño (ADMIN del salón)
          if (salonId) {
            await client.query(
              `INSERT INTO memberships (user_id, business_profile_id, role, status, salon_id, tenant_id)
               VALUES ($1, $2, 'ADMIN', 'ACTIVE', $3, $4)
               ON CONFLICT (user_id, business_profile_id) DO UPDATE SET
                 role = 'ADMIN', status = 'ACTIVE', salon_id = $3`,
              [id, businessProfileId, salonId, tenantId]
            );
          }

          console.log(`   🏢 Business Profile: ${businessProfileId}, Salón: ${salonId}, Membership: ADMIN`);
        }
      }
      // CLIENTE no necesita perfil adicional
    }

    await client.query('COMMIT');
    console.log(`\n✅ Resumen: creados=${creados}, actualizados=${actualizados}`);
    console.log(`\n🔑 Credenciales de prueba:`);
    console.log(`   Email: proveedor.test@glowapp.test | Password: ${PASSWORD} | Rol: PRESTADOR`);
    console.log(`   Email: salon.test@glowapp.test     | Password: ${PASSWORD} | Rol: SALON`);
    console.log(`   Email: cliente.test@glowapp.test   | Password: ${PASSWORD} | Rol: CLIENTE`);

  } catch (e) {
    await client.query('ROLLBACK');
    console.error('FALLÓ, nada se escribió:', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();