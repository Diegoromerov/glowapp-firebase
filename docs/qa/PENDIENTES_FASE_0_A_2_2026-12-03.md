# Estado de pendientes de QA — Fases 0 a 2

**Fecha de corte:** 3 de diciembre de 2026 (America/Bogota)  
**Repositorio:** `Diegoromerov/glowapp-firebase`  
**Código `main` revisado:** `9fa4f23e136697822376de557ca16cc0e18d8c2c`  
**Runtime QA observado:** Railway `glowapp-qa-audit/qa-isolated`; API informa `env=staging`, commit `532b9b5e52b5dd412f896db547916e69cf9c107e`, PostgreSQL disponible.  
**Propósito:** registrar qué falta para cerrar las Fases 0–2, por qué sigue abierto y qué evidencia concreta permitiría cerrarlo.

## Conclusión ejecutiva

- **Fase 0: completada.** La preparación y el bloqueo inicial de herramientas/acceso descritos en su informe se superaron durante Fase 1. No queda una actividad de aceptación de Fase 0 abierta. Al iniciar un ciclo nuevo se debe fijar el baseline de `main` vigente; eso es control de proceso y no reabre la fase.
- **Fase 1: cerrada para reproducibilidad, análisis, pruebas y empaquetado.** El informe registra bootstrap, pruebas y builds aprobados. Queda deuda de análisis estático y avisos de toolchain, pero no impiden el cierre que se declaró. La APK auditada se firmó con una clave QA efímera; como la app sigue en desarrollo y no está en Google Play, obtener una clave de publicación no es un pendiente de estas fases.
- **Fase 2: abierta.** Hay evidencia de reglas Firestore publicadas/paritarias en QA, integración Firebase en código, recuperación de contraseña, persistencia/logout, exportación/supresión con fixture y catálogo QA. Aún faltan recorridos E2E de alta/verificación y revocación multi-sesión, inspección visual/accessibilidad autenticada en tres tamaños, y el dictamen final consolidado.
- **Hallazgos correctivos de privacidad siguen abiertos aunque la revisión de privacidad (Tarea 12) esté formalmente completada.** La política pública del cliente y la política de API no coinciden; el esquema QA y la ejecución de retención tenían brechas documentadas. El cierre de la revisión no constituye aprobación legal de terceros/plazos ni autoriza migraciones o cron jobs.
- **La publicación web a producción y CI verde no cierran QA Fase 2.** Validan una ruta de integración/despliegue distinta; no sustituyen las pruebas funcionales remotas todavía pendientes.

## Criterio de evidencia

Se tomaron como fuentes los informes de ejecución versionados, las actualizaciones fechadas que reemplazan estados históricos, los resultados de CI registrados y las comprobaciones HTTP de solo lectura del 3 de diciembre. Si un reporte antiguo contradice uno posterior, prevalece el posterior fechado; el informe no convierte una prueba local en evidencia remota. No se consultaron filas de titulares ni se ejecutaron borrados, migraciones o cambios de configuración durante esta revisión.

## Resumen por fase

| Fase | Estado al corte | Qué queda | ¿Impide cerrar la fase? |
|---|---|---|---|
| 0 — preparación | Completada | Ninguna actividad original. Rebaselinar `main` solo al comenzar una auditoría nueva. | No |
| 1 — reproducibilidad y builds | Cerrada en el alcance documentado | Reducir la deuda histórica del analyzer y atender avisos de toolchain según prioridad; refrescar cifras antes de fijar un nuevo umbral. | No para el cierre declarado; sí conviene resolver antes de ampliar alcance de release. |
| 2 — QA funcional/seguridad/privacidad | Abierta | Tareas 8, 11, 15, 16 y 17 de la subfase 2.1; cobertura remota CRUD de Firestore acotada; remediaciones de privacidad y hallazgos backend vinculados. | Sí |

## Actividades pendientes y cómo resolverlas

