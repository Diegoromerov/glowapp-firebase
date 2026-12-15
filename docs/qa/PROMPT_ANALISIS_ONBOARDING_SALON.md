# Prompt de Análisis: Onboarding de Salón (SaaS)

## Contexto
Este prompt está diseñado para evaluar exhaustivamente el flujo de onboarding de salones en GlowApp Provider (app proveedor/salón). Usa los archivos del repositorio `glowapp-landing` como fuente de verdad.

---

## Fuentes de Evidencia Obligatorias

| Archivo | Qué Analiza |
|---------|-------------|
| `apps/glow_provider/lib/screens/auth/onboarding_screen.dart` (líneas 1-340, 916-1931) | UI/UX del formulario salón, validaciones, envío, idempotencia |
| `apps/glow_provider/lib/screens/salon/salon_shell.dart` (líneas 1-200) | Shell SaaS, `_cargarPlan()`, `provisionTenant()`, `entitlements` |
| `docs/fases/ONBOARDING_FASE_1_PUERTA_SAAS.md` | Flujo actualizado, reintentos, validación producción |
| `docs/fases/ONBOARDING_FASE_2_CONFIGURACION_SALON.md` | Datos básicos, horario, catálogo, criterios de cierre |
| `backend/src/routes/saasBootstrapRoutes.js` | `provisionTenant`, `createSalon`, idempotencia, planes |
| `backend/src/routes/public/leads.js` (si aplica) | Rate limit, validación Turnstile |
| `firestore-provider.rules` | Reglas de acceso a `salones`, `business_profiles` |
| `backend/tests/authSchemasUnit.test.js` (línea 93) | Esquema validación onboarding (rol: 'salon') |

---

## Áreas de Análisis Requeridas

### 1. Flujo Completo (End-to-End)
- [ ] Paso a paso desde selección de rol "Salón (SaaS)" hasta `/salon` shell
- [ ] Puntos de fallo y recuperación (reintentos, idempotencia)
- [ ] Qué sucede si el usuario cierra la app a mitad del flujo

### 2. Validaciones Frontend vs Backend
- [ ] Campos obligatorios/opcionales en UI vs validaciones en API
- [ ] Validación de NIT colombiano, teléfono, coordenadas
- [ ] Manejo de errores de red, timeouts, 409/401/500

### 3. Provisioning SaaS (Tenant + Business Profile + Salón)
- [ ] `SaasApiService.provisionTenant()`: cuándo se llama, qué crea, idempotencia
- [ ] `AuthService.createSalon()`: cuándo se llama, deduplicación (`created: false`)
- [ ] Orden: bootstrap → crear salón → re-bootstrap → legal → invitaciones
- [ ] Qué pasa si falla el 2º bootstrap (líneas 253-263 onboarding_screen.dart)

### 4. Planes y Entitlements
- [ ] Selector de planes (`_buildPlanSelector()`): planes comerciales vs fallback
- [ ] Límites: `TEAM_SEATS`, `DIRECT_BOOKINGS`, `MAP_VISIBILITY`, etc.
- [ ] `entitlements` viajan con el salón → `_tiene(capacidad)` en shell
- [ ] Planes heredados (`plan_saas` distinto de FREE_TRIAL) - PR #54

### 5. Horario Comercial de Sede
- [ ] `SalonBusinessHoursEditor` en onboarding vs edición posterior en `/salon/perfil`
- [ ] `salones.horario_atencion` JSONB vs `perfiles_prestador.weekly_schedule`
- [ ] Independencia del horario de profesionales

