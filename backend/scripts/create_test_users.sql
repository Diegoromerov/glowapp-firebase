-- Script SQL para crear tres usuarios de prueba en GlowApp
-- Ejecutar en la consola de base de datos de Railway (dashboard → Postgres → Query)
-- O usar: psql "postgresql://..." -f create_test_users.sql

-- Contraseña hasheada para 'TestGlow2026!' (bcrypt, 10 rounds)
-- Generada con: bcrypt.hashSync('TestGlow2026!', 10)
\set password_hash '$2a$10$eQ/l2HylbQu8wFPqihzx8OnPiw3lnavrYwf9vWCqlAaen66TmFALS'

-- Obtener tenant_id de plataforma
\set tenant_id (SELECT id FROM tenants ORDER BY es_plataforma DESC, id ASC LIMIT 1)

-- Centro GPS por defecto (Bogotá)
\set centro_lat 4.6735
\set centro_lon -74.1422

-- ============================================
-- 1. USUARIO PROVEEDOR (PRESTADOR)
-- ============================================
INSERT INTO usuarios (email, nombre, foto_url, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
VALUES (
  'proveedor.test@glowapp.test',
  'Proveedor Test',
  'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=300&h=300&fit=crop&crop=faces&auto=format',
  'LOCAL',
  'demo_proveedor.test',
  'PRESTADOR',
  :'password_hash',
  true,
  :'tenant_id'
)
ON CONFLICT (email) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  foto_url = EXCLUDED.foto_url,
  onboarding_completo = true,
  is_active = true,
  tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
  password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
  rol = EXCLUDED.rol
RETURNING id;

-- Guardar ID del proveedor para uso posterior
\gset proveedor_id

-- Perfil de prestador
INSERT INTO perfiles_prestador (id, business_name, description, estatus_verificacion, is_active, rating_avg, rating_count, tenant_id, ubicacion, weekly_schedule, active_start_hour, active_end_hour)
VALUES (
  :'proveedor_id',
  'Studio Proveedor Test',
  'Proveedor de prueba para testing con clientes. Servicios de cabello, uñas y maquillaje.',
  'APROBADO',
  true,
  4.9,
  25,
  :'tenant_id',
  ST_SetSRID(ST_MakePoint(:'centro_lon', :'centro_lat'), 4326)::geography,
  '{"lunes":{"activo":true,"inicio":9,"fin":19},"martes":{"activo":true,"inicio":9,"fin":19},"miercoles":{"activo":true,"inicio":9,"fin":19},"jueves":{"activo":true,"inicio":9,"fin":19},"viernes":{"activo":true,"inicio":9,"fin":20},"sabado":{"activo":true,"inicio":9,"fin":17},"domingo":{"activo":false}}'::jsonb,
  9,
  19
)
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
  tenant_id = COALESCE(perfiles_prestador.tenant_id, EXCLUDED.tenant_id);

-- Servicios del proveedor
INSERT INTO services (provider_id, name, description, price, duration_minutes, category, is_active, tenant_id)
VALUES
  (:'proveedor_id', 'Corte y peinado', 'Corte con lavado y secado', 65000, 45, 'Cabello', true, :'tenant_id'),
  (:'proveedor_id', 'Manicure semipermanente', 'Esmaltado de larga duración', 55000, 50, 'Uñas', true, :'tenant_id'),
  (:'proveedor_id', 'Maquillaje social', 'Look de día o de noche', 120000, 75, 'Maquillaje', true, :'tenant_id')
ON CONFLICT (provider_id, name) DO UPDATE SET
  description = EXCLUDED.description,
  price = EXCLUDED.price,
  duration_minutes = EXCLUDED.duration_minutes,
  category = EXCLUDED.category,
  is_active = true;

-- Portafolio del proveedor
DELETE FROM portfolio_items WHERE provider_id = :'proveedor_id';
INSERT INTO portfolio_items (provider_id, image_url, title, category, tenant_id)
VALUES
  (:'proveedor_id', 'https://images.unsplash.com/photo-1560869713-7d0a29430803?w=600&auto=format', 'Corte moderno', 'Cabello', :'tenant_id'),
  (:'proveedor_id', 'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=600&auto=format', 'Uñas decoradas', 'Uñas', :'tenant_id');

-- ============================================
-- 2. USUARIO SALÓN (SALON)
-- ============================================
INSERT INTO usuarios (email, nombre, foto_url, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
VALUES (
  'salon.test@glowapp.test',
  'Salón Test',
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=300&h=300&fit=crop&crop=faces&auto=format',
  'LOCAL',
  'demo_salon.test',
  'SALON',
  :'password_hash',
  true,
  :'tenant_id'
)
ON CONFLICT (email) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  foto_url = EXCLUDED.foto_url,
  onboarding_completo = true,
  is_active = true,
  tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
  password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
  rol = EXCLUDED.rol
RETURNING id;

\gset salon_id

-- Business Profile para el salón
INSERT INTO business_profiles (name, city, tenant_id, created_by)
VALUES ('Salón de Belleza Test', 'Bogotá', :'tenant_id', :'salon_id')
ON CONFLICT DO NOTHING
RETURNING id;

\gset bp_id

-- Si ya existía, obtener el ID
SELECT id FROM business_profiles WHERE name = 'Salón de Belleza Test' AND tenant_id = :'tenant_id' AND created_by = :'salon_id' \gset bp_id

-- Salón (sede)
INSERT INTO salones (business_profile_id, nombre, direccion, ciudad, telefono, id_dueno, is_active, tenant_id)
VALUES (:'bp_id', 'Salón de Belleza Test - Sede Principal', 'Calle 123 #45-67', 'Bogotá', '+573001234567', :'salon_id', true, :'tenant_id')
ON CONFLICT DO NOTHING
RETURNING id;

\gset salon_sede_id

SELECT id FROM salones WHERE business_profile_id = :'bp_id' AND id_dueno = :'salon_id' \gset salon_sede_id

-- Membership ADMIN para el dueño del salón
INSERT INTO memberships (user_id, business_profile_id, role, status, salon_id, tenant_id)
VALUES (:'salon_id', :'bp_id', 'ADMIN', 'ACTIVE', :'salon_sede_id', :'tenant_id')
ON CONFLICT (user_id, business_profile_id) DO UPDATE SET
  role = 'ADMIN', status = 'ACTIVE', salon_id = :'salon_sede_id';

-- ============================================
-- 3. USUARIO CLIENTE (CLIENTE)
-- ============================================
INSERT INTO usuarios (email, nombre, auth_provider, provider_id, rol, password_hash, onboarding_completo, tenant_id)
VALUES (
  'cliente.test@glowapp.test',
  'Cliente Test',
  'LOCAL',
  'demo_cliente.test',
  'CLIENTE',
  :'password_hash',
  true,
  :'tenant_id'
)
ON CONFLICT (email) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  onboarding_completo = true,
  is_active = true,
  tenant_id = COALESCE(usuarios.tenant_id, EXCLUDED.tenant_id),
  password_hash = COALESCE(usuarios.password_hash, EXCLUDED.password_hash),
  rol = EXCLUDED.rol
RETURNING id;

\gset cliente_id

-- ============================================
-- RESUMEN
-- ============================================
SELECT '=== USUARIOS DE PRUEBA CREADOS ===' AS info;
SELECT email, nombre, rol, onboarding_completo, is_active
FROM usuarios
WHERE email IN ('proveedor.test@glowapp.test', 'salon.test@glowapp.test', 'cliente.test@glowapp.test')
ORDER BY rol;