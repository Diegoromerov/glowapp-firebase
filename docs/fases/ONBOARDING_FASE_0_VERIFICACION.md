# Onboarding SaaS — Fase 0: Verificación (sin cambios funcionales)

- **Commit SHA:** `57c135e40256a7ad5099633e6430094e24e41a43` (glowapp-landing monorepo)
- **Fecha de ejecución de queries:** 2026-12-15 ~22:10 UTC (17:10 hora local UTC-5)
- **Base consultada:** Producción — Railway project `glowapp`, environment `production`, Postgres `glowapp-postgis-clean.railway.internal:5432/railway` (vía `railway ssh --service glowapp-api --environment production`, script `pg` con `BEGIN READ ONLY ... ROLLBACK`)
- **Reglas respetadas:** solo SELECT, transacción de solo lectura con ROLLBACK, cero cambios en BD/código de producción, sin datos personales en la salida.

## Tabla de hallazgos

| Hallazgo | Estado | Evidencia |
|---|---|---|
| T1 — `createSalon` hardcodea `plan_saas = 'FREE_TRIAL'`; `saasBootstrapRoutes` no preserva FREE_TRIAL → FREEMIUM se convierte en FREE_TRIAL | `LECTURA DE CÓDIGO` | `backend/src/controllers/salonController.js:112` (INSERT plan_saas='FREE_TRIAL'); `backend/src/routes/saasBootstrapRoutes.js:151-154` (preserveStoredPlan solo para planes ≠ FREE_TRIAL); test existente `saasBootstrapRoutes.test.js` (3/3 PASS) valida planes heredados PRO |
| T2 — `createSalon` marca `onboarding_completo = true` sin consentimiento legal | `LECTURA DE CÓDIGO` + `VERIFICADO POR DATOS` (Q3=18) | `backend/src/controllers/salonController.js:144,178` (`UPDATE usuarios SET rol='SALON', onboarding_completo = true`); único punto que guarda consentimiento: `backend/src/controllers/authController.js:550-557` (PATCH /api/auth/onboarding) |
| T2b — login hace auto-reconciliation de `onboarding_completo = true` | `LECTURA DE CÓDIGO` | `backend/src/controllers/authController.js:267-274` (SALON) y `286-297` (PRESTADOR) |
| T3 — `saas_trial_*` NULL: no hay bloqueo ni fuga de ingresos por entitlements | `LECTURA DE CÓDIGO` + `VERIFICADO POR DATOS` (Q2=0) | Entitlements derivan solo de `PLAN_ENTITLEMENTS[plan]` (`backend/src/config/saasEntitlements.js`); `saasBootstrapRoutes.js:190-205` escribe fechas solo en INSERT FOR FREE_TRIAL; `salonIdentity.js:69-80` no las setea |
| T4 — concurrencia de `createSalon` protegida por advisory lock | `LECTURA DE CÓDIGO` | `backend/src/controllers/salonController.js:127` `SELECT pg_advisory_xact_lock(73001, $1::integer)`; test `salonCreateIdempotency.test.js` |
| T5 — `firestore-provider.rules` no se despliega en CI | `NO CONCLUYENTE` | `firebase.json` root apunta a `firestore-client.rules`; `.github/workflows/backend-ci.yml` no menciona deploy de Firestore; `apps/glow_provider/firebase.json` solo hosting. Requiere confirmar en consola Firebase |
| T6 — Rate limiting: solo `authLimiter` en rutas auth | `LECTURA DE CÓDIGO` | `backend/src/middleware/rateLimiter.js` (authLimiter 20 req/15 min por IP); `authRoutes.js:11,35`; `saasBootstrapRoutes.js` sin limitador; `saasCatalogRoutes.js` sin limitador |
| Q3 — 18 de 20 salones con dueño `onboarding_completo=true` SIN consentimiento legal registrado | `VERIFICADO POR EJECUCIÓN` | Query Q3 en producción (ver abajo) |
| Q2 — 0 trials sin fechas | `VERIFICADO POR EJECUCIÓN` | Query Q2 en producción = 0 |

## Resultados Q1–Q6 (producción, 2026-12-15 22:10 UTC)