### 6. Ubicación y Mapa
- [ ] Builder de dirección estructurada (tipo vía, #, placa, complemento)
- [ ] Geocodificación Nominatim (rate limit, fallback manual)
- [ ] Mapa interactivo OSM + confirmación + toggle "Publicar en mapa"
- [ ] Requisitos para descubrimiento: `MAP_VISIBILITY` + `location_enabled` + servicios activos

### 7. Equipo / Invitaciones
- [ ] Invitaciones opcionales en onboarding (no bloquean)
- [ ] Roles: admin, manager, staff
- [ ] Reenvío desde "Mi Equipo" tras fallos
- [ ] Límites por plan (`TEAM_SEATS`)

### 8. Aceptación Legal
- [ ] Habeas Data (Ley 1581/2012)
- [ ] **Términos de Licencia SaaS** (distintos de términos cliente/prestador)
- [ ] Momento: **después** de confirmar tenant (línea 285-294)

### 9. Seguridad y Autorización
- [ ] `SalonShell`: `_tenantReady` gate antes de renderizar módulos
- [ ] `ownerGuard` / `membershipGuard` en rutas API
- [ ] RLS en `business_profiles`, `salones` (migración 197)
- [ ] Rate limit en endpoints públicos

### 10. Observabilidad y QA
- [ ] Logs de correlación (X-Trace-Id)
- [ ] Métricas: tiempo onboarding, drop-off por paso, errores por tipo
- [ ] Cuentas QA documentadas (`docs/fases/QA_SALON_FASE_2.md`)
- [ ] Pruebas de idempotencia (crear → reintentar → mismo salon_id)

---

## Formato de Entrega

Genera un informe en Markdown con:

```markdown
# Análisis Onboarding Salón — [Fecha]

## Resumen Ejecutivo
- Estado general: [VERDE/AMARILLO/ROJO]
- Riesgo principal:
- Acción inmediata:

## Hallazgos por Área
### 1. Flujo E2E
- ✅ / ⚠️ / ❌ [Hallazgo con evidencia: archivo:línea]
- ...

### 2. Validaciones
...

## Matriz de Riesgos
| Riesgo | Probabilidad | Impacto | Mitigación | Dueño |
|--------|--------------|---------|------------|-------|
| ...    | Alta/Media/Baja | Alto/Medio/Bajo | ... | ... |

## Deuda Técnica / Mejora
- [ ] [Descripción] — Archivo:línea — Prioridad: P0/P1/P2

## Pruebas Faltantes / Cobertura
- [ ] Caso: [descripción] — Tipo: unit/integration/e2e
```

---

## Preguntas Guía para el Analista

1. **¿El flujo soporta correctamente un usuario que ya tiene salón heredado (plan distinto de FREE_TRIAL)?** Ver PR #54, líneas 47-48 Fase 1.
2. **¿Qué pasa si `provisionTenant()` lanza 409 "no tiene salón registrado" pero `createSalon()` falla tras guardar el salón?** Ver líneas 229-263 onboarding_screen.dart.
3. **¿Los `entitlements` del plan se validan en backend o solo en frontend?** Buscar `entitlements` en `saasBootstrapRoutes.js` y `salon_shell.dart`.
4. **¿El horario comercial (`horario_atencion`) se usa en disponibilidad de citas o solo es informativo?** Ver Fase 2, línea 14 y `docs/fases/FASE_4_AGENDA_RESERVAS.md` línea 60.
5. **¿Hay tests de integración que cubran: crear salón → reintentar → mismo ID → bootstrap idempotente → legal → invitaciones?**
6. **¿El builder de dirección estructurada cubre todos los tipos de vía colombianos?** Ver `_viaTypes` línea 69-77 y municipios en `colombia_municipalities.dart`.
7. **¿Qué ocurre si Nominatim no responde (timeout 4s)?** Ver `_geocodeAddressAndFixOnMap()` líneas 103-155.
8. **¿Las invitaciones de equipo consumen cupo `TEAM_SEATS` al enviarse o al aceptarse?**
9. **¿Hay telemetría de pasos del onboarding (iniciado, plan seleccionado, dirección fijada, legal aceptado, enviado, éxito/fallo)?**
10. **¿El onboarding funciona igual en web (Firebase Hosting) y nativo (Android/iOS)?** Diferencias en GPS, permisos, mapas.

---

## Comandos de Verificación Rápida

```bash
# 1. Buscar todos los endpoints de onboarding salón
grep -rn "salon.*onboard\|onboard.*salon\|createSalon\|provisionTenant" backend/src/routes/ apps/glow_provider/lib/

# 2. Ver esquemas de validación
cat backend/tests/authSchemasUnit.test.js | grep -A 20 "onboardingSchema"

# 3. Ver migraciones relevantes
ls backend/migrations/ | grep -E "197|198|saas|salon|business_profile"

# 4. Tests de idempotencia
grep -rn "idempoten\|reintento\|created.*false" apps/glow_provider/lib/screens/auth/onboarding_screen.dart backend/src/routes/saasBootstrapRoutes.js

# 5. Cobertura de tests
grep -rn "onboarding\|SalonShell\|provisionTenant" apps/glow_provider/test/ backend/tests/ 2>/dev/null | head -30
```

---

## Criterios de Aceptación Mínimos (Definition of Done)

- [ ] Flujo E2E documentado con diagrama de estados
- [ ] Todos los campos validados en frontend Y backend
- [ ] Idempotencia probada: 3 reintentos consecutivos = 1 salón
- [ ] Planes heredados migran sin degradar cuenta
- [ ] Horario comercial persiste y se usa en disponibilidad
- [ ] Ubicación fijada en mapa → `can_show_on_map` = true
- [ ] Invitaciones no bloquean acceso; reenvío funcional
- [ ] Legal SaaS aceptado tras tenant confirmado
- [ ] Shell no renderiza módulos sin `_tenantReady`
- [ ] Logs de correlación en cada paso crítico
- [ ] Cuentas QA documentadas y limpiables
- [ ] Cobertura tests: unit ≥80%, integration ≥3 casos E2E