# Tarea 17 — dictamen provisional de cierre de Fase 2

**Fecha de actualización:** 3 de diciembre de 2026 (America/Bogota)
**Plan:** Fase 2, Subfase 2.1  
**Resultado:** **NO CERRAR FASE 2**; dictamen y ponderación emitidos, gate no aprobado.

## Método de ponderación

Se ponderan por igual las 16 tareas anteriores al dictamen. Una tarea completa vale 1 punto; una parcial vale 0,5; una pendiente/no iniciada vale 0. Las excepciones aprobadas no se cuentan como tareas completas: deben tener aprobación, riesgo y propietario registrados por separado.

| Estado de tareas 1–16 | Cantidad | Puntos |
|---|---:|---:|
| Completas | 13 | 13 |
| Parciales | 3 | 1,5 |
| Pendientes/no iniciadas | 0 | 0 |
| **Total** | **16** | **14,5 de 16** |

**Avance ponderado = (13 × 1 + 3 × 0,5 + 0 × 0) ÷ 16 = 90,625% (90,6%).** La Tarea 17 es el gate de dictamen y no se incluye en el denominador para evitar contarse a sí misma. La actualización se basa en Backend CI #700 y #710 exitosos, con PostgreSQL/PostGIS y sus verificaciones dependientes de base de datos. En el commit `467ee5e` se repitieron las pruebas dirigidas locales de Auth: Flutter 10/10 y backend 14/14.

## Matriz de cierre

| Tarea | Estado | Nota para el dictamen |
|---:|---|---|
| 1 | Completa | Firebase CLI accede al proyecto QA explícitamente. |
| 2 | Completa | Reglas revisadas y regresión local registrada. |
| 3 | Completa | Se publicaron únicamente Firestore Rules en QA. |
| 4 | Completa | Reglas activas comparadas con versión local. |
| 5 | Completa con alcance limitado | Casos de identidad ejecutados en simulación; no acredita matriz remota CRUD. |
| 6 | Completa | Contrato Firebase Auth–PostgreSQL documentado. |
| 7 | Completa en el criterio registrado | Suite/guard/health y rechazo remoto de token inválido; el inicio remoto positivo quedó para una identidad vinculada explícitamente. |
| 8 | **Parcial** | Integración y sesión/desconexión verificadas parcialmente; alta con correo verificado de extremo a extremo aún no demostrada. |
| 9 | Completa | Recuperación QA completada por el usuario y acceso posterior observado. |
| 10 | Completa | Restauración, logout, expiración simulada y guard de perfil verificados. |
| 11 | **Parcial** | Regresión local con dos JWT y migración QA; falta comprobar dos sesiones reales después de inactivar la identidad. |
| 12 | Completa con limitaciones explícitas | Matriz técnica aprobada; vacíos de retención, esquema y terceros permanecen como acciones correctivas. |
| 13 | Completa en QA | Exportación y supresión con identidad sintética; los límites/retenciones documentados siguen vigentes. |
| 14 | Completa en QA | Recorrido de catálogo con fixtures sintéticos; fixtures retirados. |
| 15 | **Parcial** | Revisión visual autenticada registrada; errores 500, fuente 404, accesibilidad y capturas exportadas pendientes. |
| 16 | Completa | Backend CI #700 en commit `90d2a1e`: PostGIS 16-3.4, preparación/idempotencia RLS, catálogo DIVIPOLA, aislamiento tenant/logística, contratos, integraciones PostgreSQL, catálogo sintético y smoke E2E con rol restringido; todo el job exitoso. |

## Evidencia remota adicional — 3 de diciembre de 2026

- QA API `/api/health`: HTTP 200, `env=staging`, PostgreSQL disponible, sin datos fabricados ni fallback en memoria. Las migraciones de identidad Firebase 212 y 213 aparecen registradas y con checksum coincidente con los archivos desplegados.
- Cliente QA: HTTP 200.
- Producción API: la solicitud de health check agotó el timeout de 15 segundos; no se hizo ningún cambio en producción.
- Firebase CLI 15.34.1 no tiene una sesión válida (`Authentication Error: Your credentials are no longer valid`). Por eso siguen sin ejecutarse el CRUD Firestore autenticado remoto ni el flujo Firebase Auth positivo remoto.

Esta evidencia no sustituye los recorridos remotos requeridos en las tareas 8 y 11, ni la revisión visual/capturas de la tarea 15. El estado y el 90,6% se mantienen sin cambios.

## Gate y decisiones

El criterio de Tarea 17 exige cerrar las tareas 1–16 o aprobar excepciones con riesgo y propietario. Hay tres tareas parciales (8, 11 y 15) y **ninguna excepción formal aprobada**; por tanto, Fase 2 permanece abierta. La instrucción de dejar la Tarea 15 pendiente no equivale a aceptar su riesgo.

No se promovió código a producción. El 90,6% mide trabajo/evidencia documentados; no significa que el entorno esté listo para producción.

## Acciones necesarias para reabrir el gate

1. Cerrar el recorrido de alta y verificación de correo de Tarea 8, o registrar una excepción aprobada con riesgo/propietario.
2. Ejecutar el E2E de dos sesiones remotas para Tarea 11, o aprobar formalmente su excepción.
3. Resolver/aceptar con riesgo los hallazgos y adjuntar capturas de Tarea 15.
4. Mantener el gate reproducible de Tarea 16 en CI al integrar cambios posteriores.
5. Recalcular el porcentaje y emitir dictamen final solo después de cerrar o aceptar formalmente las tareas 8, 11 y 15.