| ID / prioridad | Pendiente y motivo | Evidencia disponible | Resolución y criterio de aceptación |
|---|---|---|---|
| **F1-D1 / P2 — deuda de analyzer** | El análisis de Fase 1 terminó tolerando warnings/infos (`--no-fatal-infos --no-fatal-warnings`) y registró 477 incidencias en una corrida antigua. Ese total no se ha vuelto a medir sobre el `main` actual, por lo que no debe citarse como conteo vigente ni llamarse “analyzer limpio”. | [`FASE_1_EJECUCION_2026-11-29.md`](FASE_1_EJECUCION_2026-11-29.md), secciones Resultados y Hallazgos. | Ejecutar analyze en `main` actual; guardar el conteo nuevo; priorizar errores/warnings de código propio en cambios pequeños; acordar umbral para deuda heredada y hacer que CI bloquee regresiones nuevas. Cierre: salida reproducible y baseline de incidencias aprobado. |
| **T2.1-T8 / P1 — ciclo real de registro/verificación Firebase** | El flujo Firebase cliente/API está implementado y desplegado en QA, pero el registro/verificación no cuenta con evidencia de una corrida completa con identidad descartable: el correo de verificación no llegó/ no se observó emisión durante los intentos anteriores. La recuperación de contraseña exitosa no demuestra el recorrido de alta y verificación. | [`FASE_2_EJECUCION_2026-11-29.md`](FASE_2_EJECUCION_2026-11-29.md), actualizaciones de Tarea 8; commit de QA y smoke de ID token inválido. | Usar Firebase Auth Emulator y capturar el enlace OOB en pruebas automatizadas, o un buzón QA controlado accesible. Verificar alta, emisión/enlace, denegación antes de verificación, intercambio positivo ID token↔API luego de verificar, perfil/sesión, errores, logout conjunto y limpieza del fixture. No usar buzones personales ni su contraseña. |
| **T2.1-T11 / P1 — revocación de dos sesiones reales** | La migración 210 está registrada en QA y una regresión local prueba dos JWT sintéticos; falta observar ambos tokens independientes contra rutas protegidas remotas después de inactivar una identidad. No se debe inferir revocación multi-sesión del health ni del test unitario. | Informe Fase 2, actualización de Tarea 11 (2 dic): prueba local 1/1 y checksum/migración en QA; explícitamente parcial. | En `qa-isolated`, crear fixture sintético, obtener dos sesiones/token diferentes, verificar que ambas acceden antes del evento, inactivar/eliminar solo el fixture, probar que ambas sesiones reciben 401 en rutas protegidas y comprobar cleanup. Conservar IDs de requests y health/migración, nunca tokens. |
| **T2.1-T15 / P1 — revisión visual y accesibilidad autenticada** | Se comprobaron HTTP/CSP/assets y hubo smoke autenticado en escritorio; no hay evidencia reproducible de revisión visual autenticada en móvil, tablet y escritorio ni de una consola sin errores bloqueantes para esos tamaños. En pruebas previas se registró demora de carga (~30 s) y 404 de Noto Sans Symbols 2. | Fase 2, actualización CSP/recursos del 2 dic y Tareas 10/15. La inspección HTTP no certifica render ni accesibilidad. | Abrir QA con sesión de fixture, capturar tamaños representativos de móvil/tablet/escritorio, comprobar foco/teclado/etiquetas/contraste/zoom, observar consola y red, repetir carga fría y caliente, corregir bloqueos y registrar capturas/defectos aceptados. Cerrar solo con evidencia de los tres tamaños. |
| **T2.1-T16 / P1 — regresión consolidada** | La CI backend con Postgres real pasó (run `47189032588`); también hay CI de apps en `main` (`47195945625`) y publicación web (`47196483940`). Sin embargo falta una matriz final que reúna cliente, API, Firebase Rules, pruebas remotas y excepciones; las pruebas E2E T8/T11/T15 siguen abiertas. La fila histórica que decía “sin Postgres local” no refleja la CI posterior. | [Backend CI](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47189032588), [Analyze & Tests](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47195945625), [build/deploy web](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/47196483940). | Actualizar el job/backend CI relevante en `main` si cambió desde esos runs; ejecutar suites requeridas; anexar una matriz con commit, entorno, resultado y límites para cliente/API/Firestore/QA. Cierre: todo pasa o cada excepción tiene riesgo, responsable y aprobación explícitos. |
| **T2.1-T17 / P1 — dictamen de Fase 2** | No puede emitirse cierre mientras tareas anteriores sigan abiertas/parciales y no exista una ponderación reproducible. | Tabla de 17 tareas en [`FASE_2_EJECUCION_2026-11-29.md`](FASE_2_EJECUCION_2026-11-29.md), estado posterior de T1–T16. | Después de T8/T11/T15/T16, consolidar aprobado/parcial/pendiente, alcance remoto vs local, excepciones y riesgos aceptados. Publicar el dictamen y recalcular porcentaje con pesos definidos; no sumar tareas parcialmente realizadas como completas. |

