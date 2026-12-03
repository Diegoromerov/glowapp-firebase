# Tarea 13 — exportación y supresión del titular

**Plan:** Fase 2, Subfase 2.1  
**Entorno objetivo:** Firebase `glowapp-qa-audit`; Railway `qa-isolated`  
**Alcance de esta entrega:** implementación y pruebas locales; despliegue y recorrido destructivo QA sujetos a evidencia posterior.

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

## Límites y retenciones

- El manifiesto representa el inventario técnico de QA revisado; no es introspección dinámica de tablas arbitrarias. La respuesta lista las tablas del manifiesto que no están instaladas.
- QA no tiene `biometric_scan_sessions`, `biometric_scan_comparisons`, `user_photos`, `user_biometrics`, `analytics_events`, `marketing_consent_audit`, `ticket_workflow_audit` ni `newsletter_deliveries`. Datos externos de procesadores tampoco están disponibles para exportación desde esta API.
- No se borran reservas, transacciones, facturas, reembolsos ni expedientes de disputas: el aviso revisado contempla retención contable/fiscal de cinco años y disputas abiertas hasta su cierre. El tratamiento final de identificadores personales dentro de esas filas, auditorías y pruebas de aceptación sigue necesitando calendario/ratificación del responsable de privacidad; esta entrega no afirma anonimización de esos registros.
- Firestore no se incluye porque la revisión de código no encontró lecturas del perfil de cliente desde Firestore. El manifiesto tampoco cubre archivos externos en Firebase Storage.
- La tarea requiere todavía desplegar solo en `qa-isolated`, verificar health/build, crear una identidad Firebase sintética `@example.test`, probar exportación autenticada y ejecutar el borrado de esa identidad. No se usarán Gmail/Hotmail personales.

## Estado

**Implementación local lista; cierre de tarea pendiente.** El primer recorrido remoto confirmó exportación del sujeto y reveló que `provider_id` es `NOT NULL` en QA; el borrado devolvió 500 por intentar asignarle NULL. Se corrigió localmente para pseudonimizarlo, pero falta desplegar esa corrección y repetir la supresión sintética. Los límites de retención anteriores deben conservarse en el dictamen incluso después del recorrido QA.
