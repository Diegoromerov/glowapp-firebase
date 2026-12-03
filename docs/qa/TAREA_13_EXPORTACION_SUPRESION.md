# Tarea 13 — exportación y supresión del titular

**Plan:** Fase 2, Subfase 2.1  
**Entorno objetivo:** Firebase `glowapp-qa-audit`; Railway `qa-isolated`  
**Estado:** **COMPLETADA EN QA** — 3 de diciembre de 2026.
**Entorno:** Firebase `glowapp-qa-audit`; Railway `qa-isolated`, servicio `glowapp-api-qa`.

## Implementado

- `GET /api/consent/export` conserva su ruta y autenticación, pero genera un expediente general en secciones para cuenta/identidad, consentimiento, actividad, preferencias, biometría, reservas, negocio, comercio, disputas, mensajes, reseñas y referidos.
- La consulta se limita a tablas incluidas en un manifiesto estático basado en el inventario de QA. Cada tabla usa predicados del ID de usuario autenticado; para pedidos, reservas y disputas se incluyen detalles por relaciones explícitas predefinidas. Se aplica un máximo de 5.000 filas por tabla y el endpoint falla cerrado si se excede.
- Campos cuyos nombres indican contraseña, token, credencial, secreto, clave privada, API key o autorización se excluyen también dentro de JSON anidado.
- La descarga web se llama `glowapp-personal-data.json`.
- El cierre de cuenta ahora elimina la identidad Firebase vinculada mediante Admin SDK, elimina su mapeo local y cuentas sociales, borra datos biométricos antes de tocar la cuenta, y anonimiza campos de perfil, hashes/IP de alta, FCM y correo de la fila local. En QA `provider_id` es `NOT NULL`, por lo que se reemplaza por un identificador técnico de borrado en lugar de establecerlo a NULL. La eliminación Firebase trata `auth/user-not-found` como reintento idempotente.
- Si Admin SDK falla, la ruta no elimina el mapeo ni anonimiza la fila local y devuelve error. Esto evita informar un cierre completo cuando Firebase aún conserva la identidad.

## Verificación local

Comando: `JWT_SECRET=<secreto efímero local> npm test -- --runInBand src/tests/privacyExportService.test.js tests/deleteAccount.test.js src/tests/accountDeletionT111.test.js` desde `backend/`.

**Resultado:** 3 suites, 13 pruebas aprobadas; sintaxis Node verificada en servicio, controlador y ruta. Las pruebas cubren aislamiento por ID, relaciones hijas autorizadas, omisión de secretos, tablas opcionales ausentes, orden de borrado Firebase/local y fallo cerrado de Firebase. No acceden a datos reales ni requieren credenciales QA.

## Recorrido QA remoto

- Deployment Railway `4f16cf3e-233f-41b2-8288-9309398f122a`, commit `8789bf365f671d552367541e94c0b81cb2ed3beb`, estado `SUCCESS`, solo en `qa-isolated`.
- Health posterior: `status=OK`, PostgreSQL disponible (`dbMode=postgres`, sin fallback) y commit coincidente.
- Se generó una identidad Firebase desechable `@example.test` con Admin SDK; el token se intercambió con el flujo normal, usando `X-App-Audience: client`. No se usó buzón, correo ni cuenta real.
- `GET /api/consent/export`: HTTP 200, 13 secciones en el expediente, coincidieron el ID de sesión y el correo sintético del titular. La respuesta se inspeccionó dentro del proceso de prueba; no se guardó ni imprimió contenido personal ni tokens.
- `DELETE /api/auth/delete-account`: HTTP 200. Admin SDK confirmó usuario Firebase ausente; consulta de QA confirmó cuenta inactiva y anonimizada, campos de contacto/hash/IP limpiados y cero vínculos en `usuario_auth_identities`.
- Verificación final de solo lectura: cero filas conservan el correo sintético original en `usuarios` o `usuario_auth_identities`. El fixture incompleto del primer intento también se pseudonimizó y quedó sin vínculo; no se tocó ningún otro titular.
- El primer intento de borrado reveló que `usuarios.provider_id` es `NOT NULL` en QA. Se reemplazó por un identificador técnico `deleted_*`; la repetición tras el arreglo completó el ciclo.

## Límites y retenciones

- El manifiesto representa el inventario técnico de QA revisado; no es introspección dinámica de tablas arbitrarias. La respuesta lista las tablas del manifiesto que no están instaladas.
- QA no tiene `biometric_scan_sessions`, `biometric_scan_comparisons`, `user_photos`, `user_biometrics`, `analytics_events`, `marketing_consent_audit`, `ticket_workflow_audit` ni `newsletter_deliveries`. Datos externos de procesadores tampoco están disponibles para exportación desde esta API.
- No se borran reservas, transacciones, facturas, reembolsos ni expedientes de disputas: el aviso revisado contempla retención contable/fiscal de cinco años y disputas abiertas hasta su cierre. El tratamiento final de identificadores personales dentro de esas filas, auditorías y pruebas de aceptación sigue necesitando calendario/ratificación del responsable de privacidad; esta entrega no afirma anonimización de esos registros.
- Firestore no se incluye porque la revisión de código no encontró lecturas del perfil de cliente desde Firestore. El manifiesto tampoco cubre archivos externos en Firebase Storage.
- La tarea requiere todavía desplegar solo en `qa-isolated`, verificar health/build, crear una identidad Firebase sintética `@example.test`, probar exportación autenticada y ejecutar el borrado de esa identidad. No se usarán Gmail/Hotmail personales.

## Estado

**Tarea 13 cerrada en QA.** La exportación y supresión/anonimización fueron recorridas con una identidad sintética desechable; implementación y evidencia están en esta ficha y el plan de Fase 2. El cierre no certifica la eliminación de datos externos ni la supresión de registros sujetos a retención; las limitaciones anteriores permanecen como acciones del plan de privacidad.