## Riesgos y correctivos que acompañan Fase 2

Estos elementos no cambian el estado formal de Tarea 12 (la revisión quedó aprobada), pero requieren resolución o aceptación explícita antes de afirmar que privacidad/retención está operativa.

| Riesgo / por qué está abierto | Resolución propuesta | Evidencia para cierre |
|---|---|---|
| **Avisos de privacidad inconsistentes.** Al corte, `https://glow-client-qa-qa-isolated.up.railway.app/privacy.html` y `https://glowapp-api-qa-qa-isolated.up.railway.app/privacy-policy.html` respondieron 200, pero el cliente publica contactos `@glowapp.co` y plazo de 30 días; API usa `@glowapp.com` y promete “eliminación total e irreversible”. Son compromisos distintos. | Designar una fuente legal aprobada; confirmar contactos, plazos, retenciones, procesadores y excepciones con responsable de privacidad; generar ambas páginas/configuraciones desde esa fuente y desplegar solo a QA para comprobar consistencia. | Aprobación fechada de privacidad/legal, comparación de textos versionados y respuestas de ambos endpoints que muestren compromisos consistentes. |
| **Deriva de esquema y purga/retención no operativa en la última introspección QA registrada.** La actualización del 2 dic reporta ausencias de migraciones 100/101/102/104/106 y 132/133/134; la purga biométrica encuentra tablas inexistentes/columna incompatible; `RETENTION_ENABLED` falso, no se halló cron activo y la rutina de 90 días para eventos ya anónimos no cambia datos. Esto es evidencia de metadatos de esa fecha, no una relectura de esquema hecha hoy. | Hacer inventario de dependencias de cada migración; revisar SQL/impacto, preparar respaldo y restauración comprobada, aplicar por lotes en QA, validar datos sintéticos y rollback. No ejecutar la 133 en bloque sin revisión porque puede modificar eventos existentes. Después definir scheduler observables, alertas y modo dry-run antes de habilitar retención. | Registro de migraciones/checksums actual, pruebas por migración, respaldo/restore, ejecución de job sobre fixtures con resultados esperados y aprobación de privacidad. |
| **Tarea 13 no cubre procesadores externos ni todos los registros retenidos.** El endpoint nuevo exportó 13 secciones y la baja Firebase/SQL se probó con identidad sintética; la ficha excluye datos en procesadores externos, Firebase Storage y ciertos registros comerciales que pueden retenerse. | Ratificar matriz de retención y excepciones por subsistema; definir exportación o mecanismo con cada procesador y tratamiento de identificadores en reservas, pagos, facturas, disputas y evidencias. Incluir Storage solo si existe contenido de usuario en el flujo. | Pruebas QA por subsistema y respuesta de procesador, o excepción con fundamento, plazo y responsable documentados. |
| **F2-10 — política de autenticación demo; revisión de backend.** La política para mock OAuth fue endurecida y desplegada en QA; las suites locales y probes anónimos pasaron. Aún queda verificar las cuentas demo antiguas/configuración efectiva de flags ocultas por Railway sin crear cuentas ni cambiar configuración. Es un hallazgo en la fuente backend referenciada por el informe; no atribuirlo a una falla observada en el cliente en producción. | En entorno aislado, inspeccionar flags de forma segura y comprobar inventario/estado de fixtures en solo lectura. Confirmar que credenciales demo no omiten password ni reactivan usuarios; limitar seeds a test/dev explícito y documentar limpieza. | Salida redactada de configuración efectiva e informe de solo lectura; pruebas de cuenta demo existente/inactiva/contraseña incorrecta en backend CI y probe QA sin emisión de JWT no autorizado. |
| **F2-12 — identidad inactiva por rutas alternativas.** Hay tests locales y algunos probes anónimos para OAuth/Google/Facebook/admin; falta presentar token válido de una identidad QA inactiva en cada ruta alternativa que pueda aceptar una sesión. | Añadir matriz de rutas con fixture QA y tokens sintéticos válidos; inactivar solo fixture y comprobar rechazo uniforme. Si una ruta no admite sesión, registrar el 4xx esperado. | Resultados por ruta HTTP, sin persistir tokens ni afectar usuarios reales, y pruebas automatizadas equivalentes. |