| Query | Resultado | Base consultada | Fecha/hora ejecución |
|---|---|---|---|
| `total_salones` | **20** | producción glowapp (Railway production, glowapp-postgis-clean) | 2026-12-15 ~22:10 UTC |
| `total_duenos` | **19** | idem | idem |
| **Q3** `sin_consentimiento` | **18** | idem | idem |
| **Q3b** por mes | **2026-11: 18** | idem | idem |
| **Q2** `trials_sin_fechas` | **0** | idem | idem |
| **Q1** distribución planes | **FREE_TRIAL_LEGACY: 14** · **FREE_TRIAL: 4** | idem | idem |
| **Q4** duplicados por dueño | **owner_id 121 → 2 salones** | idem | idem |
| **Q5** salones sin membership OWNER activa | **2** | idem | idem |
| **Q6** altas últimos 30 días | **2026-11-24: 15** · **2026-11-25: 1** · **2026-11-28: 4** | idem | idem |

### CSV generados (sin datos personales: solo id, created_at, plan)
- `docs/fases/fase0_q3_sin_consentimiento.csv` — 18 filas (17 usuarias distintas: id 121 tiene 2 salones)
- `docs/fases/fase0_q2_trials_sin_fechas.csv` — 0 filas (solo cabecera)

### Ajustes de columnas aplicados sobre el SQL del prompt
- `salones.owner_id` → **`salones.id_dueno`** (migración 067 línea 42)
- `salones.created_at` → **`salones.creado_at`** (migración 067 línea 54)
- `memberships.salon_id` → **`memberships.business_profile_id`** (migración 082 línea 7; Q5 une por `s.business_profile_id = m.business_profile_id`)
- Q2/Q1 filtran `saas_plan IN ('FREE_TRIAL','FREE_TRIAL_LEGACY')` (la migración 203 renombró planes FREE_TRIAL a FREE_TRIAL_LEGACY)
- El SQL exacto ejecutado quedó en `docs/fases/fase0_queries.sql`

## Conclusión B2 (una línea)

> **Un salón con FREE_TRIAL y fechas NULL conserva acceso a todos los entitlements de su plan (MAP_VISIBILITY, TEAM_MANAGEMENT, ONLINE_BOOKING, INVENTORY, etc.) indefinidamente: NO hay fuga de ingresos por entitlements (derivan solo del plan), el trial infinito es riesgo operativo de cobro, no técnico.** En producción hoy Q2 = 0 (no hay filas con fechas NULL).

## T5 — Firestore rules

`firestore-provider.rules` existe en repo (205 líneas; colecciones `business_profiles`, `salons` con reglas basadas en `ownerId`, `teamMemberIds`, `users.roles`). No hay evidencia en repo de despliegue en CI (`.github/workflows/backend-ci.yml` no hace deploy de Firestore; `firebase.json` raíz usa `firestore-client.rules`; `apps/glow_provider/firebase.json` solo hosting). **Estado: `NO CONCLUYENTE`** — falta acceso a consola Firebase para confirmar si la versión desplegada coincide con este archivo.

## T6 — Rate limiting

- `POST /api/salon/create`: `authMiddleware`, **sin rate limiter específico** (solo `authLimiter` 20 req/15 min por IP si monta por `authRoutes`; `salonRoutes.js:44` usa `authMiddleware` sin limiter).
- `POST /api/saas/bootstrap`: sin rate limiter (`saasBootstrapRoutes.js`).
- `PATCH /api/auth/onboarding`: `authLimiter` 20 req/15 min (IP) vía `authRoutes.js:35`.
- `GET /api/saas/catalog`: sin rate limiter.
- Evidencia: `backend/src/middleware/rateLimiter.js`, `backend/src/routes/authRoutes.js:11,35`, `backend/src/routes/salonRoutes.js:44`.

## Recomendación final

**Se confirma severidad ROJA por exposición legal:** 18 de 20 salones (90 %) tienen dueño con `onboarding_completo = true` y **sin** `habeas_data_accepted_at` / `terminos_accepted_at` registrados (Q3=18; Q3b: todos de 2026-11). Causa: `createSalon` + auto-reconciliation en login marcan onboarding completo sin pasar por `PATCH /api/auth/onboarding` (único que guarda el consentimiento). Exposición Ley 1581/2012 (Habeas Data). Corrección en Fase 1.
