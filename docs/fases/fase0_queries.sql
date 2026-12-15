-- ============================================================================
-- FASE 0 — Consultas de impacto (solo lectura)
-- Ejecutadas el 2026-12-15 ~22:10 UTC contra producción:
--   Railway project glowapp / environment production
--   Postgres: glowapp-postgis-clean.railway.internal:5432/railway
--   Vía: railway ssh --service glowapp-api --environment production
--        (script Node con pg, transacción BEGIN READ ONLY ... ROLLBACK)
--
-- Columnas verificadas contra backend/migrations/:
--   salones.id_dueno          (067_create_multi_salon_ddl.sql:42)  [NO owner_id]
--   salones.creado_at         (067_create_multi_salon_ddl.sql:54)  [NO created_at]
--   salones.business_profile_id (189_explicit_salon_business_profile.sql:14)
--   memberships.business_profile_id (082_memberships.sql:7)         [NO salon_id]
-- ============================================================================

BEGIN READ ONLY;

-- Denominadores
SELECT COUNT(*) AS total_salones FROM salones;
SELECT COUNT(DISTINCT id_dueno) AS total_duenos FROM salones;

-- Q3: dueños con onboarding "completo" sin consentimiento legal registrado
SELECT COUNT(*) AS sin_consentimiento
FROM usuarios u
JOIN salones s ON s.id_dueno = u.id
WHERE u.onboarding_completo = true
  AND (u.habeas_data_accepted_at IS NULL OR u.terminos_accepted_at IS NULL);

-- Q3b: desglose por mes de creación del salón
SELECT to_char(date_trunc('month', s.creado_at), 'YYYY-MM') AS mes,
       COUNT(*) AS sin_consentimiento
FROM usuarios u
JOIN salones s ON s.id_dueno = u.id
WHERE u.onboarding_completo = true
  AND (u.habeas_data_accepted_at IS NULL OR u.terminos_accepted_at IS NULL)
GROUP BY 1 ORDER BY 1;

-- Q2: trials sin fechas
SELECT COUNT(*) AS trials_sin_fechas
FROM business_profiles
WHERE saas_plan IN ('FREE_TRIAL','FREE_TRIAL_LEGACY')
  AND (saas_trial_started_at IS NULL OR saas_trial_ends_at IS NULL);

-- Q1: distribución de planes
SELECT saas_plan, COUNT(*) FROM business_profiles GROUP BY saas_plan ORDER BY 2 DESC;

-- Q4: salones duplicados por dueño
SELECT id_dueno AS owner_id, COUNT(*) AS n
FROM salones GROUP BY id_dueno HAVING COUNT(*) > 1;

-- Q5: salones sin membresía OWNER activa
SELECT s.id FROM salones s
LEFT JOIN memberships m
  ON m.business_profile_id = s.business_profile_id
 AND m.role = 'OWNER' AND m.status = 'ACTIVE'
WHERE m.id IS NULL;

-- Q6: salones creados en los últimos 30 días, por día
SELECT to_char(date_trunc('day', creado_at), 'YYYY-MM-DD') AS dia, COUNT(*)
FROM salones
WHERE creado_at > now() - interval '30 days'
GROUP BY 1 ORDER BY 1;

-- CSV Q3 (solo id, fecha alta, plan — sin datos personales)
SELECT u.id, s.creado_at AS created_at, COALESCE(bp.saas_plan, s.plan_saas) AS plan
FROM usuarios u
JOIN salones s ON s.id_dueno = u.id
LEFT JOIN business_profiles bp ON bp.id = s.business_profile_id
WHERE u.onboarding_completo = true
  AND (u.habeas_data_accepted_at IS NULL OR u.terminos_accepted_at IS NULL)
ORDER BY u.id;

-- CSV Q2 (solo id, fecha alta, plan — sin datos personales)
SELECT id, created_at, saas_plan AS plan
FROM business_profiles
WHERE saas_plan IN ('FREE_TRIAL','FREE_TRIAL_LEGACY')
  AND (saas_trial_started_at IS NULL OR saas_trial_ends_at IS NULL)
ORDER BY created_at NULLS LAST;

ROLLBACK;