## Cobertura Firestore: alcance exacto

Las tareas 1–4 de la subfase 2.1 quedaron registradas como completadas: CLI, reglas versionadas, publicación dirigida a `glowapp-qa-audit` y hash remoto/local coincidente el 2 de diciembre. Tarea 5 se cerró con alcance limitado: matriz remota simulada de identidad para operaciones `get`; no es prueba de CRUD/list remota. El informe registra una corrida completa local de 19/19 y una repetición posterior de 17/17 en un conjunto distinto; ninguna sustituye toda matriz de permisos remota. Antes de ampliar uso directo de Firestore, documentar qué colecciones lee/escribe el cliente y completar emulador + validaciones remotas seguras para cada operación prevista.

## Hechos completados que no deben volver a contarse como pendientes

- Fase 0: bootstrap/compatibilidad inicial de Melos quedó superada en Fase 1.
- Fase 1: bootstrap, pruebas históricas (145 Cliente + 10 Core), builds web/APK y revisión del manifiesto se completaron; el analyzer fue aprobado con deuda tolerada.
- Fase 2 Tareas 1–7: acceso Firebase CLI, revisión/despliegue/paridad de reglas, diseño de contrato UID/usuario y verificación Firebase ID token quedaron documentados como completos dentro de sus criterios. El recorrido positivo de identidad se valida junto a T8, que sigue parcial.
- Fase 2 Tareas 9–10: recuperación de contraseña y sesión/restauración/logout/guard de rutas QA quedaron documentados como completados en su alcance. El 404 de fuente y demora de carga son defectos visuales para T15, no razón para reabrir esos casos funcionales.
- Fase 2 Tarea 12: revisión/matriz de privacidad aprobada; sus acciones correctivas no están cerradas por ese hecho.
- Fase 2 Tareas 13–14: exportación/supresión con identidad sintética y catálogo QA quedaron documentados como completados, respetando las exclusiones de la ficha de T13.
- T16: existe CI backend aprobada con Postgres real; queda pendiente la consolidación documental de toda la regresión, no volver a ejecutar por la afirmación antigua de que faltaba Postgres local.

## Recomendación de secuencia

1. Cerrar T8 con Emulator OOB o buzón descartable y el intercambio positivo Firebase↔API.
2. Cerrar T11 con dos sesiones de una identidad sintética en `qa-isolated`.
3. Completar T15 y adjuntar evidencia visual/accessibility de móvil, tablet y escritorio.
4. Confirmar CI actual y generar matriz T16 con las evidencias anteriores.
5. Emitir T17, reflejando por separado los correctivos de privacidad y cualquier riesgo aceptado.
6. Resolver en paralelo las discrepancias legales/técnicas de retención con sus responsables; no habilitar purgas/migraciones masivas antes de revisión, respaldo y pruebas.

## Fuentes versionadas

- [Plan general de QA por fases](plan-auditoria-cliente-por-fases-2026-11-28.md)
- [Ejecución Fase 0](FASE_0_EJECUCION_2026-11-29.md)
- [Ejecución Fase 1](FASE_1_EJECUCION_2026-11-29.md)
- [Ejecución Fase 2 y subfase 2.1](FASE_2_EJECUCION_2026-11-29.md)
- [Matriz de privacidad por subsistema](PRIVACIDAD_SUBSISTEMAS_TAREA12.md)
- [Tarea 13: exportación y supresión](TAREA_13_EXPORTACION_SUPRESION.md)
- [Tarea 14: catálogo QA](TAREA_14_CATALOGO_QA.md)

