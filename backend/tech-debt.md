# Tech Debt — GlowApp Backend

> Inventario vivo de deuda técnica conocida. Cada entrada debe tener dueño, severidad y criterio de "resuelto".

---

## Clasificación de Severidad

| Código | Significado | SLA |
|--------|-------------|-----|
| **P0** | Bloquea gate de producción / riesgo legal | Inmediato |
| **P1** | No bloquea si queda documentado como riesgo aceptado | ≤ 1 sprint |
| **P2** | Deuda técnica / mejora | ≤ 3 sprints |

---

## Entradas Actuales

### 1. 🔴 P0 — Biometric consent & cleanup (resuelto en Fase 0)
- **Archivo:** `backend/src/routes/v1/beautyScanRoutes.js`
- **Qué:** Consentimiento biométrico ANTES de multer, límites 5MB, MIME filter, user_id solo del JWT, cleanup garantizado con `await Promise.all`.
- **Test:** `backend/src/tests/beautyScanRoutes.phase0.test.js` (7/7 passing)
- **Estado:** ✅ Resuelto (commit actual)

### 2. 🔴 P0 — Clean install migraciones (resuelto en Fase 1)
- **Archivo:** `backend/scripts/prepareRlsDatabase.js` (MIGRACIONES_BASE_NUEVA)
- **Qué:** Agregados prerequisitos faltantes: 007, 023, 044, 083, 085, 165, 220.
- **Verificación:** `node scripts/verify-migration-deps.js` → exit 0
- **Estado:** ✅ Resuelto (commit actual)

### 3. 🔴 P0 — Auth lookup email_verificado (resuelto en Fase 1)
- **Archivo:** `backend/migrations/220_fix_auth_lookup_email_verificado.sql`
- **Qué:** DROP + CREATE FUNCTION `app_usuario_para_login` con firma completa (incluye `email_verificado` y filtro `is_active`).
- **Estado:** ✅ Resuelto (commit actual)

### 4. 🔴 P1 — Script migrate destructivo (resuelto en Fase 2)
- **Archivo:** `backend/package.json` → `migrate`
- **Qué:** Guard que bloquea si `NODE_ENV=production` o `DATABASE_URL` no es localhost.
- **Estado:** ✅ Resuelto (commit actual)

### 5. 🔴 P1 — Secretos en repo (resuelto en Fase 2)
- **Eliminados:** `backend/backup_pre029_real.sql` (credenciales Railway), `backend/public/main.dart.js` (bundle 5.9MB)
- **gitignore:** `key.properties`, `*.jks`, `*.p12`
- **Escaneo gitleaks:** 35 hallazgos, 0 reales (todos placeholders/test)
- **Estado:** ✅ Resuelto (commit actual)

### 6. 🟡 P1 — CI backend incompleto (resuelto en Fase 3)
- **Archivo:** `.github/workflows/backend-ci.yml`
- **Qué:** Suite completa (340 tests) + pgvector service + OpenAPI 100% (447 ops, 0 deriva)
- **Estado:** ✅ Resuelto (commit actual)

### 7. 🟡 P1 — RAG/pgvector operable (resuelto en Fase 3)
- **Archivos:** `docker-compose.yml` (servicio pgvector), `scripts/verifyRagSchema.js`
- **Qué:** `docker-compose up` levanta pgvector + `verifyRagSchema.js` verde
- **Estado:** ✅ Resuelto (commit actual)

---

## Pendientes (No resueltos en Fases 0-4)

### 8. 🟡 P1 — Webhook Wompi: validación firma + idempotencia
- **Archivo:** `backend/src/controllers/bookingController.js` → `wompiWebhook`
- **Qué:** Validar `x-wompi-signature` con `WOMPI_EVENTS_SECRET`; rechazar si no coincide. Idempotencia por `event_id` (tabla `wompi_webhook_events` con UNIQUE).
- **Severidad:** P0 si se confirma en producción

### 9. 🟡 P1 — Variables de entorno faltantes para producción
- **Faltantes:** `WOMPI_PAYOUTS_ACCOUNT_ID`, `FIREBASE_WEB_APP_ID`, `FCM_VAPID_KEY`
- **Archivo:** `.env.example` apunta a claves `pub_test_/prv_test_` y sandbox
- **Acción:** Documentar migración a producción + validación pre-deploy

### 10. 🟡 P1 — Simulador de pago: aserción de arranque
- **Archivo:** `backend/index.js` (early) o `backend/src/routes/bookingRoutes.js`
- **Qué:** Si `NODE_ENV=production` y `ALLOW_PAYMENT_SIMULATOR=true` → `process.exit(1)` con mensaje claro.

### 11. 🟢 P2 — README desactualizado
- **Archivo:** `README.md`
- **Qué:** Dice que backend vive en `belleza-app`; backend está en `backend/`. Alinear.

### 12. 🟢 P2 — Funciones anunciadas sin flujo operativo
- Multi-sede, WhatsApp, documentos fiscales (DIAN), marca personalizada
- **Acción:** Confirmar que ninguna UI/catálogo los promete como disponibles. DIAN apagado (falla cerrada) hasta elegir proveedor.

### 13. 🟢 P2 — Localización incompleta
- **Faltante:** Portugués (existen `es` y `en`). Revisar cadenas fijas en código.

### 14. 🟢 P2 — 74 TODO/FIXME/HACK en código
- **Acción:** Clasificar cada uno: obsoleto → borrar; ticket → crear issue; bloqueante → mover a P0/P1.

### 15. 🟢 P2 — Puertos inconsistentes (8080 vs 3000)
- **Backend:** 8080 (Dockerfile, docker-compose, Railway)
- **Admin BFF:** 3000 (verificar en `admin/` package.json)
- **Acción:** Documentar o unificar.

---

## Cómo usar este documento

1. **Al cerrar un PR:** Si resuelve una entrada, actualiza estado a ✅ y añade commit.
2. **Al encontrar deuda nueva:** Añade entrada con severidad, archivo, descripción y dueño.
3. **En planning de sprint:** Priorizar P0 > P1 > P2. No meter P2 si hay P0/P1 abiertos.

---

*Última actualización: 10 dic 2026 (commit Fases 0-4)*
