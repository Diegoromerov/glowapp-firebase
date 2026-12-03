# Tarea 17 — dictamen provisional de cierre de Fase 2

**Fecha:** 2 de diciembre de 2026 (America/Bogota)  
**Plan:** Fase 2, Subfase 2.1  
**Resultado:** **NO CERRAR FASE 2**; dictamen y ponderación emitidos, gate no aprobado.

## Método de ponderación

Se ponderan por igual las 16 tareas anteriores al dictamen. Una tarea completa vale 1 punto; una parcial vale 0,5; una pendiente/no iniciada vale 0. Las excepciones aprobadas no se cuentan como tareas completas: deben tener aprobación, riesgo y propietario registrados por separado.

| Estado de tareas 1–16 | Cantidad | Puntos |
|---|---:|---:|
| Completas | 12 | 12 |
| Parciales | 4 | 2 |
| Pendientes/no iniciadas | 0 | 0 |
| **Total** | **16** | **14 de 16** |

**Avance ponderado = (12 × 1 + 4 × 0,5 + 0 × 0) ÷ 16 = 87,5%.** La Tarea 17 es el gate de dictamen y no se incluye en el denominador para evitar contarse a sí misma.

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
| 16 | **Parcial** | 205 pruebas locales pasaron, junto a sintaxis/contrato; falta la suite PostgreSQL/PostGIS. |

## Gate y decisiones

El criterio de Tarea 17 exige cerrar las tareas 1–16 o aprobar excepciones con riesgo y propietario. Hay cuatro tareas parciales y **ninguna excepción formal aprobada**; por tanto, Fase 2 permanece abierta. La instrucción de dejar la Tarea 15 pendiente no equivale a aceptar su riesgo.

No se promovió código a producción. Los despliegues y verificaciones citados corresponden a QA. El 87,5% mide trabajo/evidencia documentados; no significa que el entorno esté listo para producción.

## Acciones necesarias para reabrir el gate

1. Cerrar el recorrido de alta y verificación de correo de Tarea 8, o registrar una excepción aprobada con riesgo/propietario.
2. Ejecutar el E2E de dos sesiones remotas para Tarea 11, o aprobar formalmente su excepción.
3. Resolver/aceptar con riesgo los hallazgos y adjuntar capturas de Tarea 15.
4. Arrancar el motor local Docker con PostGIS y completar la suite de Tarea 16; mantenerla pendiente si no se puede provisionar con seguridad.
5. Recalcular el porcentaje y emitir dictamen final solo después de cerrar o aceptar formalmente esas cuatro tareas.
