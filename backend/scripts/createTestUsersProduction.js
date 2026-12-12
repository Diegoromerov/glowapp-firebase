const { Pool } = require('pg');

const PASSWORD_HASH = '$2a$10$eQ/l2HylbQu8wFPqihzx8OnPiw3lnavrYwf9vWCqlAaen66TmFALS';

const pool = new Pool({ 
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    
    // Get platform tenant_id
    const tenantRes = await client.query(
      "SELECT id FROM tenants ORDER BY es_plataforma DESC, id ASC LIMIT 1"
    );
    const tenantId = tenantRes.rows[0]?.id;
    console.log('tenant_id:', tenantId);

    // Get GPS center
    const cfg = await client.query(
      "SELECT key, value FROM platform_config WHERE key IN ('gps_centro_latitud', 'gps_centro_longitud')"
    );
    const mapa = Object.fromEntries(cfg.rows.map(r => [r.key, parseFloat(r.value)]));
    const CENTRO = {
      lat: Number.isFinite(mapa.gps_centro_latitud) ? mapa.gps_centro_latitud : 4.6735,
      lon: Number.isFinite(mapa.gps_centro_longitud) ? mapa.gps_centro_longitud : -74.1422,
    };
    console.log('centro GPS:', CENTRO);

    // 1. PROVEEDOR
    console.log('\n--- Creando/actualizando PROVEEDOR ---');
    const provUser = await client.query(
      `INSERT INTO usuarios (email, nombre, foto_url, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
       VALUES ($1, $2, $3, 'LOCAL', $4, 'PRESTADOR', $5, true, $6)
       ON CONFLICT (email) DO UPDATE SET
         nombre = EXCLUDED.nombre,
         foto_url = EXCLUDED.foto_url,
         onboarding_completo = true,
         is_active = true,
         tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
         password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
         rol = EXCLUDED.rol
       RETURNING id`,
      ['proveedor.test@glowapp.test', 'Proveedor Test',
       'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=300&h=300&fit=crop&crop=faces&auto=format',
       'demo_proveedor.test', PASSWORD_HASH, tenantId]
    );
    const provId = provUser.rows[0].id;
    console.log('Proveedor ID:', provId);

    await client.query(
      `INSERT INTO perfiles_prestador (id, business_name, description, estatus_verificacion, is_active, rating_avg, rating_count, tenant_id, ubicacion, weekly_schedule, active_start_hour, active_end_hour)
       VALUES ($1, $2, $3, 'APROBADO', true, $4, $5, $6,
               ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography,
               $9::jsonb, 9, 19)
       ON CONFLICT (id) DO UPDATE SET
         business_name = EXCLUDED.business_name,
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
      [provId, 'Studio Proveedor Test',
       'Proveedor de prueba para testing con clientes. Servicios de cabello, uñas y maquillaje.',
       4.9, 25, tenantId,
       CENTRO.lon, CENTRO.lat,
       JSON.stringify({
         lunes: {activo:true,inicio:9,fin:19}, martes:{activo:true,inicio:9,fin:19},
         miercoles:{activo:true,inicio:9,fin:19}, jueves:{activo:true,inicio:9,fin:19},
         viernes:{activo:true,inicio:9,fin:20}, sabado:{activo:true,inicio:9,fin:17},
         domingo:{activo:false}
       })]
    );

    const servicios = [
      ['Corte y peinado', 'Corte con lavado y secado', 65000, 45, 'Cabello'],
      ['Manicure semipermanente', 'Esmaltado de larga duración', 55000, 50, 'Uñas'],
      ['Maquillaje social', 'Look de día o de noche', 120000, 75, 'Maquillaje'],
    ];
    for (const [name, desc, price, dur, cat] of servicios) {
      await client.query(
        `INSERT INTO services (provider_id, name, description, price, duration_minutes, category, is_active, tenant_id)
         VALUES ($1, $2, $3, $4, $5, $6, true, $7)
         ON CONFLICT (provider_id, name) DO UPDATE SET
           description = EXCLUDED.description,
           price = EXCLUDED.price,
           duration_minutes = EXCLUDED.duration_minutes,
           category = EXCLUDED.category,
           is_active = true`,
        [provId, name, desc, price, dur, cat, tenantId]
      );
    }

    await client.query('DELETE FROM portfolio_items WHERE provider_id = $1', [provId]);
    await client.query(
      `INSERT INTO portfolio_items (provider_id, image_url, title, category, tenant_id) VALUES
       ($1, $2, $3, $4, $5), ($1, $6, $7, $8, $5)`,
      [provId,
       'https://images.unsplash.com/photo-1560869713-7d0a29430803?w=600&auto=format', 'Corte moderno', 'Cabello',
       'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=600&auto=format', 'Uñas decoradas', 'Uñas',
       tenantId]
    );
    console.log('✅ Proveedor listo');

    // 2. SALÓN
    console.log('\n--- Creando/actualizando SALÓN ---');
    const salonUser = await client.query(
      `INSERT INTO usuarios (email, nombre, foto_url, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
       VALUES ($1, $2, $3, 'LOCAL', $4, 'SALON', $5, true, $6)
       ON CONFLICT (email) DO UPDATE SET
         nombre = EXCLUDED.nombre,
         foto_url = EXCLUDED.foto_url,
         onboarding_completo = true,
         is_active = true,
         tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
         password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
         rol = EXCLUDED.rol
       RETURNING id`,
      ['salon.test@glowapp.test', 'Salón Test',
       'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=300&h=300&fit=crop&crop=faces&auto=format',
       'demo_salon.test', PASSWORD_HASH, tenantId]
    );
    const salonId = salonUser.rows[0].id;
    console.log('Salón ID:', salonId);

    // Business Profile
    const bpRes = await client.query(
      `INSERT INTO business_profiles (name, city, tenant_id, created_by)
       VALUES ($1, 'Bogotá', $2, $3)
       ON CONFLICT DO NOTHING RETURNING id`,
      ['Salón de Belleza Test', tenantId, salonId]
    );
    let bpId = bpRes.rows[0]?.id;
    if (!bpId) {
      const existing = await client.query(
        `SELECT id FROM business_profiles WHERE name = $1 AND tenant_id = $2 AND created_by = $3`,
        ['Salón de Belleza Test', tenantId, salonId]
      );
      bpId = existing.rows[0]?.id;
    }
    console.log('Business Profile ID:', bpId);

    // Salón (sede)
    const salonRes = await client.query(
      `INSERT INTO salones (business_profile_id, nombre, direccion, ciudad, telefono, id_dueno, is_active, tenant_id)
       VALUES ($1, $2, 'Calle 123 #45-67', 'Bogotá', '+573001234567', $3, true, $4)
       ON CONFLICT DO NOTHING RETURNING id`,
      [bpId, 'Salón de Belleza Test - Sede Principal', salonId, tenantId]
    );
    let salonSedeId = salonRes.rows[0]?.id;
    if (!salonSedeId) {
      const existing = await client.query(
        `SELECT id FROM salones WHERE business_profile_id = $1 AND id_dueno = $2`,
        [bpId, salonId]
      );
      salonSedeId = existing.rows[0]?.id;
    }
    console.log('Salón Sede ID:', salonSedeId);

    // Membership ADMIN
    await client.query(
      `INSERT INTO memberships (user_id, business_profile_id, role, status, salon_id, tenant_id)
       VALUES ($1, $2, 'ADMIN', 'ACTIVE', $3, $4)
       ON CONFLICT (user_id, business_profile_id) DO UPDATE SET
         role = 'ADMIN', status = 'ACTIVE', salon_id = $3`,
      [salonId, bpId, salonSedeId, tenantId]
    );
    console.log('✅ Salón listo');

    // 3. CLIENTE
    console.log('\n--- Creando/actualizando CLIENTE ---');
    await client.query(
      `INSERT INTO usuarios (email, nombre, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
       VALUES ($1, $2, 'LOCAL', $3, 'CLIENTE', $4, true, $5)
       ON CONFLICT (email) DO UPDATE SET
         nombre = EXCLUDED.nombre,
         onboarding_completo = true,
         is_active = true,
         tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
         password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
         rol = EXCLUDED.rol`,
      ['cliente.test@glowapp.test', 'Cliente Test', 'demo_cliente.test', PASSWORD_HASH, tenantId]
    );
    console.log('✅ Cliente listo');

    await client.query('COMMIT');
    console.log('\n🎉 TODOS LOS USUARIOS CREADOS/ACTUALIZADOS EXITOSAMENTE');
    
    // Verificación
    const verify = await client.query(
      `SELECT email, nombre, rol, onboarding_completo, is_active
       FROM usuarios
       WHERE email IN ('proveedor.test@glowapp.test', 'salon.test@glowapp.test', 'cliente.test@glowapp.test')
       ORDER BY rol`
    );
    console.table(verify.rows);

  } catch (e) {
    await client.query('ROLLBACK');
    console.error('❌ ERROR:', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();