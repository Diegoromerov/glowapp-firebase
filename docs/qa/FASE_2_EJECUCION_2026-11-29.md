# Fase 2 — Acceso, cuenta, sesión y privacidad

**Fecha:** 29 de noviembre de 2026 (America/Bogota)  
**Repositorio cliente:** `Diegoromerov/glowapp-firebase`  
**Alcance:** `apps/glow_client` y `packages/glow_core`; contratos backend consultados en modo lectura en `Diegoromerov/belleza-app`.  
**Estado:** revisión estática en curso (revalidada 29 de noviembre de 2026, 04:55 America/Bogota). No se hicieron solicitudes autenticadas ni se usaron cuentas reales; ambas URLs candidatas a staging siguen respondiendo `env=production`. La parte dinámica queda pendiente de aislamiento comprobable y cuenta QA descartable.

## Revisión estática inicial

| Flujo/control | Evidencia | Estado |
|---|---|---|
| Registro/login local | La casilla de aceptación bloquea el registro; `AuthService.register` envía nombre, correo, contraseña, teléfono, rol e invitación. Tras 201 el cliente intenta login y navega a `/home`. Las rutas auth backend revisadas no exponen envío/confirmación de correo; la pantalla `verification_pending` corresponde a aprobación documental del prestador. | HALLAZGO F2-03 / P2 por confirmar: no hay verificación de correo de cliente en el flujo revisado. Definir si el producto la exige antes de implementar. |
| Evidencia de aceptación legal | `RegisterScreen` exige una aceptación conjunta de términos y política, pero el request no envía la aceptación ni versión/fecha. El controlador backend revisado inserta el usuario y no registra ese consentimiento. | HALLAZGO F2-01 / P2: no queda evidencia verificable de aceptación por cuenta. Requiere contrato/cambio coordinado con backend; no alterar otro repositorio en este alcance. |
| Sesión local | El JWT se guarda en `SecureStorageService`; el perfil cachea nombre/correo/rol en `SharedPreferences`. `logout()` marca sesión inactiva, intenta invalidar el token actual en backend, limpia preferencias y almacenamiento seguro y elimina el token FCM. El controlador backend emite JWT con `expiresIn: '7d'`. | PARCIAL estático; logout local está implementado. No se probó offline ni expiración real. No se encontró refresh token ni endpoint de refresh: el comportamiento esperado hoy parece requerir login cada siete días. Un JWT válido puede seguir utilizándose en otro dispositivo hasta que expire o el backend lo revoque. |
| Restauración biométrica/expiración | `restoreBiometricSession()` valida el JWT llamando `GET /api/auth/session`; la lista completa de `authRoutes.js` del backend inspeccionado no declara esa ruta y no se encontró otra definición `/api/auth/session`. | HALLAZGO F2-04 / P2: la restauración biométrica depende de un endpoint no encontrado en backend. Confirmar contra ambiente y coordinar endpoint de sesión de solo lectura antes de dar el flujo por aprobado. |
| Borrado de cuenta y correo | El endpoint anonimiza el correo original a un valor `deleted_…@glowapp.deleted`, limpia hash/phone/FCM y marca `is_active=false`; por tanto, el correo original queda disponible para un registro nuevo. Se corrigió el texto que afirmaba que no podría volver a usarse. | CORRECCIÓN cliente: texto ahora dice que la cuenta eliminada no se recupera y que para volver se crea una cuenta nueva. Falta validar en QA. |
| Sesiones en otros dispositivos | El cliente cierra su sesión actual tras `DELETE /api/auth/delete-account`. En el controlador backend consultado no aparece revocación de todas las sesiones; `authMiddleware` comprueba blacklist y obtiene rol/tenant vía `app_usuario_identidad`, que no filtra `is_active`. El JWT dura siete días. | HALLAZGO F2-02 / P1: tokens previos de otros dispositivos no se invalidan en el borrado revisado y podrían seguir autorizándose hasta expirar (hasta siete días). Corregido el texto cliente para prometer solo el cierre de este dispositivo. El cierre global requiere cambio backend y verificación con dos sesiones QA. |
| Logs de push | El handler foreground imprimía `message.notification.title` o, en su defecto, todo `message.data`. Payloads backend consultados incluyen IDs/estados de reservas y pagos. | CORRECCIÓN cliente: eliminado el log del contenido FCM. |
| Marketing | La activación presenta diálogo de opt-in separado; GET/PATCH persisten `marketing_enabled`, y los errores revierten el switch. Revocar no exige diálogo adicional. | PASA estático; falta prueba dinámica de persistencia, revocación y consumo efectivo por servicio de envíos. |
| Privacidad/biometría | Hay pantalla Habeas Data, consentimiento biométrico con términos/versiones, revocación y solicitud explícita de borrado; el servicio diferencia consentimiento revocado de borrado pendiente. | PARCIAL: falta comprobar respuestas, reintentos y estado real de borrado en staging aislado. |
| Recuperación/verificación | Existe recuperación de contraseña por OTP. La pantalla `verification_pending` describe aprobación documental del prestador, no verificación de email del cliente. | N/V para confirmación de correo hasta precisar el contrato de producto. |
| Enumeración de cuentas | El backend devuelve un mensaje de éxito diferente para correo inexistente frente a correo existente al solicitar OTP; cliente mostraba `res['message']`. Registro también insinuaba que cualquier fallo podía significar correo ocupado. | HALLAZGO F2-05 / P2: mensajes de auth facilitan inferir cuentas existentes. Corrección cliente: mensaje genérico uniforme en recuperación y registro. El endpoint backend aún revela diferencia en su body; debe normalizarse allí para cubrir llamadas directas. |
| Exposición del OTP en respuesta | La pantalla de recuperación aceptaba `otp` recibido en cualquier respuesta exitosa y, si la URL parecía localhost, lo copiaba al campo. | CORRECCIÓN cliente: retirada lectura/autocompletado de `otp`; el código siempre debe llegar por el canal de recuperación. Prueba local de regresión `forgot_password_otp_privacy_test.dart` aprobada. Esto no confirma que la API de producción omita el OTP: requiere revisar el backend y su contrato. |

