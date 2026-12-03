# Tarea 16 — regresión contractual y de backend

**Plan:** Fase 2, Subfase 2.1  
**Fecha:** 2 de diciembre de 2026 (America/Bogota)  
**Estado:** **PARCIAL**; las comprobaciones sin PostgreSQL aprobaron, la suite integral con PostGIS no se pudo ejecutar.

## Alcance y aislamiento

Se revisó el workflow `.github/workflows/backend-ci.yml` y se ejecutaron localmente los chequeos que no requieren una base de datos. La CI exige PostgreSQL/PostGIS efímero (`postgis/postgis:16-3.4`) para migraciones, roles/RLS, contratos e integraciones. No se apuntaron las pruebas al Railway QA remoto ni se modificaron datos externos.

## Resultados ejecutados

| Verificación | Resultado |
|---|---|
| `node --test src/tests/*.nodetest.js` | **154 aprobadas, 0 fallidas** |
| Diez grupos Jest pre-Postgres declarados en el workflow | **10 suites, 51 pruebas aprobadas, 0 fallidas**. Se usaron `JWT_SECRET` y `BIOMETRIC_ENCRYPTION_KEY` efímeros, generados solo en el proceso local. |
| `node --check` sobre `backend/src` y `backend/scripts` | **678 archivos revisados; sin errores de sintaxis** |
| `python tools/verificar_contrato_api.py .` | **397 rutas publicadas compatibles con las llamadas de las apps** |

Total ejecutado: **205 pruebas Node/Jest aprobadas**, más 678 chequeos de sintaxis y el verificador de 397 rutas.

## Bloqueo de PostgreSQL local

Docker está instalado, pero el servicio `com.docker.service` aparece detenido. Docker Desktop no logró iniciar el motor Linux; el cliente Docker recibió HTTP 500 al consultar la API del motor. Intentar iniciar el servicio desde esta sesión terminó con acceso denegado (`Cannot open 'com.docker.service' service`). No se utilizó PostgreSQL remoto como sustituto porque las pruebas de CI preparan esquemas, roles y fixtures.

## Verificaciones pendientes

- Preparar la base efímera mediante `backend/scripts/prepareRlsDatabase.js` y verificar que la segunda ejecución sea idempotente.
- Ejecutar verificación del catálogo DANE, aislamiento de tenants y métricas logísticas.
- Ejecutar contratos que requieren PostgreSQL: audience binding, routers montados, endpoints críticos y esquema del agente Hermes.
- Ejecutar las suites de integración PostgreSQL descritas en el workflow.
- Sembrar catálogo sintético local y ejecutar el smoke E2E de `/api/providers` con el rol restringido.
- Incorporar la evidencia existente de Firebase/reglas y cliente/API del plan en la matriz final cuando se complete el bloque con Postgres. Los registros previos están en `FASE_2_EJECUCION_2026-11-29.md`; el estado visual autenticado de Tarea 15 está en `TAREA_15_REVISION_VISUAL.md`.

La Tarea 16 no queda aprobada ni cerrada hasta ejecutar el bloque PostgreSQL/PostGIS. Los resultados anteriores son locales y no acreditan por sí solos el estado remoto de QA.
