# Tarea 16 — regresión contractual y de backend

**Plan:** Fase 2, Subfase 2.1  
**Fecha de cierre:** 3 de diciembre de 2026 (America/Bogota)
**Estado:** **COMPLETA**; el bloque PostgreSQL/PostGIS y los gates declarados en CI finalizaron correctamente.

## Alcance y aislamiento

Se revisó el workflow `.github/workflows/backend-ci.yml`. La CI usa PostgreSQL/PostGIS efímero (`postgis/postgis:16-3.4`) para migraciones, roles/RLS, contratos e integraciones. El 3 de diciembre se completó el run [Backend CI #700](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47068263524), asociado al commit `90d2a1ecfd11438d5eb1f1b232a12ff0c5631f65`; el job terminó `success` y cada uno de sus pasos, incluido el contenedor PostGIS, el bloque PostgreSQL y el smoke E2E con rol restringido, finalizó correctamente. No se apuntaron pruebas a Railway QA ni se modificaron datos externos.

## Resultados ejecutados

| Verificación | Resultado |
|---|---|
| `node --test src/tests/*.nodetest.js` | **154 aprobadas, 0 fallidas** |
| Diez grupos Jest pre-Postgres declarados en el workflow | **10 suites, 51 pruebas aprobadas, 0 fallidas**. Se usaron `JWT_SECRET` y `BIOMETRIC_ENCRYPTION_KEY` efímeros, generados solo en el proceso local. |
| `node --check` sobre `backend/src` y `backend/scripts` | **678 archivos revisados; sin errores de sintaxis** |
| `python tools/verificar_contrato_api.py .` | **397 rutas publicadas compatibles con las llamadas de las apps** |
| Backend CI #700 | **Éxito**; prepara RLS, verifica idempotencia, catálogo DIVIPOLA, aislamiento tenant/logística, contratos con BD, integraciones PostgreSQL y smoke E2E con rol restringido. Servicio efímero `postgis/postgis:16-3.4`. |

Total ejecutado: **205 pruebas Node/Jest aprobadas**, más 678 chequeos de sintaxis y el verificador de 397 rutas.

## Intento local de PostgreSQL

Docker local no estuvo disponible durante la primera ejecución: el servicio `com.docker.service` estaba detenido y no se logró iniciar el motor Linux. Ese bloqueo se resolvió sin tocar bases externas usando el servicio PostGIS efímero de GitHub Actions descrito arriba.

## Criterio de cierre satisfecho

- La base efímera fue preparada y su segunda ejecución fue verificada.
- El catálogo DANE, el aislamiento de tenants y las métricas logísticas se verificaron en CI.
- Los contratos dependientes de PostgreSQL y las suites de integración quedaron verdes.
- El catálogo sintético y el smoke E2E de `/api/providers` con rol restringido terminaron correctamente.
- El criterio de Tarea 16 queda cerrado. Las validaciones de identidad Firebase, correo y experiencia visual siguen en sus respectivas tareas 8, 11 y 15; no se trasladan a la Tarea 16.

La Tarea 16 queda **aprobada y completa** por evidencia reproducible de CI en infraestructura PostgreSQL/PostGIS efímera. Esto no acredita despliegue productivo ni cierra las otras tareas de Fase 2.