## Corrección aplicada

En `apps/glow_client/lib/screens/account_deletion_screen.dart` se sustituyó “No podrás volver a iniciar sesión con este correo” por una explicación coherente con el backend: la cuenta borrada no se recupera y para volver se crea otra cuenta. También se cambió la promesa de cierre en todos los dispositivos por el alcance confirmado: se cierra la sesión de este dispositivo. En `apps/glow_client/lib/services/push_service.dart` se retiró la impresión de títulos/payloads push en consola. En registro y recuperación se usan errores/mensajes neutrales para no exponer disponibilidad de correo en la interfaz.

## Verificación local

Verificación previa de `flutter test --no-pub test/auth_gate_test.dart test/login_build_test.dart test/session_cache_test.dart test/mutaciones_con_auth_test.dart` en `apps/glow_client`: **16 tests aprobados**. El primer intento terminó por falta de espacio en el temporal C:; el reintento con `TEMP`/`TMP` redirigidos a D: pasó. Son pruebas unitarias/widget existentes; no prueban APIs, persistencia remota ni revocación multi-dispositivo.

El push `a054cde` quedó aprobado en la CI automática `46245650969` (Analyze & Tests; jobs de build y deploy omitidos por tratarse de push).

CI del commit `f54537c` aprobada: ejecución `46248637173`, job **Analyze & Tests** exitoso; builds y deploys omitidos por el filtro del workflow para este push.

Verificación de la nueva corrección OTP: `flutter test --no-pub --reporter expanded test/forgot_password_otp_privacy_test.dart` aprobada (1 test); `flutter analyze --no-pub lib/screens/auth/forgot_password_screen.dart test/forgot_password_otp_privacy_test.dart` sin issues. CI del commit `6686b2b`: ejecución `46249394859`, **Analyze & Tests** exitoso; build y deploy omitidos por el filtro del workflow. El análisis completo informó 477 issues preexistentes en el repo. Los lotes locales de tests existentes se quedaron sin salida al arrancar `auth_gate_test.dart`; se interrumpieron, por lo que no se declara aprobado ese lote en esta pasada. CI cubrió las pruebas configuradas del paquete.

## Gate de ejecución dinámica

Revalidación pública el 29 de noviembre de 2026: `GET /api/health` a `glowapp-api-staging.up.railway.app` devolvió HTTP 200 con `env=production`, `service=glowapp-api` y respuesta indicando DB PostgreSQL disponible. `glowapp-api-staging-staging.up.railway.app` devolvió HTTP 200 con `env=production`, `service=glowapp-api-staging` y commit `b47e6ce1b16d94848e2b78b4a785f2b7ef2822af`. El nombre de servicio no revoca el indicador explícito de entorno de producción. No ejecutar login/registro, cambio de preferencias, consentimiento, borrado ni pruebas con datos hasta que el dueño del entorno confirme URL, base aislada y credenciales QA descartables. Después, cubrir dos sesiones/dispositivos y una cuenta descartable.

## Siguiente trabajo

1. Acordar y persistir aceptación legal con versión/fecha en backend, o documentar el mecanismo existente si reside en otro sistema.
2. Confirmar revocación global de JWT al borrar cuenta; si no existe, el backend debe invalidar todos los tokens y cubrirlo con pruebas.
3. Normalizar mensajes de recuperación en backend para que la respuesta HTTP tampoco distinga cuentas existentes.
4. Con staging aislado, recorrer registro/login/recuperación, sesión/logout, preferencias marketing, consentimiento biométrico y borrado, verificando estado antes/después.
5. Definir contrato backend para `GET /api/auth/session` (identidad mínima, validación de JWT/usuario activo y respuesta ante token revocado) y cubrir restauración biométrica; no sustituirlo por una ruta de consentimiento.
6. Confirmar en el backend que respuestas de recuperación no incluyan OTP en ningún entorno; la eliminación del autocompletado cliente no reemplaza ese control de servidor.
