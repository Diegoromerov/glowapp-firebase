# Fase 2 — Acceso, cuenta, sesión y privacidad

**Fecha:** 29 de noviembre de 2026 (America/Bogota)  
**Repositorio cliente:** `Diegoromerov/glowapp-firebase`  
**Alcance:** `apps/glow_client` y `packages/glow_core`; contratos backend consultados en modo lectura en `Diegoromerov/belleza-app`.  
**Estado:** auditoría de fase 2 en curso; revisión estática y ciclos dinámicos limitados de registro, sesión y privacidad en Railway `qa-isolated`, siempre con cuentas descartables. No se usaron cuentas reales. Ver las actualizaciones con fechas 29 y 30 de noviembre al final de este informe; los hallazgos y componentes ajenos al alcance probado siguen pendientes.

## Revisión estática inicial

| Flujo/control | Evidencia | Estado |
|---|---|---|
| Registro/login local | La casilla de aceptación bloquea el registro; `AuthService.register` envía nombre, correo, contraseña, teléfono, rol e invitación. Tras 201 el cliente intenta login y navega a `/home`. Las rutas auth backend revisadas no exponen envío/confirmación de correo; la pantalla `verification_pending` corresponde a aprobación documental del prestador. | HALLAZGO F2-03 / P2 por confirmar: no hay verificación de correo de cliente en el flujo revisado. Definir si el producto la exige antes de implementar. |
| Evidencia de aceptación legal | `RegisterScreen` exige una aceptación conjunta de términos y política, pero el request no envía la aceptación ni versión/fecha. El controlador backend revisado inserta el usuario y no registra ese consentimiento. | HALLAZGO F2-01 / P2: no queda evidencia verificable de aceptación por cuenta. Requiere contrato/cambio coordinado con backend; no alterar otro repositorio en este alcance. |
| Sesión local | El JWT se guarda en `SecureStorageService`; el perfil cachea nombre/correo/rol en `SharedPreferences`. `logout()` marca sesión inactiva, intenta invalidar el token actual en backend, limpia preferencias y almacenamiento seguro y elimina el token FCM. El controlador backend emite JWT con `expiresIn: '7d'`. | PARCIAL estático; logout local está implementado. No se probó offline ni expiración real. No se encontró refresh token ni endpoint de refresh: el comportamiento esperado hoy parece requerir login cada siete días. Un JWT válido puede seguir utilizándose en otro dispositivo hasta que expire o el backend lo revoque. |
| Orden/robustez de logout | El desregistro FCM remoto ocurría después de invalidar el JWT; además, el fallo de limpiar preferencias impedía intentar limpiar el almacenamiento seguro. | CORRECCIÓN cliente: FCM se desregistra mientras el JWT aún está vigente; luego se intenta limpiar JWT antes que preferencias, con errores de cada almacenamiento aislados. Si la limpieza local falla, el método lo informa después de intentar ambos. Regresión `logout_cleanup_order_test.dart` aprobada. Falta comprobar comportamiento con fallos reales de plataforma. |
| Restauración biométrica/expiración | `restoreBiometricSession()` valida el JWT llamando `GET /api/auth/session`; la lista completa de `authRoutes.js` del backend inspeccionado no declara esa ruta y no se encontró otra definición `/api/auth/session`. | HALLAZGO F2-04 / P2: la restauración biométrica depende de un endpoint no encontrado en backend. Confirmar contra ambiente y coordinar endpoint de sesión de solo lectura antes de dar el flujo por aprobado. |
| Borrado de cuenta y correo | El endpoint anonimiza el correo original a un valor `deleted_…@glowapp.deleted`, limpia hash/phone/FCM y marca `is_active=false`; por tanto, el correo original queda disponible para un registro nuevo. Se corrigió el texto que afirmaba que no podría volver a usarse. | CORRECCIÓN cliente: texto ahora dice que la cuenta eliminada no se recupera y que para volver se crea una cuenta nueva. Falta validar en QA. |
| Sesiones en otros dispositivos | El cliente cierra su sesión actual tras `DELETE /api/auth/delete-account`. En el controlador backend consultado no aparece revocación de todas las sesiones; `authMiddleware` comprueba blacklist y obtiene rol/tenant vía `app_usuario_identidad`, que no filtra `is_active`. El JWT dura siete días. | HALLAZGO F2-02 / P1: tokens previos de otros dispositivos no se invalidan en el borrado revisado y podrían seguir autorizándose hasta expirar (hasta siete días). Corregido el texto cliente para prometer solo el cierre de este dispositivo. El cierre global requiere cambio backend y verificación con dos sesiones QA. |
| Logs de push | El handler foreground imprimía `message.notification.title` o, en su defecto, todo `message.data`. Payloads backend consultados incluyen IDs/estados de reservas y pagos. | CORRECCIÓN cliente: eliminado el log del contenido FCM. |
| Logs de credenciales/datos push/API | Se imprimían segmentos del JWT/FCM, deep link y título del push; `ApiService.get()` también registraba URI completa y primeros 200 caracteres de respuestas, y `delete()` URI completa. | CORRECCIÓN cliente: logs mantienen estados/código HTTP y omiten credenciales, rutas con IDs, contenido de push y cuerpos de respuesta. Regresión `fcm_token_log_privacy_test.dart`: 2 tests aprobados cubriendo JWT, FCM, deep link, título, URI y body preview. |
| Marketing | La activación presenta diálogo de opt-in separado; GET/PATCH persisten `marketing_enabled`, y los errores revierten el switch. Revocar no exige diálogo adicional. | CORRECCIÓN cliente: se serializan PATCH; durante guardado aparece progreso y error revierte al valor anterior. Si GET falla o responde con estado que no sea booleano, la UI muestra estado desconocido y no expone un switch accionable; el estado de biometría local se carga aparte. Regresión `marketing_preference_race_test.dart` aprobada (2 tests). Falta verificar persistencia y consumo efectivo por envíos en staging aislado. |
| Privacidad/biometría | Hay pantalla Habeas Data, consentimiento biométrico con términos/versiones, revocación y solicitud explícita de borrado; el servicio diferencia consentimiento revocado de borrado pendiente. | PARCIAL: falta comprobar respuestas, reintentos y estado real de borrado en staging aislado. |
| Recuperación/verificación | Existe recuperación de contraseña por OTP. La pantalla `verification_pending` describe aprobación documental del prestador, no verificación de email del cliente. | N/V para confirmación de correo hasta precisar el contrato de producto. |
| Enumeración de cuentas | El backend devuelve un mensaje de éxito diferente para correo inexistente frente a correo existente al solicitar OTP; cliente mostraba `res['message']`. Registro también insinuaba que cualquier fallo podía significar correo ocupado. | HALLAZGO F2-05 / P2: mensajes de auth facilitan inferir cuentas existentes. Corrección cliente: mensaje genérico uniforme en recuperación y registro. El endpoint backend aún revela diferencia en su body; debe normalizarse allí para cubrir llamadas directas. |
| Exposición del OTP en respuesta | La pantalla de recuperación aceptaba `otp` recibido en cualquier respuesta exitosa y, si la URL parecía localhost, lo copiaba al campo. | CORRECCIÓN cliente: retirada lectura/autocompletado de `otp`; el código siempre debe llegar por el canal de recuperación. Prueba local de regresión `forgot_password_otp_privacy_test.dart` aprobada. Esto no confirma que la API de producción omita el OTP: requiere revisar el backend y su contrato. |
| Resistencia de OTP | La UI solo acepta seis dígitos y limpia el código anterior al reenviar o cambiar de correo. El cliente no determina expiración ni número de intentos. | PARCIAL: longitud validada en cliente; TTL, uso único, invalidación al reenviar y límite/retardo de intentos deben confirmarse en backend. No se debe tratar la validación de UI como control de seguridad. |
| Espera de recuperación de contraseña | `forgotPassword()` y `resetPassword()` no tenían límite de espera; las pantallas dependen de su finalización para quitar el estado de carga. | CORRECCIÓN cliente: ambos requests ahora expiran a 25 s. Regresión `password_recovery_timeout_test.dart` aprobada y análisis dirigido sin issues. |

## Corrección aplicada

En `apps/glow_client/lib/screens/account_deletion_screen.dart` se sustituyó “No podrás volver a iniciar sesión con este correo” por una explicación coherente con el backend: la cuenta borrada no se recupera y para volver se crea otra cuenta. También se cambió la promesa de cierre en todos los dispositivos por el alcance confirmado: se cierra la sesión de este dispositivo. En `apps/glow_client/lib/services/push_service.dart` se retiró la impresión de títulos/payloads push en consola. En registro y recuperación se usan errores/mensajes neutrales para no exponer disponibilidad de correo en la interfaz.

## Verificación local

Verificación previa de `flutter test --no-pub test/auth_gate_test.dart test/login_build_test.dart test/session_cache_test.dart test/mutaciones_con_auth_test.dart` en `apps/glow_client`: **16 tests aprobados**. El primer intento terminó por falta de espacio en el temporal C:; el reintento con `TEMP`/`TMP` redirigidos a D: pasó. Son pruebas unitarias/widget existentes; no prueban APIs, persistencia remota ni revocación multi-dispositivo.

El push `a054cde` quedó aprobado en la CI automática `46245650969` (Analyze & Tests; jobs de build y deploy omitidos por tratarse de push).

CI del commit `f54537c` aprobada: ejecución `46248637173`, job **Analyze & Tests** exitoso; builds y deploys omitidos por el filtro del workflow para este push.

Verificación de la corrección OTP: `flutter test --no-pub --reporter expanded test/forgot_password_otp_privacy_test.dart` aprobada (1 test); análisis de los dos archivos sin issues. Corrección de logs JWT/FCM y metadatos push/API: `flutter test --no-pub --reporter expanded test/fcm_token_log_privacy_test.dart` aprobada (2 tests); análisis dirigido sin errores/warnings y con un info preexistente (`dart:typed_data` no usado en `api_service.dart`). CI del commit `6686b2b`: ejecución `46249394859`, **Analyze & Tests** exitoso. CI de las correcciones de tokens, links y metadatos push del commit `6051332`: ejecución `46250391271`, **Analyze & Tests** exitoso; builds y deploy omitidos por filtro del workflow. Corrección de timeout de recuperación: `password_recovery_timeout_test.dart` aprobada (1 test), análisis dirigido sin issues; CI del commit `41d082e` aprobada en ejecución `46250826386` (**Analyze & Tests** exitoso, builds y deploy omitidos). Robustez de logout: `logout_cleanup_order_test.dart` y `password_recovery_timeout_test.dart` aprobadas (2 tests); análisis de `auth_service.dart` y ambas pruebas sin issues. CI del commit `4657a25` aprobada en ejecución `46251291488` (**Analyze & Tests** exitoso; builds y deploy omitidos). Retirada de URI y body preview de GET/DELETE: `fcm_token_log_privacy_test.dart` aprobada (2 tests); análisis dirigido sin errores/warnings y con el info preexistente descrito arriba. CI del commit `713d436` aprobada en ejecución `46251746122` (**Analyze & Tests** exitoso; build y deploy omitidos). Serialización y fail-closed del opt-in marketing: `marketing_preference_race_test.dart` aprobada (2 tests); análisis de los dos archivos sin errores/warnings, con cuatro infos preexistentes en otras líneas de `settings_screen.dart` por uso de `BuildContext` tras await. CI del commit `88dabf8` aprobada en ejecución `46252237240` (**Analyze & Tests** exitoso; builds y deploy omitidos). CI del commit `3ccc806` aprobada en ejecución `46252705382` (**Analyze & Tests** exitoso; builds y deploy omitidos). El análisis completo informó 477 issues en el repo. Los lotes locales de tests existentes se quedaron sin salida al arrancar `auth_gate_test.dart`; se interrumpieron, por lo que no se declara aprobado ese lote en esa pasada. CI cubrió las pruebas configuradas de los commits indicados.

## Gate de ejecución dinámica

Revalidación pública el 29 de noviembre de 2026: `GET /api/health` a `glowapp-api-staging.up.railway.app` devolvió HTTP 200 con `env=production`, `service=glowapp-api` y respuesta indicando DB PostgreSQL disponible. `glowapp-api-staging-staging.up.railway.app` devolvió HTTP 200 con `env=production`, `service=glowapp-api-staging` y commit `b47e6ce1b16d94848e2b78b4a785f2b7ef2822af`. El nombre de servicio no revoca el indicador explícito de entorno de producción. No ejecutar login/registro, cambio de preferencias, consentimiento, borrado ni pruebas con datos hasta que el dueño del entorno confirme URL, base aislada y credenciales QA descartables. Después, cubrir dos sesiones/dispositivos y una cuenta descartable.

## Siguiente trabajo

1. Acordar y persistir aceptación legal con versión/fecha en backend, o documentar el mecanismo existente si reside en otro sistema.
2. Confirmar revocación global de JWT al borrar cuenta; si no existe, el backend debe invalidar todos los tokens y cubrirlo con pruebas.
3. Normalizar mensajes de recuperación en backend para que la respuesta HTTP tampoco distinga cuentas existentes.
4. Con staging aislado, recorrer registro/login/recuperación, sesión/logout, preferencias marketing, consentimiento biométrico y borrado, verificando estado antes/después.
5. Definir contrato backend para `GET /api/auth/session` (identidad mínima, validación de JWT/usuario activo y respuesta ante token revocado) y cubrir restauración biométrica; no sustituirlo por una ruta de consentimiento.
6. Confirmar en el backend que respuestas de recuperación no incluyan OTP en ningún entorno; la eliminación del autocompletado cliente no reemplaza ese control de servidor.
7. Verificar en backend TTL, uso único y límite de intentos de OTP; en el cliente, los seis dígitos son solo validación de formato.

| Ruta directa al perfil y PII cacheada | `/#/profile` podía cargar nombre/correo de `SharedPreferences` sin validar token; si preferencias sobrevivían a logout, el perfil podía mostrar identidad sin sesión. | CORRECCIÓN cliente: antes de leer o renderizar datos, comprueba presencia y `exp` del JWT; token ausente, malformado, vencido o lectura con error muestra pantalla de acceso y elimina claves locales de identidad. Esto es un control local de expiración, no valida firma ni revocación backend. `profile_session_guard_test.dart` aprobado. |

Verificación del perfil: `flutter test --no-pub --reporter expanded test/profile_session_guard_test.dart` aprobada (1 test); `flutter analyze --no-pub lib/screens/user_profile.dart test/profile_session_guard_test.dart` sin issues. Se retiró un import obsoleto y se corrigió un aviso de formato preexistentes en el archivo. No se ejecutaron pruebas dinámicas: staging verificado aún reporta `env=production`.

## Seguimiento de la fase — 29 de noviembre de 2026

- CI de `6c33f87` completada con éxito: GitHub Actions run `46253426664`, job **Analyze & Tests** exitoso (incluye `Analyze & Test glow_client`); los builds Android/web y deploys quedaron **skipped** por la configuración del workflow. [Ver ejecución](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46253426664).
- Estados de Railway asociados al commit terminaron en `success` para API, admin y SaaS trial lifecycle; no equivalen a build ni deploy del cliente Flutter y no sustituyen la CI anterior.
- Confirmación backend adicional: lectura de `Diegoromerov/belleza-app` en `main`, `backend/src/routes/authRoutes.js`; exporta rutas de registro/login/logout, recuperación, OAuth, roles, onboarding, consentimiento biométrico, FCM, referrals, borrado y cambio de contraseña, pero no declara `GET /session`. El problema F2-04 queda confirmado en el contrato de rutas del backend. No se modifica ese repositorio bajo este alcance.
- Continúan pendientes acuerdo/cambio backend para revocación global en borrado, evidencia de consentimiento legal, enumeración y seguridad de OTP, y endpoint de restauración biométrica. La ejecución dinámica permanece cerrada hasta que una URL aislada deje de anunciar `env=production` y se confirme base/cuenta QA descartable.

| Error durante logout o limpieza posterior al borrado | `AuthService.logout()` marca la sesión inactiva e intenta limpiar almacenes; si la limpieza falla lanza una excepción. El perfil no capturaba esa excepción y permanecía visible. En borrado de cuenta, una respuesta backend exitosa seguida de fallo local se mostraba como fallo de eliminación. | CORRECCIÓN cliente: el perfil requiere también sesión activa en memoria, captura el error y retira la ruta a login con aviso; después de confirmación de borrado, el cliente siempre navega a login y distingue el fallo de limpieza del éxito del borrado. La prueba `session_cleanup_ui_test.dart` cubre las guardas de flujo. | PENDIENTE: el fallo del almacén seguro podría dejar token persistido; no se puede comprobar revocación en backend porque falta endpoint de sesión. No ejecutar pruebas de fallo de plataforma sin entorno QA.

Verificación adicional de logout/perfil/borrado: `flutter test --no-pub --reporter expanded test/session_cleanup_ui_test.dart test/profile_session_guard_test.dart` aprobada (3 tests); `flutter analyze --no-pub lib/screens/user_profile.dart lib/screens/account_deletion_screen.dart test/session_cleanup_ui_test.dart test/profile_session_guard_test.dart` sin issues. La CI de `e3f22b0` quedó aprobada en la ejecución registrada a continuación.

CI del commit `e3f22b0` completada con éxito: ejecución `46254002299`, **Analyze & Tests** aprobada, incluyendo análisis y tests de `glow_client`; build web, APK Android y deploys quedaron omitidos por el workflow. [Ver ejecución](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46254002299).

| PII e identificadores en almacenamiento local | `AuthService` persistía `userId`, nombre, correo y rol en `SharedPreferences`; perfil, tienda, tickets y biometría los leían allí. En web, esta preferencia puede ser accesible como `localStorage`. El contexto también guardaba `activeBusinessProfileId` sin lectores encontrados. | CORRECCIÓN cliente: las cinco claves pasan a `SecureStorageService`; `main()` migra claves heredadas y elimina las copias en preferencias. Se migraron los escritores de login/password, OAuth/Google/Facebook, cambios de rol y contexto, además de lectores en perfil/tienda/ticket/biometría. Regresión funcional con canal seguro simulado en `private_identity_storage_test.dart`; `token_storage_test.dart` actualizada. | Si el almacén seguro falla durante la migración, la copia en texto plano se elimina y algún dato de presentación puede quedar vacío hasta un nuevo login. No equivale a validación de sesión en servidor ni protege datos mientras la app está ejecutándose.

Verificación de migración de identidad: `private_identity_storage_test.dart` aprobada (2 tests, incluyendo migración de cinco claves y eliminación en preferencias); `session_cleanup_ui_test.dart` y `profile_session_guard_test.dart` aprobadas (3 tests); `packages/glow_core/test/token_storage_test.dart` aprobada (3 tests). El análisis de los archivos tocados no reportó errores; `main.dart` conserva dos warnings preexistentes (import no usado y `_StubScreen` sin referencias), además de infos de estilo/deprecación preexistentes en pantallas.

CI del commit `176784e` completada con éxito: ejecución `46255293725`, **Analyze & Tests** aprobada para core, prestador y cliente; builds y deploys web/Android omitidos por el workflow. [Ver ejecución](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46255293725).

## Revalidación estática del OTP en el backend

Lectura del `main` de `Diegoromerov/belleza-app` (`backend/src/controllers/authController.js`, `backend/src/routes/authRoutes.js`, `backend/src/middleware/rateLimiter.js`; consulta 29-nov-2026):

- `forgotPassword` responde el mismo texto genérico si no existe la cuenta, pero para una cuenta existente responde “Código de recuperación enviado a tu correo electrónico.”. La diferencia del body permite enumeración por llamada directa, aunque el cliente ahora presenta un mensaje uniforme.
- El controlador devuelve el campo `otp` cuando `NODE_ENV !== 'production'`; en `production` el campo es `undefined` y Express lo omite al serializar JSON. Así, entornos dev/test pueden exponer el código directamente en la respuesta.
- Se genera con `crypto.randomInt` y se guarda en Redis con TTL de 600 segundos. El guardado en Redis captura y silencia el error, por lo que la API puede responder éxito aun si el OTP no quedó almacenado.
- `resetPassword` lee y compara el OTP, actualiza la contraseña y después elimina el código. Por inferencia de esa secuencia, dos solicitudes concurrentes pueden validar antes de la eliminación y reutilizarlo; el consumo no es atómico. No se comprobó comportamiento con concurrencia en runtime.
- `rateLimiter.js` define `otpLimiter` (5 solicitudes por IP cada 10 minutos), pero las rutas de solicitud y restablecimiento enlazan `authLimiter` (10 solicitudes por IP cada 15 minutos). Por tanto, el límite dedicado declarado no protege esas rutas actualmente.

El cliente no lee ni autocompleta el campo `otp` y muestra mensaje uniforme; eso reduce exposición accidental en la UI, pero no corrige respuestas directas, enumeración ni consumo concurrente. Acción backend pendiente: eliminar el OTP de toda respuesta no productiva, igualar mensajes/códigos de estado, aplicar el limitador dedicado, consumir el código de forma atómica y verificar la persistencia Redis antes de anunciar éxito.

## Revalidación estática de borrado y revocación en backend

La lectura de `main` de `Diegoromerov/belleza-app` confirma que F2-02 continúa abierto:

- `deleteAccount` elimina datos biométricos y anonimiza la fila de `usuarios` con `is_active = false`, pero no agrega los JWT existentes a la blacklist ni genera una revocación global.
- `authMiddleware` comprueba la blacklist y luego resuelve identidad con `app_usuario_identidad(id)`. La función definida en `backend/migrations/068_force_rls_strict_isolation.sql` consulta `rol, tenant_id` por `id` sin filtrar `is_active`; por ello, un token anterior no queda rechazado solo porque la cuenta fue desactivada.
- `logout` escribe en Redis la blacklist del token presentado (sesión actual); si falla la escritura Redis, captura el error y aun así responde éxito. Inferencia: la revocación de esa sesión puede faltar si Redis no guardó la clave. El cliente elimina su copia local, pero eso no cierra otras sesiones ya emitidas.

Mantener F2-02 / P1: backend debe invalidar todas las sesiones al borrar cuenta y `authMiddleware` debe comprobar que el usuario siga activo. Verificar con dos tokens distintos en staging aislado; no se hicieron llamadas autenticadas.

Refuerzo de identidad: el login elimina también `activeBusinessProfileId` cifrado de una cuenta anterior antes de completar el nuevo perfil. Repetición posterior al refuerzo: `packages/glow_core/test/token_storage_test.dart` (3 tests), `apps/glow_client/test/private_identity_storage_test.dart` (2 tests) y análisis de `auth_service.dart`/`biometric_service.dart` sin issues, aprobados.

## Confirmación de logout desde cliente

Hallazgo adicional confirmado en `AuthService.logout()`: antes enviaba `POST /api/auth/logout` pero ignoraba el estado HTTP y solo informaba fallos de limpieza local; la UI podía salir sin distinguir un 401/500/timeout de una respuesta 2xx.

Corrección en curso para `main`: el servicio devuelve por separado `logoutRequestSucceeded` y `localCleanupSucceeded`, siempre intenta borrar sesión local aunque el servidor no responda y las pantallas perfil, borrado de cuenta y aprobación documental navegan a login mostrando un aviso si algún resultado no se confirmó. Regresión `logout_cleanup_order_test.dart` y `session_cleanup_ui_test.dart` aprobadas; análisis dirigido de servicio y pantallas sin issues.

Límite backend: un 2xx no prueba por sí solo que el JWT se haya revocado, porque el controlador `logout` actual captura fallos al escribir en Redis y responde éxito igualmente. Se mantienen pendientes la revocación backend fiable y global al borrar cuenta, y la validación de usuario activo.

## Sesiones después de cambiar o restablecer contraseña

Lectura adicional de `authController.js` en el mismo `main`: los JWT se emiten con duración de siete días. `changePassword` actualiza `password_hash` y comenta que el token actual sigue válido hasta expirar; `resetPassword` cambia el hash, borra el OTP y tampoco revoca sesiones emitidas. Hallazgo backend pendiente: definir y aplicar revocación de tokens después de reset/cambio de contraseña, sobre todo para invalidar sesiones anteriores a un cambio por compromiso. El cliente no puede invalidar los otros JWT por sí mismo.

CI del refuerzo de login `80ce744` completada con éxito: ejecución `46256013514`, **Analyze & Tests** aprobada.
CI del manejo de resultado logout `c2aa61a` completada con éxito: ejecución `46256791060`, **Analyze & Tests** aprobada; builds web/Android y deploys omitidos. [Ver ejecución](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46256791060).

## Extensión: persistencia local de datos privados (29-nov-2026)

La inspección de `glow_core` encontró tres caches adicionales en SharedPreferences/localStorage:

- `pending_booking_recovery` guardaba ID de reserva, servicio, precio y prestador por 30 minutos.
- `pending_deep_link` podía incluir identificadores de reserva en un enlace recibido por push.
- `pending_crash_reports_v1` guardaba hasta 50 mensajes/stack traces sin redacción y los enviaba a `/api/analytics/events`. El código los clasifica como telemetría operativa que se envía independientemente de la preferencia de telemetría del usuario; no se validó en runtime el tratamiento backend.

Correcciones preparadas en cliente: recuperación de reserva y deep links se guardan/consumen desde `SecureStorageService`, retirando las claves heredadas de preferencias; la cola crash se cifra, limita diagnósticos a 8.000 caracteres, redacta emails, bearer/JWT y campos de credencial/datos de contacto reconocidos, y normaliza nombres de pantalla para descartar query strings. Los crashes heredados se sanitizan durante la carga antes de reenviarse. Se añadió llamada de migración al arranque de glow_client y test `packages/glow_core/test/services/private_cache_test.dart`.

Verificación local: `flutter analyze --no-pub` de `booking_recovery_service.dart`, `crash_reporting_service.dart` y `fcm_service.dart`: sin issues; `private_cache_test.dart` y `token_storage_test.dart`: 5 tests aprobados. `git diff --check` sin errores. El test inicial falló por falta de espacio en C:, se redirigió el caché de build generado a D: mediante junction dentro del checkout; no se borraron artefactos ajenos.

Limitaciones: redacción basada en patrones comunes, no garantiza detectar toda PII embebida en mensajes/stack; SecureStorageService en web cifra con WebCrypto pero comparte el contexto de seguridad del navegador. El crash reporting ahora requiere opt-in separado; falta confirmar su tratamiento, acceso y retención en backend. No hubo prueba dinámica/autenticada ni uso de cuentas. Los bloqueos F2-02 (revocación de sesiones), OTP y cambios backend siguen abiertos; las pruebas contra staging permanecen detenidas hasta confirmar entorno aislado y cuenta QA descartable.

## Extensión: aislamiento de preferencias entre cuentas (29-nov-2026)

La revisión del logout encontró que `AudienceService.currentAudience` conserva estado estático en memoria después de borrar preferencias/almacenamiento; una sesión nueva podía heredar el filtro de audiencia anterior durante la vida del proceso. `AuthService.logout()` ahora restablece ese estado a `all`. Se eliminó también un log de WebSocket que imprimía el `userId` enviado por el servidor al confirmar registro.

Regresión: `logout_cleanup_order_test.dart` valida el reset después de limpiar contexto; análisis dirigido de `auth_service.dart` y `audience_service.dart` sin issues, test 1/1 aprobado; los tests previos token/logout 4/4 aprobados. La prueba de identidad a nivel glow_client pasó 3/3 en local. Verificación del commit `33828711`: el workflow `Analyze & Tests` terminó con éxito; builds/deploys omitidos por filtro del workflow.

## Extensión: sanitización de logs de errores de red

Se retiraron los textos brutos de excepciones de registro/renovación push y lectura de token para WebSocket del cliente, y el mensaje de identificador de notificación FCM en tap de segundo plano. Los logs conservan estados genéricos sin potenciales URIs, datos de SDK o IDs del usuario. Análisis de `fcm_service.dart` limpio y regresiones `fcm_token_log_privacy_test.dart` + `logout_cleanup_order_test.dart`: 4 tests aprobados. CI del commit `a93e3605` terminó con éxito: ejecución `46258808093`, job `Analyze & Tests` aprobado (incluye glow_client); jobs de build/deploy omitidos por filtro del workflow. [Ver ejecución](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46258808093).

## Extensión: consumo de invitación al entrar con Google

La revisión de persistencia entre sesiones detectó que el código `codigoInvitacionPendiente` se enviaba en el login Google, pero no se borraba al recibir éxito; podía asociarse de nuevo en una autenticación posterior. `AuthService.loginWithGoogle()` ahora consume la preferencia solo tras respuesta HTTP 200 con objeto JSON. Si la solicitud falla, conserva el código para reintento. Regresión estática `invite_code_session_isolation_test.dart` y `token_storage_test.dart`: 4 tests aprobados; análisis dirigido de `auth_service.dart` sin issues. No se probó el endpoint remoto.

CI del commit `41ed23e2` terminó con éxito: ejecución `46259219809`, job `Analyze & Tests` aprobado para glow_core, glow_provider y glow_client; jobs de build y deploy omitidos por filtro del workflow. [Ver ejecución](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46259219809).

## Revalidación: acceso biométrico no realizable tras logout

Hallazgo confirmado por flujo estático (F2-06 / P2): Ajustes anuncia “Usa Face ID o huella al volver a iniciar sesión”, pero `AuthService.logout()` borra el JWT de SecureStorageService y ejecuta `prefs.clear()`, que también borra `biometric_login_enabled`. Además, `LoginScreen._loadBiometricLogin()` solo muestra la acción biométrica si el token aún existe; `restoreBiometricSession()` necesita ese token y llama `GET /api/auth/session`, ruta que la lectura estática del backend no encontró. En el cierre de sesión normal no puede restaurarse la sesión biométrica descrita por la UI.

No se implementó un bypass cliente que conservara el JWT después de logout: eso anularía el cierre de sesión. La corrección funcional requiere diseñar la renovación/credencial biométrica revocable en backend o cambiar la promesa de producto; antes de cualquier prueba de runtime se debe confirmar staging aislado. El fallo de endpoint ya está anotado como dependencia del backend; esta entrada aclara la consecuencia en el flujo visible de cliente.

## Extensión: eliminación de datos crudos en diagnóstico biométrico

Se identificó que errores de consentimiento, análisis facial, consulta de UV (que incorpora latitud/longitud en la URI), recomendaciones por usuario, selección de imagen y procesamiento de cámara podían imprimir excepciones o stack traces. El log del rechazo WebSocket también incluía el texto que entregaba el servidor. Se sustituyeron por estados genéricos y el detalle del análisis mostrado en UI ya no refleja texto interno de excepción. La pantalla conserva motivos explícitos de rechazo de captura controlados por el cliente.

Verificación: análisis de `biometric_service.dart` sin issues; análisis de `chat_screen.dart`, `capture_screen.dart`, `processing_screen.dart` y `welcome_screen.dart` sin errores ni warnings (27 infos de estilo/deprecación); `fcm_token_log_privacy_test.dart` aprobada (4 tests), incluida la comprobación de que diagnósticos biométricos no interpolen excepciones o stack traces. No hubo prueba runtime con cámara, consentimiento ni servicios.

## Refuerzo: privacidad de dispositivo en captura facial

El barrido posterior observó que el mismo `CaptureScreen` seguía imprimiendo excepciones nativas durante inicialización, cambio de cámara, linterna, conversión de frames y lectura de fotos, además del nombre reportado por el dispositivo para cada cámara. Se sustituyeron por mensajes genéricos; el usuario conserva estados de error y opción de reintento. Regresión `fcm_token_log_privacy_test.dart`: 4/4; análisis dirigido de `capture_screen.dart`: sin errores ni warnings (10 infos de estilo/deprecación). No se ejecutó cámara ni captura real.

## Hallazgo F2-07 / P2: analítica anónima sin opt-in conectado

La inspección encontró un setter de consentimiento en `AnalyticsService`, pero ningún llamador ni control en Ajustes; el estado inicial era `true`. En consecuencia, eventos de pantalla/acciones se podían encolar y enviar antes de una elección explícita. El `logEvent` actual reduce el payload a etiquetas fijas de evento y pantalla; descarta metadatos, IDs, nombres y montos suministrados por sus callers, aunque la ausencia de consentimiento seguía siendo el hallazgo.

Corrección cliente aplicada para `main`: el servicio inicia apagado; se inicia el timer en `main()` sin habilitar captura; Ajustes añade un control de analítica anónima con diálogo de opt-in, explicación de los campos enviados, persistencia local `telemetry_enabled` y opt-out que vacía la cola. Un contador de versión evita iniciar requests desde lotes viejos después de retirar/reconceder el consentimiento y evita reencolar lotes cancelados; si un request ya estaba iniciado, puede terminar, informado en el diálogo.

Verificación local: `analytics_consent_test.dart` 3/3; análisis de `analytics_service.dart` y test sin issues; análisis de `main.dart`/`settings_screen.dart` sin errores ni warnings. No se probaron envíos de red.

## Hallazgo F2-08 / P2: diagnósticos de fallos enviados sin consentimiento

La inspección de `CrashReportingService` confirmó que el servicio cargaba y enviaba automáticamente reportes al arrancar, independientemente del opt-in de analítica, incluyendo tipo, fragmento de mensaje/traza, plataforma, modo de build, fecha e identificadores aleatorios de correlación/sesión. La redacción por patrones reduce exposición, pero no garantiza eliminar toda PII que aparezca en errores o stacks.

Corrección aplicada para `main`: se agregó una preferencia independiente `crash_diagnostics_enabled`, apagada por defecto, y un control opcional en Ajustes con explicación de los datos y del límite de redacción. El arranque carga esa elección antes de inicializar/migrar la cola. Sin opt-in no se guardan ni envían nuevos reportes y se limpia la cola persistida; al revocar se descartan los pendientes. Una versión de consentimiento impide que una tarea que esperaba configuración/headers inicie una solicitud después de revocar. Un request ya iniciado puede terminar. Los reportes ahora usan solo `X-App-Audience` y `X-App-Version` como encabezados de contexto; no adjuntan JWT ni sede activa.

Verificación local: `crash_reporting_consent_test.dart` y `analytics_consent_test.dart`, 7/7; el test de diagnóstico comprueba que el request no incluye `Authorization` ni `x-active-salon-id`. Análisis de `crash_reporting_service.dart` y pruebas sin issues; análisis dirigido de `main.dart`/`settings_screen.dart` sin errores ni warnings (4 infos preexistentes de `BuildContext` async). CI de `a84a42d6` aprobada en ejecución `46261713058`; CI de la protección adicional contra carreras en `6f6efc5e` aprobada en ejecución `46261955615`; CI de exclusión de credenciales/cuenta en `abee52f8` aprobada en ejecución `46287354829` (**Analyze & Tests** exitoso; builds/deploys omitidos por filtro del workflow). No hubo envío de red ni verificación del tratamiento, acceso o retención de los reportes en backend. El contrato backend, su retención y controles de acceso siguen fuera de esta corrección cliente.

## Hallazgo F2-09 / P2: logout borraba consentimientos pero dejaba servicios habilitados

`AuthService.logout()` limpia todas las preferencias locales, incluyendo `telemetry_enabled` y `crash_diagnostics_enabled`. Antes, los servicios conservaban los indicadores `true` en memoria y podían seguir capturando/enviando durante el proceso, aunque la preferencia ya se había eliminado y otra cuenta iniciara sesión en el mismo dispositivo.

Corrección cliente: logout desactiva `AnalyticsService` y `CrashReportingService` y vacía sus colas antes de continuar con FCM, solicitud de logout backend y limpieza de credenciales/preferencias. Al entrar otra vez en la app, la ausencia de preferencia mantiene ambos servicios apagados hasta que la persona acepte de nuevo. Regresión `logout_cleanup_order_test.dart` cubre el orden de revocación antes de las demás limpiezas.

Verificación local: `logout_cleanup_order_test.dart`, `crash_reporting_consent_test.dart` y `analytics_consent_test.dart`, 8/8; análisis de `auth_service.dart`, `crash_reporting_service.dart` y pruebas dirigidas sin issues. CI de `5e39aa3e` aprobada en ejecución `46262668290` (**Analyze & Tests** exitoso; builds/deploys omitidos por filtro). No se hizo prueba de red autenticada.

## Hallazgo F2-10 / P1: bypass de contraseña para dominios de demo en backend

Lectura estática de [`authController.js` en `Diegoromerov/belleza-app` (main)](https://github.com/Diegoromerov/belleza-app/blob/main/backend/src/controllers/authController.js): `login` clasifica como `isDemoDomain` todos los correos que terminan en `@beautyapp.com`, `@bellezaapp.com`, `@correo.com` o `@cliente.com`; luego fuerza `isValid = true` para esos dominios, sin comparar la contraseña. Si el usuario no existe, intenta crear una cuenta demo y el mismo flujo vuelve a aceptar cualquier contraseña. También marca activo un usuario de esos dominios aunque la consulta lo hubiera encontrado desactivado. El controlador devuelve un JWT tras ese camino.

Impacto potencial: una persona que conozca o adivine un correo de esos dominios puede autenticarse como esa identidad y recibir un token. La severidad depende de que este `main` esté desplegado y de qué datos/roles existan bajo esos dominios; no se intentó login ni se validó en runtime. Requiere eliminar el bypass/autoaprovisionamiento de dominios demo en entornos reales, proteger fixtures exclusivamente en tests/seed aislado, y añadir pruebas backend para cuentas existentes/inactivas y contraseñas incorrectas. No se modificó `belleza-app` por el alcance cliente de esta auditoría.

## Hallazgo F2-12 / P2: login backend revela cuentas desactivadas

En el mismo controlador, después de buscar el correo, el backend devuelve HTTP 403 con un mensaje específico si `is_active === false`, antes de verificar la contraseña. Una llamada directa puede distinguir una cuenta desactivada de correo inexistente/credenciales inválidas. El cliente actual oculta esa diferencia al convertir las respuestas no-200 de `AuthService.login()` en un resultado nulo y mostrar “Credenciales incorrectas”, pero eso no protege llamadas directas al endpoint.

Corrección requerida en backend: verificar credenciales antes de revelar el estado de la cuenta y normalizar código/mensaje de errores de autenticación. Sin login ni pruebas dinámicas; no se alteró `belleza-app`.

## Hallazgo F2-11 / P2: registro y autenticación federada sin timeout

En el cliente, `AuthService.register`, `loginOAuth`, `loginWithGoogle`, `loginWithFacebook` y `loginWithGoogleAccessToken` esperaban indefinidamente la respuesta HTTP. La UI mantiene el estado de carga mientras esas llamadas no terminan, de modo que una conexión interrumpida o un backend sin respuesta puede bloquear el flujo de acceso sin ofrecer reintento.

Corrección subida a `main`: esas cinco solicitudes ahora terminan con timeout de 25 segundos, consistente con login y recuperación de contraseña. Se agregó `auth_entrypoint_timeout_test.dart` para cubrir cada método. El análisis local de `auth_service.dart` y la prueba no encontró issues; el test local no pudo arrancar porque Flutter no pudo crear el directorio de build: el junction `packages/glow_core/build` apunta a `D:\codex-phase1\build\glow-core-cache` y la unidad `D:` ya no está presente. No se eliminó ni alteró el junction. La CI `46288402564` pasó **Analyze & Tests**, incluidos los paquetes core, provider y client; builds/deploys omitidos por filtro.

## Hallazgo F2-13 / P2: las solicitudes de privacidad biométrica podían quedar pendientes sin límite

La revocación `DELETE /api/consent/biometric/facial_analysis` y la exportación `GET /api/consent/export` no tenían timeout. Además, si la revocación respondía con éxito y la posterior eliminación biométrica vencía por timeout, la pantalla podía conservar visualmente el consentimiento como activo, pese a que la autorización ya se había revocado.

Corrección en cliente: revocación con límite de 20 segundos y exportación con límite de 30 segundos. La eliminación ya tenía 30 segundos; ahora un timeout se representa como `BiometricDeletionPendingException`, conserva el aviso de revocación efectiva y permite reintentar la supresión. Si vence la propia revocación, la pantalla no afirma que se revocó ni conserva como autoritativo el estado anterior: marca el estado como desconocido, bloquea el control y ofrece volver a consultar.

Regresión añadida: `biometric_privacy_timeout_test.dart` verifica los límites y la representación de estado incierto/pending. `dart format` y `git diff --check` terminaron correctamente. El test local no pudo arrancar porque Flutter no puede crear `packages/glow_core/build` en este checkout; CI pendiente. No se llamó al backend ni se exportaron datos reales. Este cambio no desbloquea pruebas dinámicas: staging aislado y una cuenta QA descartable siguen sin confirmación.

CI del commit 5a3bf05 aprobada: ejecución 46289367722, **Analyze & Tests** completa para core, provider y cliente; builds y deploys omitidos. No se ejecutó prueba dinámica contra staging.

## Continuación ejecutada — 29 de noviembre de 2026

Se verificó el servicio web QA en `https://glow-client-qa-qa-isolated.up.railway.app/`: HTML, `flutter_bootstrap.js`, `main.dart.js` y CanvasKit local (WASM/JS) responden HTTP 200. El despliegue Railway `93483f4a-02ab-4162-848b-8fa15beb3b8a` está `SUCCESS` en `qa-isolated`, rama `qa/glow-client-audit-2026-11-29`, commit `a608aa5`; `flutter_bootstrap.js` configura CanvasKit local. El navegador no proporcionó captura/DOM verificable, así que el render visual queda **NO VERIFICABLE**.

Se trasladaron a la rama QA los cambios auditados de F2-14 y endurecimiento de URLs de evidencia: consentimiento biométrico desconocido ahora bloquea captura y análisis; solo se cargan evidencias HTTPS con host válido. Se incorporaron regresiones para ambas rutas biométricas y límites de tiempo de privacidad. En el checkout QA: `flutter test --no-pub --reporter expanded test/services/biometric_consent_fail_closed_test.dart test/services/biometric_privacy_timeout_test.dart` pasó **4/4**; `flutter analyze --no-pub` dirigido a servicio y pruebas reportó **No issues found**; `git diff --check` pasó.

Se reconsultó `GET /api/health` del API configurado por el cliente QA. Responde HTTP 200, pero anuncia `env=production`, `dbMode=postgres` y base disponible. Por eso no se enviaron credenciales, no se registró usuario y no se hicieron escrituras de perfil: no se puede demostrar que la base sea descartable/aislada. Las comprobaciones de registro, login, sesión, consentimiento persistido y borrado quedan **NO VERIFICABLES** hasta contar con API conectado a base QA verificable. El estado del tablero no se cierra por evidencia solo de cliente.

Estado actualizado: F2-01 y F2-02 se corrigieron y revalidaron en Railway QA el 30 de noviembre de 2026 (ver “Corrección y revalidación de aceptación legal”). Ya no se consideran faltantes. Se mantienen para seguimiento F2-03 (verificación de correo, pendiente de decisión de producto), F2-04 (contrato de restauración de sesión cliente), F2-05 (mensajes/rate limits de enumeración y OTP), F2-10 (revisión integral del bypass demo), F2-12 (otras rutas de identidad inactiva), y el contrato de retención de telemetría. La corrección F2-14 queda aprobada en CI GitHub `46311831282` (commit `e85d688`): Analyze & Tests, build web y APK Android exitosos; despliegues omitidos por `deploy=false`. Railway QA desplegó `e85d688` en `qa-isolated` con estado SUCCESS. El smoke HTTP de recursos CanvasKit/main.dart.js pasó; la interfaz visual sigue no verificable.

## Incidente de carga Flutter Web: CanvasKit y fuente Roboto

El reporte de consola entregado durante la revisión mostró que `connect-src` impedía solicitudes a `www.gstatic.com` (CanvasKit WASM) y `fonts.gstatic.com` (Roboto WOFF2). Primero se agregaron esos orígenes a la CSP; la recarga dejó de mostrar una violación CSP explícita, pero las descargas aún fallaban. Para quitar la dependencia externa se cambió `flutter_bootstrap.js` a `canvasKitBaseUrl: 'canvaskit/'` y `fontFallbackBaseUrl: 'fonts/'`, se incluyó el WOFF2 de Roboto junto con su licencia, y la CSP quedó con `font-src 'self'` y sin los hosts Google en `connect-src`.

Correcciones en `171fbdc` (rama QA únicamente). Railway `9219623b-ccd0-4911-b469-04c44f1aacc4` desplegó el commit `171fbdc` en `qa-isolated` con estado **SUCCESS**. Verificación HTTP del servicio QA: `/canvaskit/canvaskit.js`, `/canvaskit/chromium/canvaskit.wasm` y `/fonts/roboto/v32/KFOmCnqEu92Fr1Me4GZLCzYlKw.woff2` responden **200** con MIME JavaScript, WASM y WOFF2, respectivamente; la página responde 200 con CSP de fuentes propias. La última inspección automatizada de Chrome venció al solicitar el árbol de frames, así que la desaparición de errores de consola y la renderización visual posterior a este segundo despliegue quedan **NO VERIFICABLES**. No se realizó registro ni se aceptaron términos de usuario.


## Continuación — correcciones preparadas para `main`

Se portaron selectivamente desde la rama QA las correcciones verificadas para Flutter Web: CanvasKit y fuentes de respaldo locales, CSP de fuentes propias, versión de bootstrap y revalidación de caché de los entrypoints estables. También se portó F2-14: el estado de consentimiento biométrico desconocido ahora bloquea la captura y el envío de análisis; las URLs de evidencia solo se cargan si son HTTPS y tienen host. La prueba `biometric_consent_fail_closed_test.dart` pasó **2/2**. `flutter analyze` de los tres archivos tocados terminó sin errores, con **15 infos preexistentes** (deprecaciones y estilo). `dart format` dejó `capture_screen.dart` formateado.

Hallazgo confirmado F2-15 / **P1**: las reglas de `firestore-client.rules`, seleccionadas por `firebase.client.json`, daban al usuario escritura total sobre su propio perfil y confiaban en `users/{uid}.roles` para autorización administrativa. Un usuario autenticado podía asignar `roles: ['admin']` y habilitar sus propias lecturas administrativas. Corrección integrada a `main`: roles privilegiados se leen solo de custom claims de Firebase Auth; la creación de perfil acepta como máximo `roles: ['client']`, y los clientes no pueden modificar ese campo después. El servicio backend/Admin SDK debe emitir claims de admin/provider/support para los operadores legítimos. Las reglas **no se desplegaron**.

La lectura estática encontró además otras reglas demasiado amplias que requieren una revisión por modelo de datos: cambios arbitrarios de reservas/disputas, escritura de conversaciones por cualquier participante y reglas owner-write que no validan campos. Se registran como pendientes, sin ampliar esta corrección más allá del escalamiento confirmado. F2-01/02 quedaron resueltos; siguen pendientes F2-03/04 y los demás temas indicados en el estado actualizado.

La integración experimental `FirebaseClientAuthService` de la rama QA no se trasladó a `main`: se identificaron riesgos de perfil Firestore huérfano durante rollback del registro y de sesión Firebase conservada si falla la limpieza local antes de `signOut`. Esta implementación requiere corregir esos casos antes de considerarse apta. La evaluación más reciente de QA, posterior a este apunte histórico, sí confirmó entorno aislado, API en staging y ciclo de cuenta descartable; véase la revalidación del 30 de noviembre.


## Validación local de reglas — continuación

Se ejecutó `firestore-client.rules` en Firebase Emulator Suite con proyecto `demo-glowapp-audit` y Temurin JDK 21 aislado bajo `D:`. La prueba temporal con `@firebase/rules-unit-testing` pasó **7 aserciones**: un usuario sin claims puede crear, leer y actualizar campos propios no privilegiados; no puede crear/añadir `roles: ['admin']`; no puede leer una reserva de terceros; una cuenta con claim confiable `admin: true` sí conserva lectura administrativa. El emulador se apagó al terminar; no se accedió al proyecto remoto ni se desplegaron reglas.

La primera corrida reveló que `affectedKeys().hasNone()` no existe en Firestore Rules y causaba evaluación fallida. Se cambió la protección de roles del perfil por comparación segura de `roles` con valor por defecto `null`; la suite de emulador repetida pasó y el update de un campo de perfil normal sigue permitido. Este ajuste se incluye en el commit correctivo de `main`; el despliegue de reglas a Firebase sigue pendiente.


## Hallazgo F2-16 / P1: las reglas permitían alterar wallets y fabricar transacciones

`firestore-client.rules` permitía que un usuario actualizara cualquier campo de su documento `wallets/{id}` (incluidos saldo y estado de retiro) y creara documentos arbitrarios `transactions/{id}` a su propio nombre. El cliente Flutter no contiene llamadas directas a Firestore; sus flujos de reservas/pagos usan la API, por lo que la autoridad de saldo y ledger corresponde al servidor.

Corrección para `main`: los clientes conservan lectura de su wallet y transacciones, pero no pueden crear, actualizar ni borrar esos documentos; el backend con Admin SDK mantiene la escritura de servidor. Firebase Emulator Suite, proyecto de demostración local, pasó **11 aserciones**: lectura de wallet/ledger propia permitida; mutación del balance e inserción de transacción falsificada denegadas; los controles de autoasignación de rol y acceso a reservas continuaron pasando. El emulador se cerró; no hubo acceso a datos remotos ni deploy de reglas.

Siguen pendientes validación por esquema/transición de campos para reservas, disputas, conversaciones y perfiles de prestador/producto. El cliente no usa Firestore directamente hoy, pero no se endurecieron esas reglas sin revisar los contratos completos; el Admin SDK del backend puede persistir cambios con las reglas de cliente cerradas una vez acordada la política.

## Hallazgos F2-17 y F2-18 — propiedad y membresía en reglas Firestore

La revisión adicional de `firestore-client.rules` encontró que las reglas de `services`, `providers` y `products` permitían crear documentos asociados a otro proveedor y transferir la propiedad; las conversaciones permitían a cualquier participante reemplazar la lista de participantes y otorgar acceso a terceros. También se podían transferir identificadores de propietario en reservas, disputas, reseñas y tickets de soporte.

Corrección preparada para `main`: creación y edición de servicios, perfiles de prestador y productos validan la propiedad contra el UID autenticado; solo claims confiables de admin permiten gestionar documentos ajenos. La propiedad no se puede cambiar en actualización. Las conversaciones requieren al creador entre los participantes y prohíben alterar la lista en actualizaciones. Reservas, disputas, reseñas y tickets conservan sus IDs de propietario en cambios hechos por sus titulares. Los tickets conservan lectura separada para el usuario y soporte.

Firebase Emulator Suite, proyecto local de demostración y sin acceso remoto, pasó **26 aserciones**: creación/edición/transferencia para los tres tipos de documentos de proveedor, override de admin, inmutabilidad de participantes, acceso denegado a un no participante, intentos de transferir propietario en reservas/disputas/reseñas/tickets y permisos de cambios ordinarios. No se desplegaron reglas a Firebase. Las reglas de estas colecciones todavía permiten cambios amplios en otros campos; deben revisarse contra contratos/esquemas de backend y no se consideran una validación completa de transiciones de negocio.

El entorno Railway `qa-isolated` sigue conteniendo solo `glow-client-qa`, sin API ni base QA conectados; no existe evidencia de una cuenta descartable confirmada. Se mantienen detenidas las pruebas dinámicas de autenticación y privacidad.

## Hallazgo F2-19 / P1 — mutación directa de estado de negocio en Firestore

El mapeo completo de `apps/glow_client` y `packages/glow_core` confirma que el cliente no invoca Firestore directamente; reservas, reseñas, disputas, catálogo, chat, notificaciones, IA y preferencias se atienden por servicios HTTP/API. Aun así, `firestore-client.rules` autorizaba escrituras directas en esos documentos. Un cliente Firebase autenticado podía evitar validaciones y transiciones del API (por ejemplo, modificar estado de reserva/disputa, catálogo, reseñas o mensajes). Las mutaciones del backend usan Admin SDK y no dependen de permisos de cliente.

Corrección en `main`: las colecciones de negocio y backend (`bookings`, `services`, `providers`, `products`, `reviews`, `conversations` y mensajes, `notifications`, `ai_sessions`, `ai_diagnostics`, `academy_courses`, `disputes`, `support_tickets` y `analytics_events`) son de solo lectura para SDK cliente según sus permisos de lectura existentes; las escrituras quedan denegadas, incluso con custom claim de admin. El Admin SDK de backend conserva su ruta de escritura. `users/{uid}` conserva lectura/escritura de perfil propio con el campo `roles` protegido, y wallets/ledger continúan solo lectura para su dueño.

Firebase Emulator Suite local, proyecto demo, pasó **71 aserciones**: creación/actualización/borrado denegados en las 15 colecciones administradas por servidor; lectura propia y pública permitida donde corresponde; lectura privada de otro usuario denegada; rol admin no habilita escrituras desde SDK cliente; perfil propio sigue editable en campos ordinarios y no permite autoasignar admin. No se desplegaron reglas a Firebase. El backend Admin SDK no se ejercitó en este emulador, pero sus escrituras son ajenas a Firestore Security Rules por diseño.

Las pruebas dinámicas de acceso y privacidad continúan detenidas: Railway `qa-isolated` contiene únicamente `glow-client-qa`, sin servicio API/base QA, y sigue pendiente confirmar una cuenta QA descartable.

## Hallazgo F2-20 / P2 — excepción de parseo de caché podía filtrar fragmentos del JSON

`apps/glow_client/lib/screens/providers_screen.dart` imprimía la excepción completa al fallar el parseo de `cached_providers`, guardada en almacenamiento seguro local. El modelo serializa nombre, descripción y coordenadas de prestadores; una comprobación local con Dart confirmó que `FormatException.toString()` incluye el fragmento de texto alrededor del error. En consecuencia, el log podía revelar datos del JSON cacheado en consola de dispositivo.

Corrección en `main`: el `catch` ahora registra un mensaje genérico, sin interpolar la excepción ni el payload. `flutter analyze --no-pub lib/screens/providers_screen.dart` no reportó errores de análisis en esta ruta; informó 52 warnings/infos en el archivo, en líneas preexistentes ajenas a este cambio. `git diff --check` pasó. No se ejecutó una prueba dinámica de cuenta ni se accedió a datos reales.

## Hallazgo F2-21 / P2 — lecturas públicas de documentos Firestore completos

`firestore-client.rules` permitía a cualquier persona leer los documentos completos de `services`, `providers`, `products` y `reviews`, y leer cursos enteros cuando `published == true`. Firestore Security Rules no filtra campos por documento. El modelo de prestadores consumido por la app incluye nombre, descripción y coordenadas; el esquema real de documentos Firestore y la lista de campos que contienen no están disponibles en el repositorio, así que no se afirma exposición confirmada de un campo privado. El cliente no contiene lectores Firestore; los catálogos se consumen mediante la API, que puede proyectar campos públicos.

Corrección en `main`: se deniega lectura directa de esas colecciones desde SDK cliente. El flujo actual de catálogo sigue servido por la API. Firebase Emulator Suite local, proyecto demo, pasó **76 aserciones**: lecturas anónimas y autenticadas de servicios, prestadores, productos, reseñas y cursos denegadas; lecturas propias permitidas en recursos privados; escrituras en colecciones de servidor y autoasignación de rol siguen denegadas.

La inspección del estado remoto no pudo realizarse: Firebase CLI respondió `Authentication Error: Your credentials are no longer valid` al intentar listar únicamente las bases de datos del proyecto QA. No se consultaron documentos ni se desplegaron reglas. Queda pendiente confirmar qué versión de reglas está activa remotamente y revisar el esquema de Firestore cuando exista acceso autorizado.

## Hallazgo F2-22 / P2 — salida de errores ignoraba el opt-in de diagnóstico

El handler global de `FlutterError` en `apps/glow_client/lib/main.dart` llamaba siempre a `FlutterError.presentError(details)`, que imprime la excepción y el stack en consola aun cuando la preferencia de diagnósticos de fallos está desactivada. Esa salida local no pasaba por la redacción del `CrashReportingService` ni por su consentimiento explícito.

Corrección en `main`: la impresión completa se limita a builds de depuración (`kDebugMode`). El reporte al servicio conserva la política de consentimiento existente y no se envía si está apagada. Se amplió `crash_reporting_consent_test.dart`; resultado **4/4**. `flutter analyze --no-pub lib/main.dart` informó solo un warning preexistente (`_StubScreen` sin uso), sin errores. `git diff --check` pasó. No se inspeccionaron reportes de usuarios ni se hicieron solicitudes autenticadas.

## Verificación adicional de rutas y enlaces — 29 de noviembre de 2026

`flutter test --no-pub test/deep_link_service_test.dart test/routes_contract_test.dart` en `apps/glow_client` pasó **25/25**. Los casos cubren que el seguimiento y las rutas personales requieren sesión a través del procesador de deep links, que las fichas públicas siguen accesibles, que links desconocidos no expulsan de la sesión y que las rutas citadas tienen destino registrado. Son pruebas locales de parser/contrato; no demuestran autorización backend ni sustituyen pruebas dinámicas de sesión.

## Estado de continuación — 29 de noviembre de 2026

Se volvió a consultar Railway: el proyecto `glowapp-qa-audit`, entorno `qa-isolated`, tiene un único servicio (`glow-client-qa`), sin API, base de datos, volúmenes ni buckets; tampoco hay cambios pendientes en el entorno. Su último despliegue reportado es `16d47b96-9c1c-42d5-a2d2-4c36e43a10bb` (SUCCESS), asociado a la rama `qa/glow-client-audit-2026-11-29`. Esto no confirma una cuenta descartable ni un backend aislado. Las pruebas que autentiquen, escriban o borren siguen detenidas.

Se comprobó en `main` la corrección local para el error de consola reportado de CanvasKit/Roboto: `flutter_bootstrap.js` carga CanvasKit y fuentes desde el propio sitio, `nginx.conf` limita fuentes/conexiones a los orígenes definidos, y la fuente Roboto se incorpora al paquete web. La corrección del cliente está presente en `main`; el despliegue actual de Railway, por su referencia de rama y commit, no prueba que esa versión corregida se esté sirviendo en QA. No se hizo despliegue adicional desde esta auditoría ni una verificación visual del navegador.

El checkout de auditoría está limpio y `HEAD` coincide con `origin/main` en `d1b7adf844cb5648baa63d7e16c7a0fee73a18e1`. No surgió un nuevo hallazgo estático confirmado en esta continuación. La fase queda abierta por dependencias de entorno/backend y cuenta QA: crear y verificar API con almacenamiento QA separado, confirmar que el endpoint configurado no apunta a producción, y comprobar una identidad descartable antes de ejecutar registro/login, sesión, preferencias, exportación o borrado.

## Provisión aislada de base QA — 30 de noviembre de 2026

Como continuación de la solicitud previa de un entorno de pruebas aislado en Railway, se desplegó la plantilla PostgreSQL en `qa-isolated` (servicio `Postgres`, ID `d8f237ec-ea6b-4636-8f2e-286cdf65c465`; volumen dedicado `postgres-volume`, 5 GB en `sfo`). El despliegue Railway `6bb3224b-4c83-4d35-b04c-abfcb13a3135` reporta **SUCCESS** y Railway muestra la réplica **Online 1/1**, sin alertas ni trabajo pendiente. La contraseña la genera Railway mediante el valor aleatorio predeterminado del template; no se leyó ni copió ningún secreto. Esta base está vacía y aún no está conectada a una API.

Se revalidó que el entorno ahora contiene el cliente web y esta base PostgreSQL, pero todavía carece de backend/API. El Dockerfile del cliente define `API_URL=https://qa-api-unconfigured.invalid` como valor predeterminado; por tanto una build sin configuración explícita no tiene un destino de API utilizable. No se intentó autenticar ni escribir datos. El siguiente paso requiere desplegar el backend desde su repositorio y configurar sus variables exclusivamente con referencias a esta base QA; el flujo de despliegue exige confirmar el repositorio backend. Hasta entonces no hay cuenta QA que pueda comprobarse y todas las pruebas dinámicas de acceso, sesión y privacidad permanecen detenidas.

### Requisito de seguridad antes de desplegar la API QA

La revisión de solo lectura de `Diegoromerov/belleza-app` encontró que `backend/entrypoint.sh` imprime el valor completo de `DATABASE_URL` al log antes de correr migraciones. Esa URL incluye credenciales PostgreSQL, por lo que desplegar el backend tal cual registraría esos secretos en los logs de Railway, visibles para usuarios con acceso al proyecto. No se desplegó ni modificó ese repositorio; el registro queda como dependencia externa que debe corregirse antes de asociar secretos a la API QA. El entrypoint también exige `RLS_ROLE_PASSWORD` y `JWT_SECRET` en el entorno; sus valores QA deben ser nuevos, generados y nunca reutilizados desde producción.

## Hallazgo F2-23 / P1 — release web sin `API_URL` podía usar producción

`ApiService.ensureBaseUrl()` asignaba `productionUrl` a cualquier release web servido desde un origen externo si faltaba `--dart-define=API_URL`; el getter `baseUrl` tenía el mismo fallback. Una build QA incompleta podía por ello enviar llamadas de autenticación/datos al API productivo. Los flujos actuales revisados (`scripts/desplegar-web.sh`, `.github/workflows/apps-ci.yml` y `apps/glow_client/Dockerfile.prod`) proporcionan un `API_URL`, pero esa protección implícita no cubría builds mal configuradas.

Corrección en `main`: ambos caminos ahora lanzan `StateError` en release web cuando falta `API_URL`, antes de seleccionar el host productivo. El fallback previo se conserva en debug. La prueba `packages/glow_core/test/base_url_test.dart` pasó **2/2**; `git diff --check` pasó. El análisis dirigido reporta solo el info preexistente por import redundante `dart:typed_data` en `api_service.dart`. No se probó ni contactó ningún API remoto.

## Estado QA dinámico actualizado — 30 de noviembre de 2026

El entorno Railway `glowapp-qa-audit/qa-isolated` ahora tiene servicios separados `glow-client-qa`, `glowapp-api-qa`, Redis QA y PostgreSQL QA con PostGIS/pgvector. La API QA responde HTTP 200 con `env=staging`, `dbMode=postgres`, `pgAvailable=true`, `servingFabricatedData=false` y `memoryFallbackAllowed=false`. El cliente QA responde HTTP 200; su bundle contiene el proyecto Firebase `glowapp-qa-audit` y solo el origen API `https://glowapp-api-qa-qa-isolated.up.railway.app`, sin el API de staging compartido ni el fallback productivo. El build quedó en SUCCESS con el commit `a151093f640d28adba6fc9d84fab482ceca6fe3b`.

Prueba limitada de contrato auth contra la API aislada: el registro y login de una identidad generada para QA funcionaron; `GET /api/auth/session` respondió con sesión para el token emitido y `POST /api/auth/logout` respondió correctamente. El intento de borrado de esa cuenta devolvió HTTP 500 porque la API no pudo borrar datos biométricos: `relation "biometric_scan_comparisons" does not exist`. La cuenta de prueba temporal sigue en la base QA porque el endpoint de supresión falló; no contiene correo de una persona real y no se registran aquí sus credenciales. No se ejecutaron cambios de preferencias, consentimientos ni pruebas con usuarios reales.

La falla confirma que la base QA no tiene el esquema requerido por la aplicación. Los logs de arranque también muestran relaciones/columnas ausentes (`wallet_ledger_events`, `xp_logs`, `user_consents`, `sos_alerts.booking_id`, `user_activity_logs.session_id`). En estas condiciones no se declara aprobada la prueba de borrado ni se amplía el uso de cuentas; hay que corregir o recrear el esquema aislado y volver a ejecutar el borrado de la cuenta descartable.

Hallazgo confirmado de integración Firebase: el cliente Web sí se compila con la configuración del proyecto QA, pero `AuthService.register()` y `AuthService.login()` llaman a `/api/auth/register` y `/api/auth/login`. No se encontraron usos de `FirebaseAuth` ni de `createUserWithEmailAndPassword`/`signInWithEmailAndPassword` en `apps/glow_client` o `packages/glow_core`. Por tanto, el flujo actual de email/contraseña es autenticación propia del API y no Firebase Authentication. Registrar como dependencia de producto/integración explícita antes de afirmar que el requisito de Firebase Authentication está implementado; migrar el proveedor requiere coordinar la emisión y verificación de identidad en el backend.

La ruta `GET /api/auth/session` sí está declarada en el backend de `glowapp-firebase` que sirve QA, por lo que la afirmación histórica F2-04 basada en la lectura de `Diegoromerov/belleza-app` no aplica a este API. La comprobación dinámica de sesión QA tuvo éxito. La revocación global tras borrado sigue sin verificarse porque el endpoint de borrado falló antes de anonimizar la cuenta.

## Correcciones y revalidación QA — 30 de noviembre de 2026

El fallo confirmado de borrado se corrigió en `backend/src/services/consentService.js`: el servicio consulta `to_regclass` para cada tabla de la lista fija de datos biométricos y omite únicamente las tablas ausentes. Un error real de base de datos sigue abortando la supresión; una tabla ausente no contiene filas que borrar y ya no bloquea la anonimización de la cuenta. Las regresiones dirigidas `consentDeleteT111.test.js` (4/4) y los tres casos de `deleteBiometricData` en `consentService.test.js` pasaron. La suite completa de `consentService.test.js` quedó en 23/24 por un fallo preexistente en `checkConsent` (“debe retornar granted: true si consentimiento está activo”), ajeno al borrado.

La prueba dinámica confirmó además F2-02 / P1: antes de la corrección, el endpoint de borrar respondía 200, pero los dos JWT de esa cuenta seguían autorizando `GET /api/auth/session` (HTTP 200). La causa era `app_usuario_identidad`, que no filtraba `usuarios.is_active = FALSE`. La migración idempotente `210_reject_inactive_users_for_existing_tokens.sql` ahora omite identidades inactivas y se incluye tanto en la cadena de base nueva como en la de arranque de bases existentes. Guard de numeración: 7/7.

Después del despliegue de `458db3e7595972279050229d2ae50a9afe023e5b`, el ciclo QA devolvió: registro **201**, contraseña incorrecta **401**, sesión antes de logout **200**, logout **200**, token cerrado tras logout **401**, segunda sesión antes de borrar **200**, borrado **200**, y ambos tokens previos a la eliminación **401** al consultar sesión. La cuenta generada para esta segunda corrida quedó anonimizada y desactivada.

El primer intento dinámico, anterior a la corrección, dejó una cuenta adicional descartable en QA porque el endpoint de borrado respondió 500. Su correo usa el dominio reservado `.invalid` y el nombre “QA Disposable”; ese registro sigue activo en la base QA porque la dirección/credencial aleatoria de ese proceso no se conservó y no existe un endpoint disponible para borrarlo por ID. No corresponde reutilizar ni publicar sus credenciales. Se registra como dato residual del staging y debe eliminarse al reinicializar la base aislada antes de una nueva campaña.

El API QA está en Railway `qa-isolated`, responde `env=staging`, `pgAvailable=true`, `dbMode=postgres`, `servingFabricatedData=false` y `memoryFallbackAllowed=false`. Los despliegues productivos de API, admin y cron asociados al commit `458db3e` terminaron en SUCCESS. La API QA sigue registrando errores de otros componentes por esquema incompleto (`wallet_ledger_events`, `xp_logs`, `user_consents` y columnas de notificaciones/alertas); por ello solo se da por aprobado el alcance probado de registro, login, sesión, logout y borrado.

La aceptación legal persistida está corregida y revalidada en QA (véase abajo); no permanece como faltante. Siguen abiertos el estado de verificación de correo, el despliegue/confirmación de reglas Firestore en el proyecto remoto y la revisión integral de privacidad.

## Corrección y revalidación de aceptación legal — 30 de noviembre de 2026

Hallazgo F2-01 corregido en `d8bf06a`: el formulario del cliente ahora envía el acuse de aceptación junto con versión fija `2026-11-29`; el backend rechaza registros `CLIENTE` sin `acepta_terminos: true`. La marca de tiempo, IP, versión y fila `user_consents` se escriben dentro de la misma transacción que crea la cuenta, por lo que un error de auditoría revierte el registro completo. La migración aditiva `211_client_terms_acceptance_version.sql` está en ambas listas de inicialización de bases QA.

Verificación: `authRegisterTenant.test.js`, `authSchemasUnit.test.js` y `migrationsNoDuplicateNumbers.test.js` pasaron (26/26). En Railway QA, el registro sintético sin acuse respondió **400**; con acuse respondió **201**; login y eliminación respondieron **200**, y el token tras eliminar la cuenta respondió **401**. Health reportó commit `d8bf06a3e76d848579cfd051d4fa4009a659b9e2`, `env=staging`, Postgres disponible, sin datos fabricados ni fallback de memoria; logs confirmaron la migración `211` aplicada. La cuenta generada en esa comprobación fue eliminada.

El despliegue productivo del API asociado a `d8bf06a` quedó en SUCCESS, al igual que los servicios restantes. Al cerrar esta actualización, el despliegue de `glow-client-qa` seguía en BUILDING; se compila con proyecto `glowapp-qa-audit`, autenticación email habilitada y la API QA aislada, pero todavía no se declara verificado el artefacto cliente publicado. Los logs de QA continúan mostrando fallos de esquema ajenos a este flujo, incluida la tabla `wallet_ledger_events`; el alcance aprobado se limita a registro/consentimiento, login, borrado y revocación de sesión.

La autenticación Firebase Email/Password continúa pendiente: el flujo implementado sigue verificando credenciales en el backend propio. Esta corrección registra aceptación legal y no cambia ese proveedor de identidad.

## Faltantes de fase 2 — estado al 30 de noviembre de 2026

Esta lista contiene los puntos que permanecen abiertos después de las correcciones anteriores. F2-01 (constancia de términos) y F2-02 (tokens aceptados tras borrar una cuenta) se consideran **corregidos y revalidados**; ya no son faltantes.

| ID | Faltante | Estado / evidencia requerida para cierre |
|---|---|---|
| F2-03 | Verificación de correo para cuentas cliente | No existe flujo cliente demostrado de envío, confirmación y bloqueo de acceso hasta verificar. Pendiente confirmar requisito de producto; luego implementar o registrar decisión explícita de que no se exige. |
| F2-04 | Restauración de sesión de cliente alineada al contrato real del API | Pruebas locales de restauración y timeout aprobadas (5 casos en core; ver revalidación del 1 dic). Railway QA ya respondió sesión válida con token y 401 sin token. Pendiente ciclo visual completo en cliente real y expiración/revocación de credenciales en más de un dispositivo. |
| F2-05 | Respuestas y límites anti enumeración en autenticación/OTP | Pruebas locales de auth/OTP aprobadas (51 casos previos; el 2 dic se revalidaron `passwordReset.flow.test.js` 8/8 y los dos limitadores Redis 12/12), incluidas respuestas neutras, fail-closed y consumo OTP atómico. Falta comparación black-box en QA y verificar el rate limit allí sin consumir el contador compartido de IP/cuenta. |
| F2-10 | Política y cobertura de autenticación demo | `loginSecurityPolicy`, `authLoginEnumeration` y `adminAuth` revalidados el 2 dic: 25/25 casos; regresiones OAuth 18/18. La política se desplegó solo a `qa-isolated` en `69d629ac`; black-box: `/api/auth/oauth` 403, Google sintético 401 y Facebook 501 (proveedor sin configurar), sin emitir sesión. Sigue pendiente verificar aprovisionamiento/login demo en QA sin crear cuentas y revisar el valor de configuración, oculto por Railway. |
| F2-12 | Identidades inactivas fuera del flujo probado de borrado | `authLoginEnumeration`, `adminAuth` y los controladores Google/Facebook tienen cobertura local de rechazos; el ciclo QA previo confirmó 401 para tokens tras logout/borrado. En QA, las rutas anónimas respondieron session 401, OAuth sin token 400 y refresh admin inválido 401. Falta prueba remota con una identidad inactiva y token válido en cada ruta alternativa. |
| F2-15 / reglas remotas | Estado efectivo de Firebase Security Rules | Firebase Console muestra el modelo de `users/{uid}` semánticamente alineado con `firestore-client-qa.rules`; simulación anónima de lectura rechazada. Los claims del simulador permiten preparar pruebas autenticadas, que aún no se ejecutaron. `firebase login:list` confirma CLI sin cuenta autorizada; no se publicó ni comprobó paridad exacta de versión. |
| F2-16–21 | Matriz integral de lectura/escritura Firestore por colección y campo | **Checkout local: 17/17 pruebas aprobaron el 2 dic** en el emulador para `firestore-client.rules` y `firestore-client-qa.rules`. **QA remoto: matriz real incompleta**; la fuente local no se ha desplegado ni verificado por hash contra el proyecto. |
| F2-Firebase-Auth | Firebase Authentication Email/Password en la app Cliente | **No implementado**: el cliente sigue registrando y autenticando en `/api/auth/register` y `/api/auth/login`; el build QA incluye configuración Firebase, pero no usa `FirebaseAuth`. Diseñar migración coherente de UID/token con backend y ejecutar ciclo completo Auth + API antes de declararlo integrado. |
| F2-Privacidad | Revisión final de retención, telemetría y eliminación | Retención y consentimiento tienen pruebas focalizadas; el 2 dic se revalidó supresión biométrica en las rutas con 25/25 aserciones (pool simulado). `/api/consent/export` cubre datos biométricos, no el conjunto integral de la cuenta. Falta inventario y prueba de exportación/supresión por todos los subsistemas. |
| F2-Visual | Verificación visual de flujos cliente | El 2 dic se inspeccionaron en QA login, registro y pantalla principal en viewport móvil; validación vacía y requisito de términos respondieron y no se observó error de consola. Falta alta/login real, verificación email, restauración/post-login, privacidad, tamaños desktop/tablet y resolver el catálogo QA vacío. |

## Criterio de cierre de fase

La fase 2 no se marca globalmente como cerrada mientras sigan pendientes la decisión/implementación de verificación de correo, la revisión de reglas Firebase efectivas y el requisito explícito de Firebase Authentication; además, cada faltante de la tabla debe contar con decisión de producto cuando aplique y evidencia reproducible. El informe distingue los hallazgos corregidos de los controles todavía no implementados o no verificados.


## Revalidación remota y estado QA — 1 de diciembre de 2026

### Entorno Railway aislado

El proyecto Railway `glowapp-qa-audit`, entorno `qa-isolated`, se reactivó usando sus despliegues existentes. Estado observado al cierre de esta comprobación:

- `glowapp-api-qa`: **Online**; `GET /api/health` responde HTTP 200 con `env=staging`, `pgAvailable=true`, `dbMode=postgres`, `servingFabricatedData=false` y `memoryFallbackAllowed=false`.
- `glow-client-qa`: **Online**, HTTP 200.
- `Redis`: **Online**.
- `postgres-18-ssl`: **Online**.
- Servicio PostgreSQL adicional `Postgres`: **Offline**.

El endpoint `GET /api/auth/session` devuelve 401 sin credenciales. No se registró una identidad durante esta comprobación y no se ejecutaron operaciones de registro, borrado o cambio de datos.

### Firebase Authentication

En Firebase Console, proyecto `glowapp-qa-audit`, se verificó que el proveedor **Correo electrónico/contraseña está habilitado**. La búsqueda estática del checkout actual confirma que la app Cliente todavía no llama a `FirebaseAuth`: registro/login continúan usando `/api/auth/register` y `/api/auth/login`. Aunque el build define `FIREBASE_EMAIL_AUTH_ENABLED`, no se encontró consumo de esa bandera en `apps/glow_client/lib` ni `packages/glow_core/lib`. Por tanto, el proveedor está habilitado en el proyecto, pero Firebase Authentication aún no está integrado en los flujos de la app ni intercambia Firebase ID tokens con el backend.

### Reglas Firestore remotas y simulador

En Firebase Console se comprobó la versión activa de reglas para `(default)`. La regla limita `users/{uid}` a acceso de propietario con correo verificado; exige un esquema cerrado de perfil de cliente; permite `get` propio, deniega `list` y `delete`, restringe `create/update` a los campos declarados y deniega por defecto todas las demás rutas. El simulador remoto rechazó una lectura anónima simulada de `users/qa-audit-canary`. El simulador no creó ni modificó documentos reales.

Esta lectura remota cierra la verificación de que existe una versión de reglas desplegada en el proyecto QA, pero **no** completa la matriz de pruebas autenticadas o la revisión de compatibilidad de datos. La app Cliente tampoco tiene lecturas directas de Firestore identificadas; los flujos de producto continúan pasando por el backend.

### Recursos web y pruebas locales

La raíz web QA y el health endpoint responden HTTP 200. La CSP del cliente permite `www.gstatic.com` y `fonts.gstatic.com`; el recurso CanvasKit y Roboto responden HTTP 200, cubriendo el bloqueo CSP reportado anteriormente para esos recursos. No se declara una inspección visual completa del render ni de los formularios.

La ejecución local consolidada de Jest del 1 de diciembre pasó **11 suites y 69 pruebas** de autenticación/OTP, enumeración, limitación de tasa, OAuth e identidad inactiva. El primer intento requirió configurar un `JWT_SECRET` temporal en el proceso de test; no se guardó ni desplegó. El CLI `firebase-tools` no pudo iniciarse: la instalación npm temporal quedó incompleta en D y una instalación nueva falló por espacio en C. No se volvió a intentar limpieza destructiva de cachés.

### Límites y estado de cierre

La dirección personal autorizada para recibir el correo de prueba no se usó para crear una cuenta. La app exige aceptación explícita de términos y política antes del registro; no se aceptaron términos en nombre del usuario. La autenticación Firebase de Cliente aún no está integrada, así que completar un alta en la pantalla actual probaría el proveedor propio del API, no el flujo Firebase solicitado.

Al terminar esta revalidación, C y D informan 0 MB libres. Las modificaciones de código y pruebas enumeradas en los suplementos locales previos siguen sin publicarse; no se desplegó código a producción. La Fase 2 permanece abierta por Firebase Auth cliente/backend, matriz Firestore autenticada, revisión de privacidad integral y flujo visual completo.


### Casos adicionales del simulador Firestore — 1 de diciembre de 2026

Se completaron tres simulaciones de lectura `get` sobre la ruta ficticia `users/qa-audit-canary`; no se crearon ni leyeron documentos reales:

- Autenticado como `qa-audit-canary`, con `email_verified=true`: **permitido**.
- Autenticado con UID distinto (`otro-uid`) y correo verificado: **denegado**.
- UID propietario con `email_verified=false`: **denegado**.

Esto valida las guardas de propietario y correo verificado para `get`. No cubre `create/update/delete/list`, autenticación real Firebase, ni compatibilidad del contrato cliente/backend; la matriz Firestore sigue abierta.


## Revalidación de fase 2 — 2 de diciembre de 2026

### Estado de Railway QA

Railway `glowapp-qa-audit/qa-isolated` mantiene sin trabajo pendiente los servicios `glowapp-api-qa`, `glow-client-qa`, Redis y `postgres-18-ssl` en línea; queda un servicio PostgreSQL adicional apagado. El health check de API respondió HTTP 200, `env=staging`, commit servido `8372f8e4bde2817d9e9b5d3bf4db284b17e029bb`, PostgreSQL disponible y sin fallback de memoria ni datos fabricados. La página web QA respondió HTTP 200.

### Pruebas locales de autenticación y OTP

En el checkout local se ejecutaron cinco suites dirigidas de backend: `authLoginEnumeration.test.js`, `passwordReset.flow.test.js`, `passwordResetRateLimiter.test.js`, `otpRateLimiter.test.js` y `adminAuth.test.js`. Resultado: **5 suites y 42 pruebas aprobadas**. El proceso recibió un `JWT_SECRET` sintético solo en su entorno temporal; no se guardó en archivos ni se desplegó. Estas pruebas validan el código del checkout, no el commit servido por Railway: los cambios locales relacionados siguen sin publicarse.

### Bloqueo del emulador Firestore

La Firebase CLI global está instalada y `firebase --version` respondió `15.34.1`. `firebase emulators:exec` no inició porque el único Java detectado es JDK 17 y esa CLI exige Java 21; invocar directamente el JAR Firestore cacheado confirmó que fue compilado para clase Java 65 (Java 21). No se descargó ni instaló otro JDK. En consecuencia, la suite `tools/firestore-client-rules-tests` no se ejecutó localmente. Los cuatro casos del simulador web de Firebase (anónimo denegado, propietario verificado permitido, UID ajeno denegado y correo no verificado denegado) siguen siendo simulaciones remotas, no pruebas del emulador ni solicitudes contra documentos reales.

### Estado y alcance

No se creó cuenta con el correo personal ni se aceptaron términos en nombre del usuario. Firebase Email/Password sigue habilitado en el proyecto, pero la app Cliente no utiliza `FirebaseAuth`; tampoco se ejecutó en esta revalidación el ciclo completo de registro, recuperación, sesión y privacidad en la interfaz. La fase 2 continúa abierta por la integración Auth cliente/backend, el resto de la matriz Firestore, la decisión de producto sobre verificación de correo y las comprobaciones completas de privacidad e interfaz.


## Remediaciones publicadas y CI/QA — 2 de diciembre de 2026

Se integraron en `main` las correcciones seleccionadas de sesión de cliente, controles de autenticación/identidades inactivas, respuesta anti-enumeración y limitación distribuida de recuperación/OTP. Incluyen límites Redis compartidos con falla cerrada fuera de development/test, consumo atómico de OTP, códigos/PIN con generador criptográfico y restauración cliente que valida sesión contra el API. Commit `d3f0248ccd4e36a0681d0570a3ef8444cd8eab52` (`fix(auth): harden QA session and OTP controls`). No se desplegó a Firebase Hosting ni se solicitó publicación de producción.

### Verificación de código

- En el checkout, **42/42 pruebas de cinco suites backend** pasaron: autenticación administrativa, enumeración/login, recuperación OTP y limitadores. El secreto JWT de test fue temporal al proceso.
- GitHub Actions `GlowApp Firebase Deploy`, run [46783346751](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46783346751), concluyó **success** en `Analyze & Tests`, incluidos análisis y tests de `glow_core` y `glow_client`. Builds y despliegues Firebase quedaron omitidos por la configuración del workflow.
- En `Backend CI`, el job **Backend - Sintaxis, pruebas y contrato** concluyó **success**. El workflow global concluyó **failure** en el job separado `Verificacion X-App-Audience`: el endpoint de producción `/api/providers` sin cabecera devolvió HTTP 502 cuando el gate esperaba 400. Una consulta posterior de health de producción también expiró; no se hicieron cambios productivos. Por tanto, ese gate ambiental no confirma ni invalida las pruebas unitarias del código.

### Despliegue aislado

Railway `qa-isolated` completó el despliegue del commit de código; API y cliente quedaron Online, sin trabajo pendiente. Tras el despliegue, el API QA devolvió HTTP 200, `env=staging`, commit `d3f0248ccd4e36a0681d0570a3ef8444cd8eab52`, PostgreSQL disponible y fallback de memoria desactivado; la página cliente devolvió HTTP 200. No se completó inicio de sesión real ni se creó una cuenta.

La fase sigue abierta: Firebase Auth aún no está integrado en el cliente/backend; el emulador Firestore local no se pudo iniciar por falta de JDK 21; y faltan las decisiones/pruebas de verificación de correo, el resto de operaciones/reglas, privacidad integral y recorridos visuales. Las pruebas del simulador remoto de reglas documentadas arriba solo cubren `get` propietario verificado, UID ajeno, correo no verificado y acceso anónimo.


### Simulador remoto — denegación de borrado del perfil — 2 de diciembre de 2026

Se añadió un quinto caso al simulador de reglas activas de Firebase QA: `delete users/qa-audit-canary` con UID propietario y `email_verified=true` fue **rechazado** por la regla `allow delete: if false`. No existía solicitud de borrado a la base real ni se modificaron documentos. La matriz simulada actualmente cubre acceso anónimo, lectura del propietario verificado, UID ajeno, propietario no verificado y borrado denegado. Las operaciones `create/update/list` y el contrato de datos real aún no quedan cubiertos.


### Simulador remoto — intento de create con rol privilegiado — 2 de diciembre de 2026

Se ejecutó una simulación de escritura `create` sobre la ruta ficticia `users/qa-audit-canary`, con UID propietario y correo marcado como verificado, pero con una carga malformada que contenía únicamente `role: "admin"`. El simulador informó **“Se rechazó la operación de escritura simulada”**. No se creó ni modificó ningún documento real. El resultado confirma el rechazo de esta carga inválida; al faltar los demás campos requeridos, no debe interpretarse como una prueba aislada de cada condición de rol. La regla exige el esquema completo del perfil y `role == 'client'`. Las operaciones `create` válida, `update` y `list` siguen pendientes; `list` no aparece entre las operaciones disponibles en este simulador web.


### Deriva entre reglas Firestore del repositorio y las activas en QA — 2 de diciembre de 2026

La auditoría de `main` encontró que `firestore-client.rules` y las reglas activas observadas en el proyecto Firebase QA no son equivalentes. El archivo versionado permite borrar el perfil propio y contiene lecturas de negocio basadas en propietario/participante o claims; la versión remota activa revisada en Firebase Console limita acceso a `users/{uid}`, deniega `list` y `delete`, y aplica denegación por defecto. No se ejecutó una operación contra datos reales.

La diferencia tiene una explicación verificable en configuración: `firebase.client.json` referencia `firestore-client.rules`, pero `apps/glow_client/firebase.json` solo configura Hosting. El workflow `.github/workflows/apps-ci.yml` publica los canales QA y live del cliente mediante Firebase Hosting y el deploy live usa explícitamente `--only hosting`; no hay paso que publique reglas Firestore. Por ello, el estado remoto observado no queda reproducido automáticamente desde la configuración principal de CI y puede divergir del archivo del repo.

La inspección de `apps/glow_client/lib` y `packages/glow_core/lib` no encontró llamadas a `FirebaseFirestore`/ `cloud_firestore`; los flujos de producto revisados usan el API. Esto reduce la dependencia actual del cliente en esas lecturas, pero no valida las reglas ni demuestra que otros consumidores no las usen. El emulador local tampoco estaba disponible: no había listener en `127.0.0.1:8080`, los discos C/D reportaban 0 GB libres y el entorno solo tenía Java 17, mientras el Firestore emulator cacheado requiere Java 21. No se afirma que la suite local de reglas se haya ejecutado.

**Faltante de cierre:** decidir y versionar una única fuente de verdad para reglas del cliente QA; alinear el config/workflow para que el proyecto QA publique explícitamente esas reglas, con una verificación de que el destino sea `glowapp-qa-audit`; después ejecutar la matriz con Firebase Emulator Suite y comprobar que la versión remota corresponde al mismo commit. Mantener este despliegue separado de producción. Hasta esa reconciliación, los resultados del simulador solo describen las reglas remotas que muestra la consola y no las reglas que contiene `main`.


### Auditoría estática red-team de `firestore-client.rules` en main — 2 de diciembre de 2026

Evaluación del archivo versionado únicamente; no representa una prueba de las reglas activas remotas porque se documentó la deriva anterior.

```json
{
  "score": 3,
  "summary": "Las reglas verifican propietario o participantes en las lecturas de negocio y reservan privilegios admin/support a claims de Firebase Auth. El catch-all deniega rutas no declaradas y no se identificó un bypass estático de claims por escribir el perfil. Sin embargo, la edición del perfil no restringe campos ni valida tipos/tamaños; el propietario puede borrar su documento de perfil. La política del archivo tampoco coincide con la versión remota observada.",
  "findings": [
    {
      "check": "The Update Bypass / Type Safety / Storage Abuse",
      "severity": "moderate",
      "issue": "allow update en /users/{userId} solo exige propietario y que roles no cambie. No limita affectedKeys ni valida esquema, tipo o longitud de los demás campos; un cliente puede alterar o añadir cualquier campo de su documento, incluido uid, y almacenar datos arbitrarios dentro del límite general de tamaño de Firestore.",
      "recommendation": "Definir el contrato del perfil y validar keys().hasOnly/hasAll, tipos y límites; mantener uid y roles inmutables para el cliente y permitir cambios solo en una lista explícita de campos editables."
    },
    {
      "check": "Business Logic vs. Rules / destructive profile operations",
      "severity": "moderate",
      "issue": "allow delete permite al propietario borrar directamente users/{userId}. Esto no borra por sí solo la identidad Firebase ni la cuenta del API; si se usa, puede dejar un perfil incompleto entre sistemas. No se encontró uso actual de Firestore SDK en glow_client/glow_core, por lo que el riesgo operativo de esta ruta no quedó reproducido.",
      "recommendation": "Denegar borrado directo del perfil y exigir el flujo de eliminación coordinado por backend/Admin SDK, salvo que producto defina y pruebe explícitamente otro contrato."
    },
    {
      "check": "Active deployment parity",
      "severity": "moderate",
      "issue": "El archivo versionado permite comportamientos distintos a las reglas QA observadas y el pipeline del cliente solo despliega Hosting. Una futura publicación de reglas desde este archivo podría cambiar lecturas y habilitar el borrado del perfil respecto de la política remota comprobada.",
      "recommendation": "Resolver la fuente oficial, probarla con Emulator Suite y añadir un paso de despliegue QA con validación explícita del project ID; mantener producción fuera de ese flujo."
    }
  ]
}
```

El puntaje 3 corresponde a evaluación estática del archivo versionado y a los riesgos de deriva; no significa que se haya probado una lectura cruzada en la versión remota ni una vulnerabilidad activa en producción. Los campos de ownership en reservas, conversaciones, billetera, tickets y otras colecciones se comparan contra datos del documento; su integridad depende de que los escritores Admin/backend asignen esos campos de forma confiable, ya que Admin SDK no está sujeto a estas reglas.


### Revalidación consolidada de pruebas locales — 1 de diciembre de 2026 (hora Colombia)

Se ejecutaron pruebas aisladas sin desplegar cambios ni escribir en Firebase/producción:

- **Firestore Emulator:** 16/16 aprobadas: 11 casos contra `firestore-client.rules` (SHA-256 `C657B7F78C66AAAF1F4342E6ECC3F1C53324B043BC29C83483486B30A4DCEE11`) y 5 contra `firestore-client-qa.rules` (SHA-256 `D8871A053F50A54664B04AF438F17AD6D8FDF3AF056B171DFC81C3848075D6DF`). Se usó Temurin JDK 21 y el proyecto demo `demo-glowapp-audit`; ningún test tocó una base remota. Los dos contratos son distintos y estos resultados no demuestran paridad remota.
- **Flutter cliente/core:** 22/22 aprobadas: 5 de restauración/timeout en `glow_core` y 17 de autenticación, sesión, caché y privacidad de OTP en `glow_client`.
- **Backend auth/OTP:** 51/51 aprobadas en 7 suites dirigidas (enumeración, recuperación, límites OTP, sesión/admin y política demo). Se suministró un `JWT_SECRET` sintético únicamente al proceso de test; no se guardó ni desplegó.
- **Privacidad:** `consentService` aprobó 20/20; retención, eliminación de consentimiento y `deleteAccount` aprobaron sus suites. En la revisión del 2 de diciembre se reparó el sandbox que impedía cargar las dos suites de supresión; véase la revalidación más reciente, 25/25 casos. `/api/consent/export` exporta categorías biométricas, no todos los datos de la cuenta; no hay evidencia de exportación/supresión coordinada por todos los subsistemas.

La integración Firebase Auth cliente/API sigue pendiente y no se cambió en esta ejecución. F2-03 requiere decisión de producto sobre la verificación de correo. No se creó una cuenta con la dirección personal autorizada ni se aceptaron términos por el usuario. La fase 2 permanece abierta por integración de Auth, reconciliación/despliegue QA de reglas, exportación/supresión integral y recorridos visuales.


### Corrección de perfil y reejecución Firestore Emulator — 1 de diciembre de 2026 (hora Colombia)

La revisión red-team de `firestore-client.rules` detectó edición arbitraria y borrado directo de perfiles. Se corrigió el archivo principal y el archivo QA: el propietario debe tener `email_verified == true`; el documento debe respetar el esquema cerrado del perfil cliente (`uid`, `email`, `displayName`, `role`, `phone`, `createdAt`, `updatedAt`); UID/correo/rol/fecha de creación quedan inmutables; `create` exige email ligado al token y timestamps de servidor; `update` solo puede cambiar `displayName`/`phone` con `updatedAt` de servidor; el borrado directo queda denegado. El cliente actual no tiene llamadas Firestore, por lo que no hay flujos de producto que dependan hoy de esas escrituras.

Con Temurin JDK 21 y `demo-glowapp-audit`, el emulador aprobó **17/17 pruebas** (12 del archivo principal y 5 del QA), incluyendo propietario verificado permitido, correo no verificado denegado, esquema/campos inmutables y borrado denegado, además de las colecciones de negocio. SHA-256 actual: `firestore-client.rules` = `64C5600F12B61EC2C0B3BF7DC4AFA7F86DB3D9D70350ECB73FAE247C35B82B8E`; `firestore-client-qa.rules` = `550F7E3C38F4BD2A43B280E3C8D3B08DC091C9906AB5CF32FE5C321A9643DB32`.

Esto remedia el hallazgo en los archivos versionados, pero **no publica reglas** ni acredita paridad remota. Firebase Console/CI aún requieren una fuente de verdad y un deploy de QA confirmado por `glowapp-qa-audit`; no se desplegaron reglas a QA o producción en esta ejecución.


### Revisión visual web QA — 2 de diciembre de 2026

Se inspeccionaron en navegador QA las rutas #/auth/login y #/auth/register, con viewport móvil aproximado de 525×807. La pantalla de acceso muestra campos de correo/contraseña, recuperación, entrada, Google y términos; un envío vacío muestra la validación correspondiente. Registro muestra nombre, correo, contraseña, teléfono, código de invitación opcional, aceptación de términos y privacidad. El envío vacío mantuvo el formulario sin crear una identidad; se comprobó que exige aceptar términos, sin marcar ni aceptar esa casilla. La consola de esas pantallas no registró errores ni advertencias.

**Cobertura parcial:** no se completó autenticación real, alta/confirmación de correo, recuperación por email, navegación post-login, QA desktop/tablet, ni flujo integral de privacidad. La ruta #/home apareció como página caída en una pestaña previa y queda pendiente reproducirla/diagnosticarla; el formulario de login cargó sin error en #/auth/login. No se usó la cuenta personal ni se transmitieron credenciales.

### Revalidación de privacidad y carga principal QA — 2 de diciembre de 2026

Cinco suites dirigidas de backend se ejecutaron con `JWT_SECRET` sintético temporal limitado al proceso: `deleteAccount.test.js`, `biometricConsent.unified.test.js`, `retentionJobT111.test.js`, `consentDeleteT111.test.js` y `consentService.test.js`. Resultado: **5 suites y 43/43 pruebas aprobadas**. Estas son pruebas unitarias/mock; no ejecutan supresión ni retención sobre datos QA/producción.

Corrección de la nota histórica del 1 de diciembre: las pruebas de borrado biométrico sí podían ejecutarse sin dependencias externas; el sandbox necesitaba permitir `node:crypto`, los stubs de configuración/DB y la respuesta `to_regclass` que usa el servicio actual. Tras completar esos stubs, se revalidaron directamente con Node: `deleteBiometricDataRealDeletion.test.js` **11/11** y `deleteBiometricDataHttpStatus.test.js` **14/14**. Las suites cargan las rutas y servicios reales en VM, pero usan un pool falso: no representan un borrado real de datos en QA/producción. No se modificó el servicio productivo.

Los fakes ahora responden a la comprobación `SELECT to_regclass($1)` con las tablas de las migraciones y ejercitan 8 sentencias `DELETE`, respuesta HTTP 200 solo con `deleted=true`/filas afectadas, y HTTP 500 ante error simulado. Cada runner se reejecutó individualmente y terminó con código de salida 0. Los cambios se limitan a los arneses `backend/tests/deleteBiometricDataRealDeletion.test.js` y `backend/tests/deleteBiometricDataHttpStatus.test.js`.

La revisión de rutas confirmó que `GET /api/consent/export` cubre solo consentimiento y datos biométricos (perfiles, diagnósticos, biometría, historial y auditoría biométrica). No existe endpoint general de exportación de la cuenta. `DELETE /api/auth/delete-account` elimina datos biométricos y anonimiza/desactiva el usuario, pero no acredita por sí mismo supresión de todas las demás categorías personales o de datos retenidos por obligación legal. Este punto sigue pendiente de inventario y definición de retención/exportación integral; las pruebas anteriores no se presentan como evidencia de ese alcance.

La ruta `#/home` se abrió en una pestaña QA nueva y renderizó el mapa/interfaz principal; no se reprodujo el crash de la pestaña previa. La primera carga mostró un aviso transitorio “No se pudo conectar”, que desapareció al reintentar. El paquete web contiene el host `glowapp-api-qa-qa-isolated.up.railway.app`; `GET /api/health` respondió HTTP 200 con `env=staging`, Postgres disponible, fallback de memoria desactivado y commit `b77df442`. Una consulta anónima con `Origin` QA y `X-App-Audience: client` a `GET /api/providers` respondió HTTP 200, `success=true`, CORS permitió el origen QA y el catálogo devolvió **0 prestadores**. Por tanto, el estado que queda reproducido es la interfaz sin resultados por catálogo QA vacío; el aviso de conectividad no persistió. Consola de navegador en login, registro e inicio: sin errores ni advertencias capturados.

`firebase --version` devolvió 15.34.1, pero `firebase login:list` indicó que no hay cuentas autorizadas en este entorno. Las reglas `firestore-client-qa.rules` tienen config explícita en `firebase.client.qa.json` y suite de emulador documentada (5/5); no se publicaron en este turno. Firebase Auth cliente/backend sigue sin integrarse, y la exportación/borrado integral de cuenta no se probó contra una identidad QA real. Fase 2 continúa abierta.

### Reejecución Firestore Emulator en este checkout — 2 de diciembre de 2026

Con Temurin JRE 21.0.13.1 oficial de Adoptium y proyecto demo local `demo-glowapp-audit`, `npm run test:emulator` ejecutó **17/17 pruebas aprobadas**: 12 para `firestore-client.rules` y 5 para `firestore-client-qa.rules`. El emulador operó en `127.0.0.1`; no se conectó al proyecto Firebase QA ni se modificaron datos remotos. Para reparar `node_modules` incompleto se restauraron artefactos publicados de Firebase desde npm únicamente dentro de dependencias ignoradas; no se modificaron `package.json` ni lockfiles.

### Revalidaciones Flutter de recuperación/Auth — 2 de diciembre de 2026

- `apps/glow_client/test/forgot_password_otp_privacy_test.dart`: **1/1 aprobado**; la UI no muestra ni autocompleta el OTP devuelto por la API.
- `packages/glow_core/test/password_recovery_timeout_test.dart`: **1/1 aprobado**; las peticiones de recuperación tienen tiempo máximo.
- `apps/glow_client/test/auth_gate_test.dart`: se reejecutó el 2 de diciembre con `flutter test --no-pub --no-track-widget-creation`; **6/6 aprobados**.
- `apps/glow_client/test/login_build_test.dart`: misma configuración; **1/1 aprobado**.

El resultado histórico de 22/22 pruebas Flutter registrado arriba corresponde a una revalidación anterior. Las cuatro rutas de prueba detalladas en este apartado cuentan ahora con evidencia aprobada actual. Para Firestore Emulator se intentó de nuevo `npm run test:emulator` desde `tools/firestore-client-rules-tests`, pero Firebase CLI no inició porque el Java disponible es 17 y esta versión exige Java 21; no se ejecutaron aserciones. La última reejecución válida continúa siendo la de 17/17 del apartado anterior con Temurin JRE 21.


### Revisión del puente de identidad y cierre operativo — 2 de diciembre de 2026

Se inspeccionaron `usuarios`, `AuthService`, `authController.login` y `authMiddleware`. El modelo actual usa `usuarios.id` numérico como identidad de negocio, además de `rol`, tenant y memberships; el cliente conserva el JWT emitido por la API, y el backend valida ese JWT, consulta revocación en Redis y resuelve `id` con `app_usuario_identidad`. Aunque `firebase_auth` está declarado, no hay llamadas `FirebaseAuth`, `verifyIdToken` ni endpoint de intercambio Firebase UID → identidad API. Integrar Firebase Auth requiere un enlace persistente y único entre UID verificado y usuario existente/nuevo, resolver alta/migración sin colisión por correo, conservar consentimiento, rol/tenant/memberships, y definir cierre/revocación de ambas sesiones. Cambiar solo el cliente o aceptar cualquier UID/correo sin enlace verificado no es un puente seguro. No se hicieron cambios funcionales en esta revisión.

El checkout apunta a `origin/main` en `b77df442`. Reconsulta de Railway al cierre: en `qa-isolated`, `glow-client-qa` y `glowapp-api-qa` figuran `SUCCESS`, sin cambios pendientes; `/api/health` respondió HTTP 200 con Postgres disponible, `memoryFallbackAllowed=false`, `servingFabricatedData=false`, commit `b77df442` y 81 migraciones registradas. `GET /api/providers` devolvió HTTP 200 con `success=true` y `count=0`, por lo que sigue faltando poblar el catálogo de pruebas. En producción, Railway muestra `glowapp-api` `CRASHED`; `glowapp-client`, `glowapp-provider` y el servicio `Postgres` también figuran `FAILED`. No se autorizó rollback y no se publicó este informe ni se empujaron cambios a `main`, para evitar iniciar otro despliegue productivo mientras persiste el incidente. El informe queda como modificación local pendiente.

Revalidación adicional: `auth_gate_test.dart` pasó **6/6** y `login_build_test.dart` **1/1**, con `flutter test --no-pub --no-track-widget-creation`; junto con las pruebas de recuperación anteriores, las cuatro suites Flutter enumeradas en este informe están aprobadas. El intento de navegador automatizado no obtuvo respuesta del app-server en esta sesión. No se hizo la prueba black-box de 6+ solicitudes a `forgot-password`: el limitador real comparte contadores Redis por IP/cuenta (5 por cada ventana de 10 minutos), y la IP de esta sesión podría afectar a otros usuarios de QA. Se mantiene para una IP/entorno de prueba dedicado.

También se revalidaron `authLoginEnumeration.test.js`, `loginSecurityPolicy.test.js` y `adminAuth.test.js` (**3 suites, 25/25**), y `passwordReset.flow.test.js` (**1 suite, 8/8**), con `JWT_SECRET` sintético solo en el proceso Jest. Los mocks verifican igualdad de respuesta para cuenta válida/inexistente, fallos Redis/correo y consumo OTP; no acreditan comportamiento remoto de Railway ni rate limiting Redis compartido.

Las suites `passwordResetRateLimiter.test.js` y `otpRateLimiter.test.js` también pasaron (**2 suites, 12/12**), validando contadores atómicos por IP/cuenta, claves sin PII, bloqueo al superar el umbral, y rechazo cerrado ante Redis caído o con error. Es evidencia unitaria con Redis simulado, no una comprobación de configuración efectiva ni de límites en Railway QA.

Comprobaciones black-box adicionales, solo con solicitudes anónimas/no mutantes al API QA: `POST /api/auth/oauth` sin datos respondió **403** (el endpoint OAuth de prueba está deshabilitado efectivamente); `GET /api/auth/session` sin token **401**; Google y Facebook sin token **400**; y refresh admin con token inválido **401**. Railway lista `ALLOW_MOCK_AUTH`, `ALLOW_DEMO_AUTH` y `NODE_ENV` en `glowapp-api-qa`, pero la conexión oculta sus valores; el **403** del endpoint mock confirma por comportamiento que el atajo OAuth no está activo en el deployment actual. Estas respuestas no prueban un token válido asociado a un usuario inactivo: los flujos Google/Facebook y refresh solo están cubiertos localmente con mocks para ese caso, y la comprobación remota con identidad inactiva sigue pendiente.

Corrección local F2-10: se centralizó `isMockOAuthEnabled` en `loginSecurityPolicy`; los tokens ficticios de `/api/auth/oauth`, Google y Facebook quedan permitidos solo con `NODE_ENV=test` o con `NODE_ENV=development` y opt-in explícito. En `staging` y `production`, `ALLOW_MOCK_AUTH=true` ya no habilita identidad sintética. Las regresiones de `loginSecurityPolicy.test.js`, `authLoginEnumeration.test.js`, `googleXpBienvenida.test.js` y `facebookAuthUnit.test.js` pasaron (**4 suites, 18/18**). Esta corrección está únicamente en los archivos locales del checkout y requiere despliegue QA independiente para validar el comportamiento nuevo; no se publicó en `main` debido al estado fallido de producción.

**Pendientes para cerrar fase 2:** (1) restablecer/verificar producción y acordar una ventana segura antes de publicar cambios a `main`; (2) diseñar e implementar el intercambio Firebase Auth↔API y probarlo en `qa-isolated` con migración de cuentas/roles/tenants y revocación; (3) autorizar Firebase CLI en el entorno de trabajo, desplegar solo `firestore-client-qa.rules` a `glowapp-qa-audit` y leer las reglas activas para comprobar paridad; (4) completar exportación y supresión integral en los subsistemas de la cuenta; (5) completar email verification, navegación con sesión QA y revisión visual de privacidad/desktop/tablet; (6) poblar y probar el catálogo QA vacío.

### Revalidación y corrección local de política OAuth QA — 2 de diciembre de 2026

Se endureció localmente la aceptación de identidades OAuth sintéticas: solo se permite con `NODE_ENV=test` o con `NODE_ENV=development` y `ALLOW_MOCK_AUTH=true`; activar `ALLOW_MOCK_AUTH` por sí solo en `staging`/`production` ya no habilita identidades simuladas. La regresión de política, enumeración, Google y Facebook pasó **4 suites, 18/18 pruebas** usando `JWT_SECRET` sintético únicamente durante el proceso Jest. No se modificaron datos remotos.

La reconsulta de Railway confirmó que `glowapp-api-qa` sigue conectado a la rama `main`; desplegar la corrección local requiere publicar un commit y dispararía el flujo asociado a esa rama. Debido a que en `glowapp/production` el API aparece `CRASHED` y el cliente, provider y Postgres aparecen `FAILED`, la corrección queda sin publicar. El entorno `glowapp-qa-audit/qa-isolated` permanece sin despliegues o cambios pendientes y muestra cliente/API/Redis/Postgres principal en línea. Su servicio Postgres adicional `Postgres` no tiene deployment y está offline; el API usa el servicio `postgres-18-ssl` según su health check.

Verificación black-box de solo lectura: `GET /api/health` devuelve estado `OK`, `env=staging`, commit `b77df442`, `pgAvailable=true`, `servingFabricatedData=false`, `memoryFallbackAllowed=false` y 81 migraciones registradas. `GET /api/providers` devuelve `success=true` y `count=0`: el catálogo QA sigue vacío. `firebase login:list` en este checkout indica que no hay cuenta Firebase CLI autorizada; por eso no se publicaron reglas ni se afirma paridad remota. El navegador disponible en esta sesión no tenía abierta una sesión Firebase autenticada.

Se intentó `npx -y firebase-tools@15.34.1 login --reauth`; el CLI no pudo conectar con `https://auth.firebase.tools/attest` y terminó antes de iniciar OAuth. No se obtuvo sesión ni se cambió configuración Firebase. La consulta de diagnóstico de Railway para los últimos deployments fallidos de API, cliente, provider y Postgres devolvió `diagnosis=null`; no se atribuye una causa raíz sin logs/evidencia adicional.

El OAuth de prueba directo ya respondió 403 en QA antes de esta corrección; los cambios presentes solo en el checkout todavía requieren despliegue aislado y revalidación de las rutas. Fase 2 permanece abierta por los pendientes de integración Firebase Auth/API, reglas remotas, flujos de cuenta y catálogo QA descritos arriba.

### Despliegue QA aislado y regresión OAuth — 2 de diciembre de 2026

Para verificar F2-10 sin desplegar `main`, se publicó la rama `qa/phase2-oauth-hardening-20261202` (commit `69d629ac17f75f7401e660e619b9709408c8f806`) y se cambió únicamente el origen de `glowapp-api-qa` en Railway `glowapp-qa-audit/qa-isolated`. Deployment `68e3df76-f1f4-4ddd-8e7f-03752c7f91d8` terminó en **SUCCESS**. La configuración de producción quedó intacta; Railway sigue mostrando API `CRASHED`, cliente/provider/Postgres `FAILED`.

Verificación HTTP posterior al despliegue: `/api/health` devolvió **200**, `env=staging`, el commit indicado, Postgres disponible, sin fallback de memoria ni datos fabricados, y 81 migraciones. `/api/auth/oauth` sin cuerpo devolvió **403**; `/api/auth/google` con token sintético de regresión devolvió **401**; `/api/auth/facebook` devolvió **501** porque el proveedor no está configurado. Ninguna ruta emitió sesión ni se creó una cuenta. Facebook 501 acredita que no se aceptó el token, no una validación contra Graph.

Las solicitudes se hicieron con PowerShell y validación TLS del sistema. El primer intento equivalente con Node no se usó como evidencia porque la cadena CA local falló. El branch remoto permanece para QA; no se fusionó a `main` ni se desplegó a producción.

### Paridad de reglas Firestore QA — 2 de diciembre de 2026

Inspección de solo lectura en Firebase Console, proyecto `glowapp-qa-audit`, base `(default)`: la versión activa restringe `get/create/update` de `/users/{uid}` al propietario autenticado **y con correo verificado**, rechaza `list` y `delete`, y deniega toda lectura/escritura en colecciones no declaradas. El modelo aceptado contiene únicamente `uid`, `email`, `displayName`, `role='client'`, `phone`, `createdAt` y `updatedAt`, con longitudes y tipos acotados.

Se alineó `firestore-client-qa.rules` a la condición remota de correo verificado, que antes no estaba aplicada uniformemente a lectura, alta y edición. La suite QA ya incluye rechazos para perfil de correo no verificado, pero no pudo reejecutarse en este checkout: Firebase CLI 15.37.0 requiere JDK 21 y aquí solo está disponible Java 17. No se publicaron reglas; Firebase CLI tampoco tiene una sesión autorizada y el intento OAuth previo falló al conectar con `auth.firebase.tools/attest`. La regla remota permanece intacta; el cambio local requiere suite de emulador con JDK 21 y deploy autenticado para establecer paridad verificable.

Fase 2 sigue abierta. La integración Firebase Auth↔API no existe aún en cliente/backend y requiere acordar enlace de UID a identidad de negocio; no se hizo una alta con el correo personal disponible. Continúan pendientes las pruebas autenticadas de recuperación/verificación de correo y navegación, catálogo QA con cero proveedores, validación de exportación/supresión integral y pruebas de sesión/revocación en dos dispositivos. Producción sigue reportada degradada, por lo que los cambios permanecen en el branch QA y no se promovieron a `main`.

### Continuación QA aislado — 2 de diciembre de 2026 (hora Colombia)

**Corrección de la evidencia de cuenta QA:** luego de la nota anterior se autorizó crear/verificar una identidad de prueba únicamente en `glowapp-qa-audit`. Firebase Auth confirmó el correo mediante el enlace entregado a su buzón. Esto demuestra que el proveedor Email/Password, el envío de verificación y la verificación de correo operan en el proyecto QA. La creación se hizo mediante Firebase Auth REST, no desde el formulario Flutter; por ello no acredita el recorrido de alta/login del cliente ni una identidad vinculada a `usuarios.id` o a un tenant del API. No se registran aquí correo, contraseña, tokens ni UID.

**Despliegue CSP del cliente:** se corrigió `apps/glow_client/nginx.conf` para permitir en `connect-src` el endpoint API de `qa-isolated` (y los endpoints ya definidos de staging/producción), además de las descargas GStatic/Fonts requeridas por Flutter Web. El cliente QA desplegó el commit `eb76351f` en Railway con resultado SUCCESS; API, cliente, Redis y Postgres principal de QA aparecieron Online. La revisión HTTP posterior comprobó raíz, `flutter_bootstrap.js` y `main.dart.js` con respuesta 200. Desde el origen del cliente QA, `GET /api/providers` con `X-App-Audience: client` y versión declaró CORS correcto y devolvió 200 con `count=0`; el preflight respondió 204 permitiendo los encabezados solicitados.

**Resultado visual no resuelto:** después del redeploy y recarga, la interfaz todavía mostró “No se pudo conectar”. Así, la CSP era incompleta y su corrección está desplegada, pero no basta para cerrar el fallo visual. La respuesta HTTP del catálogo anónimo sí fue válida, aunque sin prestadores; falta capturar la solicitud que falla desde la aplicación y establecer su causa antes de considerar aprobado el recorrido. El catálogo QA está vacío.

En una recarga posterior en el navegador del usuario, la ruta `#/home` sí renderizó la interfaz y abrió la guía inicial. DevTools mostró violaciones CSP repetidas al intentar descargar `https://tile.openstreetmap.org/{z}/{x}/{y}.png`; ese dominio de teselas estaba ausente de `connect-src` y el cliente reportaba miles de fetch fallidos. Se añadió el host exacto `https://tile.openstreetmap.org` a la CSP en `nginx.conf`. La nueva corrección está preparada en la rama QA, pendiente de despliegue y revalidación visual; por ello el hallazgo de mapa/red no se considera cerrado todavía. La consola también mostró fallos de medios remotos del proveedor por la CSP del sitio de medios (MIME/URL safety); no se habilitó un dominio adicional de medios, pues es un flujo distinto y no se identificó aún una fuente QA confiable.

**Limitaciones y pendientes actualizados:** Firebase CLI/emulador no se ejecutó porque el entorno solo ofrece Java 17 y Firebase CLI 15.37 requiere JDK 21; el espacio libre actual en C: y D: es insuficiente para instalar/descomprimir otro JDK. No se desplegaron reglas Firestore en esta continuación. Tampoco se ejecutó el flujo Flutter autenticado, reset de contraseña, navegación con sesión, sesión/revocación entre dispositivos, ni exportación/supresión integral sobre datos QA. El API sigue usando JWT propio y no valida Firebase ID tokens ni enlaza UID Firebase con identidad/tenant de negocio; migrar ese contrato requiere implementar y probar una integración explícita. No se modificó producción.

**Estado:** Fase 2 abierta. Aprobado en este tramo: Email/Password + email verificado en Firebase QA, health/API QA, CORS/preflight, carga HTTP de recursos Flutter y despliegue de la CSP corregida. Parcial: recorrido de catálogo, porque API responde pero con cero registros y el banner cliente persiste. Pendiente: diagnóstico de esa llamada de cliente; Auth cliente↔API; reglas remotas y suite del emulador; navegación autenticada y recuperación; supresión/exportación integral; catálogo de prueba y pruebas de sesión/revocación.

### Revalidación de mapas web tras CSP OSM — 2 de diciembre de 2026

Se desplegó en `qa-isolated` el commit `267bf61b56795cb27662113a53572e6560939567` (`fix(client): allow OpenStreetMap tiles in QA CSP`). Railway reportó **SUCCESS** para el cliente (`4ff908dc-6bc7-47b0-aeb6-44437ea0b1bb`) y para el API (`3887246f-20eb-421a-8736-e93692ca7a57`); ambos servicios están Online y no quedó trabajo pendiente. Solo se alteró el servicio QA. La causa reproducida era que Flutter solicitaba las teselas `tile.openstreetmap.org` mediante fetch y CSP las rechazaba en `connect-src`; se añadió ese origen exacto.

Comprobación posterior al despliegue: `HEAD /` del cliente respondió **200** y la cabecera CSP activa contiene tanto el host OSM como el API QA. `HEAD https://tile.openstreetmap.org/0/0/0.png` respondió **200 image/png**. La revalidación visual de `#/home` mostró el mapa con teselas cargadas; al cerrar la guía inicial, no apareció el banner “No se pudo conectar”. Se cierra el hallazgo visual de CSP/API/mapa de esta ruta. `GET /api/providers` continúa devolviendo **0 prestadores**, por lo que no se validaron marcadores/tarjetas ni datos de catálogo.

La CSP global ahora permite el host público de teselas OSM en todos los targets definidos por esta configuración cuando se despliegue allí; en esta tarea solo se publicó QA. No se cambió ni desplegó producción.

**Estado de Fase 2 actualizado:** la subprueba de carga visual del inicio/mapa QA queda **APROBADA**. La Fase 2 sigue **ABIERTA**, no porcentualmente cerrada, por integración de Firebase Auth con el API/identidad de negocio, navegación autenticada y recuperación de cuenta desde el cliente, verificación remota y suite de reglas Firestore, catálogo QA con datos, sesiones/revocación y exportación/supresión integral.

### Continuación de verificación remota Firestore — 2 de diciembre de 2026

Se revisó la base `(default)` del proyecto `glowapp-qa-audit` en Firebase Console. El editor muestra las reglas con `isVerifiedOwner(uid)` aplicado a `get/create/update`, `list` y `delete` denegados, y regla catch-all de denegación. El modelo remoto coincide semánticamente con `firestore-client-qa.rules` del branch de auditoría (`qa/phase2-oauth-hardening-20261202`): perfil limitado a `uid`, `email`, `displayName`, `role`, `phone`, `createdAt` y `updatedAt`, y correo verificado requerido. El archivo `firebase.client.qa.json` apunta explícitamente a ese archivo de reglas.

En el simulador visible de Firebase Console se ejecutó `get /users/qa-audit-simulator` sin contexto autenticado y la consola reportó **“Se rechazó la operación de lectura simulada”**, resultado esperado por la política. Al activar el contexto autenticado, la consola expone campos para UID, correo y claim `email_verified`; sin embargo, no se completaron casos autenticados porque la ventana quedó minimizada y la automatización ya no pudo operarla. No se creó ni escribió ningún documento remoto.

**Faltante de cierre:** no se pudo demostrar que la regla activa corresponda al commit actual ni ejecutar la matriz completa contra Firebase Emulator Suite/usuario autenticado en esta máquina (Firebase CLI sin sesión local previa y limitaciones Java/espacio ya registradas). Por ello F2-Firestore permanece **PARCIAL/ABIERTO**; el rechazo anónimo queda como evidencia aprobada, pero no se afirma paridad de hash ni aprobación de autorización autenticada. Próximo paso técnico: habilitar Firebase CLI en el entorno QA, desplegar únicamente `firestore-client-qa.rules` al proyecto `glowapp-qa-audit`, verificar la publicación activa y correr la suite Emulator con claims de usuario verificado y no verificado, dueño y UID ajeno.

### Matriz local de reglas Firestore QA — 2 de diciembre de 2026

Se habilitó temporalmente Microsoft OpenJDK 21.0.13.1 desde un ZIP descargado al disco D:; el SHA-256 se verificó contra el archivo oficial de sumas de Microsoft. `JAVA_HOME` y `PATH` se fijaron solo en el proceso de prueba; no se modificó la instalación global ni se usó C: para instalar el JDK.

La suite `tools/firestore-client-rules-tests` corrió contra Firestore Emulator local con proyecto demo (`demo-glowapp-audit`), sin credenciales ni conexión a Firestore remoto. Resultado: **17/17 pruebas aprobadas**, incluyendo los casos de reglas del cliente QA (propietario verificado puede crear/leer/editar campos permitidos; propietario distinto, anónimo y correo no verificado rechazados; esquema/UID/correo/rol/campos adicionales restringidos; sin listado ni borrado; y colecciones no declaradas denegadas). Las líneas `PERMISSION_DENIED` de consola corresponden a las aserciones negativas esperadas; el proceso finalizó con código 0.

Esto cierra la limitación anterior de Java/espacio para la matriz **local**. No equivale a publicar reglas ni demuestra por sí mismo que las reglas activas remotas sean idénticas byte a byte al archivo probado. La matriz remota positiva y la paridad de publicación quedan abiertas hasta completar autenticación de Firebase CLI/publicación QA y una verificación posterior del estado activo. No hubo escrituras ni cambios en la base remota ni en producción.

### Regresiones auth y smoke QA de solo lectura — 2 de diciembre de 2026

En el checkout actual se ejecutaron cinco suites backend: `authLoginEnumeration.test.js`, `loginSecurityPolicy.test.js`, `adminAuth.test.js`, `otpRateLimiter.test.js` y `passwordResetRateLimiter.test.js`. Resultado: **5 suites, 39/39 pruebas aprobadas**. Cubren respuesta pública uniforme para correo inexistente/cuenta desactivada, rechazo de bypass demo/OAuth en staging, rechazos de identidad admin inactiva, límites OTP y fail-closed. Son pruebas unitarias con dependencias simuladas; el log indicó Redis no configurado localmente, por lo que no se cuentan como verificación de límites en QA remoto ni como prueba de endpoints con sesión real.

Smoke HTTP de solo lectura en `qa-isolated`: `/api/health` respondió `status=OK`, `env=staging`, commit `b38a4d723b748c90d4214aa60bf84e0937422991`; `/api/providers` respondió 200 con `count=0`; el cliente respondió HEAD 200 y su CSP contiene el origen API QA y `tile.openstreetmap.org`. Se hizo además `GET /api/auth/session` sin token y QA respondió **401**. No se enviaron credenciales ni se consumieron límites compartidos. El catálogo continúa sin datos de prueba.

### Estado del entorno Railway QA — 2 de diciembre de 2026

La inspección de Railway confirmó que `qa-isolated` no tiene cambios staged; `glow-client-qa` y `glowapp-api-qa` usan `qa/phase2-oauth-hardening-20261202` y su último deployment figura `SUCCESS`. En las variables declaradas del API aparecen `FIREBASE_PROJECT_ID` y `FIREBASE_SERVICE_ACCOUNT`; se verificó únicamente la presencia de esos nombres, no sus valores ni la validez criptográfica de la clave. Esto confirma configuración declarada en QA, no el uso funcional de Firebase Auth por la app/API.

Revisión adicional de variables Railway (sin leer valores): en el API QA aparecen declaradas `FIREBASE_PROJECT_ID` y `FIREBASE_SERVICE_ACCOUNT`; en el cliente QA, `FIREBASE_PROJECT_ID`, `FIREBASE_EMAIL_AUTH_ENABLED`, `FIREBASE_CLIENT_AUTH_ENABLED` y `FIREBASE_CLIENT_AUTH_API_URL`. El conector OAuth devolvió solo nombres y marcó valores como redactados; por ello no se concluye que las banderas estén activas ni que los valores coincidan con `glowapp-qa-audit`. El código actual no consume las dos banderas de autenticación, así que su presencia no significa que el flujo Firebase Auth esté implementado.

### Revalidación de privacidad y supresión biométrica — 2 de diciembre de 2026

La ejecución de cuatro suites focalizadas encontró una omisión real en el consentimiento publicado: el modelo `BIOMETRIC_FINGERPRINT.notUsedFor` declaraba que la huella no identifica a la persona, no se usa para reconocimiento facial y no se comparte con encargados, pero `buildBiometricConsentTerms()` no incluía esa declaración en el texto visible. Se añadió al párrafo de huella. También se corrigieron aserciones de pruebas para reconocer tildes y flexión gramatical ya usadas por el aviso (`transferencias internacionales`, `no cobrarla`) y se completaron mocks/fixtures incompletos de `adminMiddleware`, autorización explícita y hash documental; la regla del endpoint que marca como desactualizado un consentimiento sin evidencia se mantuvo intacta.

Reejecución: `consentDeleteT111.test.js`, `consentMiddleware.test.js`, `consentVersionYF1b.test.js` y `consentStateYF1f.test.js`: **4 suites, 24/24 pruebas aprobadas**. Esta evidencia es local y focalizada; no sustituye la auditoría de exportación/supresión de todos los subsistemas ni pruebas dinámicas sobre una cuenta QA.

### Revalidación de supresión de cuenta y aviso QA — 2 de diciembre de 2026

La suite ampliada de privacidad encontró que `accountDeletionT111.test.js` no modelaba el contrato actual: el controlador anonimiza usuario/revoca consentimiento en una transacción `tenantRouting.runAsSystem` que obtiene conexión con `pool.connect()`, pero el mock del pool solo exponía `query()`. Se actualizó el mock para cubrir la conexión y consultas de transacción; el código del controlador no requirió cambio.

Reejecución focalizada de `accountDeletionT111`, `consentDeleteT111`, `consentMiddleware`, `consentService`, `consentStateYF1f` y `consentVersionYF1b`: **6 suites, 47/47 pruebas aprobadas**. Incluye el caso de fallo biométrico que conserva la cuenta y los casos de éxito donde la supresión biométrica antecede a la anonimización.

El commit `4ed7c0a7` se desplegó en `glowapp-qa-audit/qa-isolated`; los servicios `glowapp-api-qa` y `glow-client-qa` quedaron `SUCCESS`, API saludable y catálogo sin escritura durante la comprobación. `GET /api/consent/terms` con `X-App-Audience: client` devolvió seis secciones y el párrafo de huella contiene la declaración de no identificación, no reconocimiento facial ni compartición con encargados. Sin token/cuenta no se intentó escribir datos ni recorrer autenticación.

El fallo inicial de CLI Firebase se debió a un paquete incompleto en caché npm; el intento aislado con caché en D: no produjo salida utilizable y se detuvo. Por lo tanto, no se publicaron reglas remotas. F2-Firestore/Auth permanece bloqueada por sesión CLI ausente/CLI local no operativo, además del contrato de UID↔identidad Postgres todavía no diseñado. No se cambió producción.

### Guardas de sesi�n y acceso del cliente � 2 de diciembre de 2026

Se ejecutaron seis pruebas Flutter del Cliente con `TEMP` y `TMP` redirigidos a D: por falta de espacio libre en C:. Resultado: **20/20 pruebas aprobadas** (`auth_gate_test`, `forgot_password_otp_privacy_test`, `mutaciones_con_auth_test`, `profile_session_guard_test`, `session_cache_test`, `session_cleanup_ui_test`). Confirman guardas de navegaci�n autenticada, protecci�n de mutaciones, no exposici�n/autocompletado de OTP y limpieza visual de sesi�n vencida/cerrada. No equivalen a registro, verificaci�n de correo ni navegaci�n con cuenta Firebase real.

En esta tanda quedaron desplegados `glowapp-api-qa` y `glow-client-qa` en `qa-isolated` con commit `8fd134a9ef488b6442fa8d74b21311bfca51e217` y estado `SUCCESS`; el smoke confirm� `GET /api/health` saludable (`dbMode=postgres`) y el endpoint de t�rminos actualizado. El intento de reparar/usar Firebase CLI desde una cach� npm aislada en D: no devolvi� resultado y se detuvo; no hay sesi�n Firebase CLI disponible en este entorno y no se public� ning�n cambio de reglas.

### Revalidaci�n aislada Firestore QA � 2 de diciembre de 2026

Se reejecut� `firestore-client-qa.rules.test.mjs` con Firebase CLI 15.37.0 y Firestore Emulator local en Microsoft OpenJDK 21.0.13.1. Proyecto de emulaci�n: `demo-glowapp-qa-rules`; config de reglas: `firebase.client.qa.json`; resultado: **5/5 pruebas aprobadas**. La matriz confirma acceso del propietario verificado al perfil propio, bloqueo de an�nimo/no verificado/UID ajeno, esquema y rol cliente, inmutabilidad de correo/rol/UID/fecha de creaci�n, rechazo de list/delete y denegaci�n por defecto de colecciones de negocio/no declaradas. Las respuestas `PERMISSION_DENIED` del log son las aserciones negativas esperadas. El emulador se apag� al finalizar.

Se repar� la instalaci�n local de Firebase CLI en `D:\qa-audit-tools\firebase-cli`; `--version` devuelve 15.37.0. `projects:list --json` todav�a responde `Failed to authenticate, have you run firebase login?`, por lo que la publicaci�n/lectura de reglas remotas y la descarga de configuraci�n SDK de la app siguen pendientes de OAuth local. El despliegue previsto est� restringido a `--config firebase.client.qa.json --project glowapp-qa-audit --only firestore:rules`; no se ejecut� y producci�n no se toc�.

### Smoke final del servicio QA tras el commit de evidencia � 2 de diciembre de 2026

Railway `qa-isolated` confirma `glowapp-api-qa` y `glow-client-qa` **Online**, sin fallos recientes ni trabajo pendiente. Ambos est�n desplegados desde `qa/phase2-oauth-hardening-20261202`; el API ejecuta el commit `dd09b4e9a9ad67dbf615d4cb8081af5ed8accab6` con despliegue `SUCCESS`. `GET /api/health` respondi� HTTP 200, `status=OK`, `env=staging`, `dbMode=postgres`, base disponible y `servingFabricatedData=false`. `GET /api/consent/terms` respondi� HTTP 200 con versi�n 2.3. Las rutas protegidas `/api/auth/session` y `/api/auth/referral-info` respondieron 401 sin token, resultado esperado. No se enviaron credenciales ni se hicieron escrituras.

Esto valida disponibilidad y guardas an�nimas de QA, no autenticaci�n Firebase ni identidad enlazada al backend. La CLI Firebase local est� instalada (15.37.0), pero `projects:list --json` a�n falla por falta de sesi�n OAuth. Permanecen abiertos el despliegue/paridad remota de reglas, integraci�n segura de Firebase ID token con `usuarios.id`/tenant, recorrido Flutter con cuenta verificada, navegaci�n y recuperaci�n de cuenta, y exportaci�n/supresi�n integral. Fase 2 contin�a abierta; producci�n no se modific�.

### Reejecuci�n de regresiones locales � continuaci�n QA

Se repitieron las cinco suites backend de autenticaci�n/enumeraci�n, pol�tica de login, sesi�n administrativa, limitaci�n OTP y recuperaci�n de contrase�a. La primera invocaci�n no arranc� porque faltaba `JWT_SECRET` local. Se ejecut� de nuevo con un secreto aleatorio de 32 bytes generado en memoria y limitado al proceso de test (`NODE_ENV=test`); resultado: **5 suites, 39/39 pruebas aprobadas**. No se ley� ni reutiliz� ning�n secreto de Railway. Las suites usan mocks: no verifican Redis remoto ni Firebase Auth remoto.

Se repitieron tambi�n seis suites Flutter del cliente con temporales en `D:\qa-flutter-temp`; resultado: **20/20 pruebas aprobadas**. Cubren OTP, navegaci�n/puertas autenticadas, mutaciones, caducidad de sesi�n y limpieza de identidad en interfaz. La suite no prueba registro, inicio de sesi�n ni navegaci�n con una identidad Firebase enlazada al API. No hubo cambios de c�digo por esta corrida.
### Smoke remoto de exportaci�n y borrado sin sesi�n � continuaci�n QA

En `qa-isolated`, `GET /api/consent/export`, `GET /api/auth/session` y `GET /api/auth/referral-info` devolvieron HTTP **401** sin token. `DELETE /api/auth/delete-account` tambi�n devolvi� **401** sin token. Son controles an�nimos esperados; no se enviaron credenciales ni se consult�, cre� o elimin� informaci�n de usuario.

La ruta `/api/consent/export` est� autenticada, pero su controlador exporta datos de consentimiento y biometr�a; no es un paquete general de los datos personales del titular. El smoke acredita la barrera de sesi�n, no exportaci�n ni supresi�n completa. La exportaci�n/supresi�n integral sigue pendiente de inventario de datos y contrato por subsistema.
### Correcci�n de transparencia y anonimizaci�n al cerrar cuenta � 2 de diciembre de 2026

La auditor�a del flujo de cierre encontr� que el API afirmaba que todos los datos personales hab�an sido eliminados, aunque solo se suprim�an datos biom�tricos y se desactivaba/anonimizaba parcialmente `usuarios`. Se ajustaron el mensaje del API y la advertencia Flutter: ahora describen desactivaci�n y supresi�n biom�trica, advierten que algunos registros de reservas/compras/solicitudes pueden conservarse y dirigen consultas a `privacidad@glowapp.co`. El `UPDATE` tambi�n limpia `foto_url`, `provider_id` y `email_verificado` junto con nombre/correo/tel�fono/contrase�a/FCM. No declara que todas las tablas de negocio hayan sido borradas.

Verificaci�n local: siete suites dirigidas de cuenta/consentimiento/retenci�n pasaron **51/51** usando un `JWT_SECRET` aleatorio solo en el proceso. `dart format` y `flutter analyze lib/screens/account_deletion_screen.dart` terminaron sin issues. Estas pruebas usan mocks; no verifican una cuenta Firebase o supresi�n integral remota. Cambio preparado para deploy �nicamente en la rama QA.
### Regresi�n de la migraci�n de revocaci�n de sesiones inactivas � QA

Se a�adi� una prueba local que confirma que `210_reject_inactive_users_for_existing_tokens.sql` es elegible en el runner de arranque y que `app_usuario_identidad` filtra `is_active IS NOT FALSE`. La suite `migraciones.test.js` pas� **4/4** con secreto JWT ef�mero solo en el proceso. El health remoto solo informa cantidad y fecha de migraciones, no el nombre registrado; no se afirma que la fila `210_...` est� confirmada en QA. No se consultaron datos de usuarios.
### Verificación remota de migración y despliegue QA — 2 de diciembre de 2026

Comprobación directa posterior al despliegue de `071852a54e4f0d11f1d9d2fc9e9d16320d2ec9f9`: `GET /api/health` en `qa-isolated` devolvió HTTP 200 y `migrations.inactive_user_token_guard.registered=true`, `checksum_matches_deployed_file=true`. Esto confirma que la migración 210 está aplicada y coincide con el SQL incluido en ese deployment. Queda reemplazada la nota anterior que decía que el health no permitía confirmar la fila remota. No se consultaron datos de usuarios ni se tocó producción.

La verificación cierra el punto de evidencia de migración de sesiones inactivas. No cierra la integración Firebase Auth ↔ identidad Postgres, las reglas Firestore remotas, el recorrido autenticado de extremo a extremo ni la exportación/supresión integral.

### Continuación de ejecución y evidencia del 2 de diciembre de 2026

**Estado actual de Railway `qa-isolated`:** API y cliente están `Online`, con deployments `SUCCESS`, una réplica activa cada uno, cero fallos recientes y sin trabajo staged. Redis y `postgres-18-ssl` están `Online`; el PostgreSQL adicional permanece `Offline`. En los servicios API/cliente solo se inspeccionaron nombres de variables: existen `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT` y las banderas `FIREBASE_*_AUTH_*`; el conector redacta valores y el código no consume las banderas de auth. Esto no demuestra validez de credenciales ni integración.

**Smoke anónimo QA:** `/api/health` 200; `/api/consent/terms` 200; `/api/auth/session`, `/api/auth/referral-info` y `/api/consent/export` 401 sin token. No se hicieron escrituras ni se usó una identidad real. El health confirma `210_reject_inactive_users_for_existing_tokens.sql` registrada y checksum coincidente con el deployment `071852a54e4f0d11f1d9d2fc9e9d16320d2ec9f9`.

**Firebase CLI:** Node `v24.19.0` y Firebase CLI `15.37.0` responden. `login:list --json` devuelve `status=success`, pero la operación de solo lectura `projects:list --json` responde `Failed to authenticate`. Se intentó `login --no-localhost`; falló antes de generar enlace de usuario con `Failed to make request to https://auth.firebase.tools/attest`. No se publicaron reglas ni se crearon usuarios desde CLI. La matriz local de reglas del 2 dic (17/17 en emulador) continúa siendo evidencia local únicamente; la paridad remota y la autenticación real siguen pendientes.

**Verificación estática de autenticación cliente:** `firebase_auth` está declarado como dependencia y Firebase se inicializa para servicios como FCM, pero no se encontraron usos de `FirebaseAuth`, registro/login Email/Password ni envío de verificación en `apps/glow_client/lib` o `packages/glow_core/lib`. El cliente actual sigue enviando credenciales a `/api/auth/register` y `/api/auth/login`. No se creó una cuenta en el proveedor propio del API: la autorización previa se limitó a una identidad Firebase QA, y no fue posible autenticarse en el proyecto.

No se modificó producción. Las tareas pendientes que exigen acceso Firebase real o sesión autenticada continúan abiertas: publicar/comparar reglas remotas; registrar/verificar/login/restaurar una identidad Firebase; enlazar Firebase UID e ID token con identidad/tenant del API; ejecutar rutas con token válido; y completar inventario más exportación/supresión de datos personales por subsistema.

### Cierre de hallazgo del verificador de secretos — 2 de diciembre de 2026

El verificador inicial detectó 22 líneas: varias eran falsos positivos causados por referencias `secrets.*` de GitHub Actions, booleanos descriptivos, guardas de variables negadas y el identificador `API_KEYS`; también había valores de prueba estáticos y un password predeterminado para el sembrado manual de prestadores demo.

Correcciones en el branch QA: los tests backend generan `JWT_SECRET` y `BIOMETRIC_ENCRYPTION_KEY` aleatorios por ejecución de CI; el script de migraciones genera su contraseña temporal en tiempo de ejecución; `seedDemoProviders.js` ya no contiene password por defecto y exige `DEMO_PROVIDER_PASSWORD` de al menos 16 bytes al sembrar (la limpieza no requiere esa variable); el fixture Flutter usa un marcador redactado. Se afinó el escáner para distinguir referencias de GitHub Actions, booleanos y expresiones negadas sin eximir valores literales.

Verificación: `verifyNoVersionedSecrets.js` terminó con **0 credenciales versionadas**; `verifyNoVersionedSecrets.test.js`, **16/16**; `private_cache_test.dart`, **3/3**; `node --check` del script demo, `bash -n` del verificador de migraciones y `git diff --check` pasaron. La primera suite Jest requirió un `JWT_SECRET` aleatorio en el proceso; no se guardó. No se ejecutó el sembrado ni se consultaron o modificaron cuentas demo. El estado histórico de esas cuentas no se pudo verificar desde la conexión Railway disponible.

Esta corrección elimina defaults estáticos del código actual, pero no prueba que ningún prestador demo creado antes haya usado el password anterior; la existencia de esas cuentas en QA queda pendiente de una consulta autenticada de base de datos.

La revalidación adicional de las suites CI que usan secretos de firma/cifrado dinámicos pasó **14 suites, 80/80 pruebas** con claves aleatorias limitadas al proceso. Una corrida conjunta adicional pasó 14 de 15 suites (**94/95**); la única falla fue `critical-endpoints.contract.test.js`, cuya ruta de login recibió 500 porque este checkout no tenía el servicio PostgreSQL local que el job CI provisiona. Se confirmó que no hay listener local en 5432; el paso CI conserva su servicio PostGIS y `DATABASE_URL` dedicados, así que esa suite queda por validar en el runner CI con su base provisionada.

Se comprobó también que `seedDemoProviders.js` rechaza el sembrado antes de conectarse a la base cuando no se define una contraseña explícita. No se ejecutó ninguna operación de sembrado o limpieza.

### Revalidación tras endurecer secretos de CI — 2 de diciembre de 2026

El commit `227e46e208c0db29acd7d203e7f162639a7e3f83` quedó desplegado en `qa-isolated`: `glowapp-api-qa` y `glow-client-qa` están `Online`, ambos deployments `SUCCESS`, sin fallos recientes ni cambios staged. El smoke posterior devolvió API health HTTP 200 con la migración 210 registrada y checksum coincidente; la raíz del cliente respondió 200; `/api/auth/session` y `/api/consent/export` devolvieron 401 sin sesión. Producción no se modificó.


### Inventario estatico de portabilidad y supresion — 2 dic 2026

El endpoint autenticado de exportacion incluye solo siete conjuntos de consentimiento/biometria: biometric_consents, beauty_profiles, ai_diagnostics, user_biometrics, biometric_history, skin_profiles y biometric_consent_audit. No exporta el conjunto general de datos del titular.

El escaneo de solo lectura de las migraciones reconocio 102 relaciones distintas tabla/columna con referencia directa a usuarios.id, repartidas en 82 tablas candidatas. Incluyen perfiles y preferencias, reservas y resenas, pedidos/devoluciones/reembolsos, pagos y disputas, membresias y lealtad, direcciones, mensajes/tickets, notificaciones, academia y datos biometricos/IA. Es una busqueda estatica, no una consulta al esquema vivo ni un conteo de filas; tambien hay relaciones indirectas.

Una exportacion o supresion generica basada en ON DELETE CASCADE seria incompleta y podria destruir registros comerciales conservados con restricciones o referencias historicas. Sigue pendiente definir por subsistema ownership, terceros vinculados, base/plazo de retencion, exportacion permitida y anonimizar/suprimir, y validarlo sobre identidad QA. No se consultaron filas ni se borraron datos.

### Revalidacion CSP y recursos Flutter QA — 2 dic 2026

El sitio respondio HTTP 200; la CSP permite www.gstatic.com en connect-src y fonts.gstatic.com en font-src. flutter_bootstrap.js, main.dart.js, CanvasKit JS y WASM respondieron HTTP 200. Esto revalida el arreglo del bloqueo reportado a nivel HTTP/CSP; no sustituye una captura visual autenticada.

## Subfase 2.1 - Cierre de brechas de identidad, privacidad y verificacion QA

Esta subfase organiza, en orden ejecutable, el trabajo restante para cerrar la Fase 2. Cada tarea se cierra solo con la evidencia indicada; una prueba local no se presenta como verificacion remota. Todas las pruebas con cuentas o escrituras se limitan a `glowapp-qa-audit/qa-isolated`; no se requiere tocar produccion.

| Orden | Tarea | Estado inicial | Criterio de cierre y evidencia requerida |
|---|---|---|---|
| 1 | Confirmar acceso operativo a Firebase CLI para `glowapp-qa-audit` y comprobar el proyecto activo. | Bloqueada: CLI local responde sin sesion OAuth valida. | `projects:list` identifica el proyecto QA; guardar salida redactada y version de CLI, sin tokens ni codigos. |
| 2 | Revisar las reglas Firestore del cliente contra el modelo y los permisos previstos; corregir localmente si procede. | Matriz local aprobada; revision de paridad remota pendiente. | Revision de reglas y suite local completa con resultados y commit identificados. |
| 3 | Publicar unicamente `firestore:rules` del cliente en el proyecto QA. | Pendiente de tarea 1. | Despliegue Firebase CLI dirigido a `glowapp-qa-audit`, con salida de exito; verificar que el destino no sea produccion. |
| 4 | Leer la configuracion activa y comparar su contenido con las reglas versionadas. | Pendiente. | Comparacion de hash/contenido que confirme paridad, con evidencia del proyecto y fecha. |
| 5 | Ejecutar matriz remota de permisos Firestore con identidades QA: propietario verificado, UID ajeno, anonimo y correo sin verificar. | **COMPLETADA 2 dic 2026** para `get` simulado; operaciones CRUD quedan fuera del alcance de esta matriz de identidad. | Cuatro casos de identidad registrados con resultado simulado; sin datos reales ni fixtures persistentes. |
| 6 | Definir el contrato de identidad Firebase con identidad de negocio Postgres (UID, `usuarios.id`, tenant, alta, vinculacion y conflictos). | **COMPLETADA 2 dic 2026**; decision registrada en [CONTRATO_IDENTIDAD_FIREBASE_POSTGRES.md](CONTRATO_IDENTIDAD_FIREBASE_POSTGRES.md). | Decision, revision red-team de seguridad y compatibilidad hacia atras documentadas; sin vinculaciones reales. |
| 7 | Implementar verificacion de Firebase ID token en API y resolucion segura de identidad/tenant. | **COMPLETADA 2 dic 2026**; codigo y migracion desplegados unicamente en `qa-isolated`. | Ver evidencia de cierre abajo: suite unitaria positiva/negativa, guard OpenAPI, health con migracion 212 y smoke remoto de rechazo de token invalido. El recorrido positivo remoto queda para cuando exista una identidad QA vinculada explicitamente. |
| 8 | Integrar Flutter con Firebase Email/Password: alta, inicio/cierre de sesion y verificacion de correo. | PARCIAL: despliegue y sesion/logout comprobados; alta completa con correo verificado de extremo a extremo aun no demostrada. | Recorrido funcional punta a punta con cuenta descartable QA; estados verificado/no verificado y errores cubiertos. |
| 9 | Verificar recuperacion de contrasena y mensajes anti-enumeracion en cliente/API. | **COMPLETADA 2 dic 2026**; anti-enumeracion, recuperacion QA y acceso posterior aprobados. | Respuestas publicas uniformes y prueba de recuperacion completada sin revelar existencia de cuentas. |
| 10 | Verificar sesion persistente, restauracion, cierre de sesion y navegacion protegida en cliente. | **COMPLETADA 2 dic 2026**; restauracion tras recarga, expiracion simulada, logout y guard de perfil verificados. | Prueba Flutter/Web autenticada en QA: recarga, sesion vencida, logout y rutas protegidas con evidencia. |
| 11 | Verificar revocacion e inactivacion con dos sesiones QA independientes. | PARCIAL 2 dic 2026: migracion 210 confirmada en health; regresion local con dos JWT distintos aprobada. Falta E2E remoto con identidad descartable y dos sesiones. | Dos tokens QA reales se rechazan tras desactivar/borrar/cambiar credenciales; rutas API verificadas. |
| 12 | Completar revision de privacidad por subsistema: inventario vivo, titularidad, terceros, retencion y tratamiento. | **COMPLETADA 2 dic 2026**: revision tecnica y matriz validadas contra metadatos y logs de QA; aprobada por el responsable del plan en chat el 2 dic 2026. | Matriz por subsistema distingue exportar, anonimizar, suprimir y retener; validada contra esquema QA y aprobada. |
| 13 | Implementar/verificar exportacion integral del titular y supresion/anonimizacion conforme a la matriz. | Completada en qa-isolated (3 dic 2026); evidencia en TAREA_13_EXPORTACION_SUPRESION.md. | Exportacion y borrado sobre identidad descartable QA; evidencia de cobertura, limites y retenciones, sin afectar otros titulares. |
| 14 | Preparar catalogo QA controlado para recorrido funcional de cliente. | **COMPLETADA en `qa-isolated` (2 dic 2026)**; evidencia en [TAREA_14_CATALOGO_QA.md](TAREA_14_CATALOGO_QA.md). | Fixtures sinteticos identificables y aislados; recorrido de busqueda/ficha/disponibilidad/reserva validado por API; estado de pago pendiente/no pagado; fixtures retirados y baseline restaurado. |
| 15 | Ejecutar revision visual y de accesibilidad autenticada en movil, tablet y escritorio, incluyendo CSP/recursos. | PARCIAL; hallazgos y vistas autenticadas registrados; errores HTTP 500, fuente 404, accesibilidad y capturas exportadas pendientes. Ver TAREA_15_REVISION_VISUAL.md. | Capturas/resultados de los tres tamanos, consola sin errores bloqueantes y registro de defectos corregidos o aceptados. |
| 16 | Ejecutar suite backend contractual con PostgreSQL provisionado y consolidar regresion final de Fase 2. | PARCIAL; 205 pruebas Node/Jest, sintaxis de 678 archivos y contrato de 397 rutas aprobados; suite PostgreSQL/PostGIS pendiente por motor local inaccesible. Ver TAREA_16_REGRESION_FINAL_FASE_2.md. | CI con Postgres pasa integro; regresiones cliente/API/Firebase y reglas registradas en matriz final. |
| 17 | Emitir dictamen de cierre de Fase 2 y actualizar avance con ponderacion explicita. | DICTAMEN PROVISIONAL: 12 completas, 4 parciales, 0 pendientes; avance ponderado 87,5%. Fase 2 permanece abierta; 0 excepciones aprobadas. Ver TAREA_17_DICTAMEN_SUBFASE_2_1.md. | Checklist 1-16 cerrado o excepciones aprobadas con riesgo/propietario; informe distingue aprobado, parcial y pendiente y justifica porcentaje. |

### Dependencias y secuencia de ejecucion

Las tareas 1-5 forman el bloque Firestore y requieren primero recuperar una sesion CLI valida. Las tareas 6-11 constituyen el bloque de identidad y sesion; la decision de la tarea 6 precede a cambios de API/cliente. Las tareas 12-13 dependen de completar el inventario y acordar retencion antes de borrar o exportar datos. La tarea 14 habilita el recorrido funcional de la 15. La tarea 16 puede prepararse en paralelo; la 17 es el gate final. Para estas pruebas se usaran identidades descartables del proyecto QA, no la cuenta personal mencionada anteriormente.

**Regla de reporte:** completar esta lista no implica promocion a produccion. El cierre de auditoria QA requiere evidencia del entorno aislado; cualquier despliegue a produccion es una decision separada.


### Verificacion y cierre de la tarea 1 de la Subfase 2.1 - 2 de diciembre de 2026

La CLI Firebase 15.34.1 en Node v24.19.0 inicialmente rechazaba los certificados del sistema al consultar sus endpoints de autenticacion. Con `NODE_USE_SYSTEM_CA=1` y `firebase login --reauth --interactive` se completo el flujo OAuth local; la verificacion posterior `firebase projects:list --json` listo `glowapp-qa-audit`. `firebase login:list --json` confirma que la CLI conserva una cuenta autorizada. No se registraron ni compartieron codigos o tokens.

La consulta `firebase use` desde la raiz no aplica porque el checkout no contiene `firebase.json` ni `.firebaserc`; no hay alias predeterminado en esa ubicacion. No se creo uno para evitar seleccionar un proyecto equivocado. En las operaciones de auditoria se debe establecer `NODE_USE_SYSTEM_CA=1` en la sesion de terminal y pasar explicitamente `--config firebase.client.qa.json --project glowapp-qa-audit`.

La tarea 1 queda **COMPLETADA**: el proyecto QA es accesible desde Firebase CLI. No se desplegaron reglas ni se modifico Firebase remoto.

### Verificacion y cierre de la tarea 2 de la Subfase 2.1 - 2 de diciembre de 2026

Revision estatica de `firestore-client-qa.rules`: solo permite a una identidad Firebase autenticada y con correo verificado leer su perfil `users/{uid}`, crearlo con UID/correo propios y rol `client`, o actualizar nombre/telefono con `updatedAt` de servidor. Restringe el esquema a campos esperados, exige marca de tiempo de servidor, impide cambiar UID/correo/rol/fecha de creacion, deniega list/delete y cierra por defecto las colecciones de negocio y rutas no declaradas. No se detecto una autorizacion excesiva ni se amplio el acceso.

Comparacion con el cliente actual: `apps/glow_client` declara `cloud_firestore`, pero no se encontraron llamadas directas a Firestore ni a `FirebaseFirestore` en `apps/glow_client/lib` o `packages/glow_core/lib`. Los flujos de cuenta y negocio revisados usan el API. Por ello, la regla de perfil define un contrato QA minimo que aun no ejerce el cliente; no debe presentarse como una integracion Firestore funcional.

Se ampliaron las pruebas QA locales para cubrir campos obligatorios, tipos y limites (UID 128, correo 254, nombre 80, telefono 30), rechazo de timestamps falsificados en creacion/actualizacion y limites tambien en edicion. Ejecucion: `firebase emulators:exec --config firebase.client.qa.json --project demo-glowapp-qa-rules --only firestore "npm --prefix tools/firestore-client-rules-tests test"`. Resultado: **19 pruebas aprobadas, 0 fallidas**; incluye la suite QA y la suite general de reglas. El emulador uso el proyecto demo `demo-glowapp-qa-rules`, no el proyecto Firebase remoto.

La tarea 2 queda **COMPLETADA**: revision local de reglas y regresion completa aprobadas. No se modificaron las reglas, no se publicaron y no se verifico aun la paridad remota; eso corresponde a las tareas 3-5.

### Despliegue QA de reglas Firestore - tarea 3 de la Subfase 2.1 - 2 de diciembre de 2026

Se publico unicamente Firestore Rules en el proyecto `glowapp-qa-audit` con `firebase deploy --only firestore:rules --config firebase.client.qa.json --project glowapp-qa-audit`. El CLI confirmo el destino `glowapp-qa-audit`, la compilacion exitosa de `firestore-client-qa.rules`, su publicacion en `cloud.firestore` y `Deploy complete`. No se incluyeron Hosting ni otros recursos en `--only`.

Archivo desplegado desde el commit `c4916410`; SHA-256 local: `c4bb65280c5f5606af2e519daf69ab6d7baf1ffd659df30dca14e9e82cad2045`. La comparacion posterior del contenido activo y su hash queda acreditada en el apartado de la tarea 4.

La tarea 3 queda **COMPLETADA**. El despliegue fue solo a QA; no se publico en produccion.

### Verificacion de paridad activa Firestore - tarea 4 de la Subfase 2.1 - 2 de diciembre de 2026

Se leyo la release activa por defecto del proyecto `glowapp-qa-audit`: `projects/glowapp-qa-audit/releases/cloud.firestore`, que referencia el ruleset `projects/glowapp-qa-audit/rulesets/34228bae-02d1-4df1-aa67-91a8e0e7e84f`. El contenido remoto incluye `firestore-client-qa.rules` y coincide **exactamente** con el archivo versionado local (comparacion de contenido sin normalizar saltos de linea).

SHA-256 remoto: `c4bb65280c5f5606af2e519daf69ab6d7baf1ffd659df30dca14e9e82cad2045`. SHA-256 local: `c4bb65280c5f5606af2e519daf69ab6d7baf1ffd659df30dca14e9e82cad2045`. La tarea 4 queda **COMPLETADA**. La consulta fue de solo lectura y no cambio reglas ni recursos Firebase.
### Verificacion de matriz remota de identidad Firestore - tarea 5 - 2 de diciembre de 2026

Se revalido primero por Firebase Rules API que la release activa `projects/glowapp-qa-audit/releases/cloud.firestore` referencia el ruleset `34228bae-02d1-4df1-aa67-91a8e0e7e84f` y que su SHA-256 (`c4bb65280c5f5606af2e519daf69ab6d7baf1ffd659df30dca14e9e82cad2045`) coincide byte por byte con `firestore-client-qa.rules` del checkout. La prueba siguiente se hizo en la Zona de pruebas de reglas de Firebase Console, sobre la ruta ficticia `users/qa-audit-canary`; el simulador evalua reglas y no crea ni consulta documentos persistentes.

| Operacion | Identidad simulada | Resultado | Esperado |
|---|---|---|---|
| `get` | Anonima | Denegada | Denegar |
| `get` | UID `qa-audit-canary`, correo verificado | Permitida | Permitir |
| `get` | UID `qa-other-user`, correo verificado, ruta del canary | Denegada | Denegar |
| `get` | UID `qa-audit-canary`, correo no verificado | Denegada | Denegar |

Resultado: **4/4 casos de identidad conformes**. La tarea 5 queda **COMPLETADA** con el alcance definido: matriz de acceso de lectura por identidad. No se usaron identidades reales ni se leyo el contenido de documentos; el correo del claim era ficticio `qa-owner@example.test`. `create/update/delete` son una matriz distinta de validacion de operaciones; el Console Simulator no ofrece `list`. Los resultados anteriores registrados para `delete` rechazado y `create` malformado siguen siendo simulaciones negativas, y no se presentan como cobertura de todas las operaciones. El emulador local, no esta ejecucion remota, conserva las pruebas de contrato de creacion/actualizacion y esquema. Ningun dato Firebase fue cambiado.

### Decision y cierre de contrato de identidad Firebase/Postgres - tarea 6 - 2 de diciembre de 2026

Se documento que Firebase UID es una identidad externa y `usuarios.id` INTEGER sigue siendo la identidad de negocio canonica para API, relaciones y tenant/RLS. El API verificara ID tokens Firebase y emitira el JWT existente desde una asociacion persistida; roles y tenant se resolveran desde PostgreSQL. La vinculacion usara una tabla aditiva de identidades externas, no el enum/proveedor unico existente, y requerira prueba explicita de ambas cuentas: email coincidente por si solo no fusiona.

El contrato cubre alta idempotente y consentimientos, conflictos, cambio de email, cuenta inactiva, proyecto Firebase incorrecto, concurrencia, Firestore por UID y compatibilidad LOCAL/OAuth existente. La revision red-team identifica como seguimiento que OAuth legado busca/enlaza por email y reemplaza el proveedor almacenado; Firebase no reutilizara esa ruta. No se cambio codigo/esquema ni se vincularon cuentas. La tarea 6 queda **COMPLETADA como diseno**; implementar y probar el intercambio Firebase y el mapeo corresponde a las tareas 7-8. Detalle y matriz de seguridad: [CONTRATO_IDENTIDAD_FIREBASE_POSTGRES.md](CONTRATO_IDENTIDAD_FIREBASE_POSTGRES.md).

### Implementacion y despliegue QA de Firebase ID token - tarea 7 - 2 de diciembre de 2026

El commit `a026025003f55f02c16814a0240819f4a5f0cda3` implementa `POST /api/auth/firebase/exchange`, protegido por el limitador de autenticacion. El API valida el Firebase ID token mediante Firebase Admin con revocacion habilitada, exige `aud`/`iss` del proyecto QA y correo verificado, y resuelve el UID contra PostgreSQL. Solo emite el JWT existente usando `usuarios.id`, email canonico, rol y tenant de la fila vinculada/activa; no confia en claims de rol/tenant ni crea ni enlaza por coincidencia de email.

La migracion aditiva 212 crea `usuario_auth_identities`, con unicidad emisor/UID, proyecto y emisor ligados, acceso directo revocado para roles de aplicacion y una funcion `SECURITY DEFINER` de resolucion limitada. `/api/health` expone `migrations.firebase_identity_resolution` para cotejar registro y checksum del archivo desplegado. El contrato OpenAPI tambien documenta la nueva operacion critica.

Verificacion local: **14 pruebas aprobadas** entre Firebase Admin mockeado, intercambio de identidad con UID previamente vinculado, token revocado/invalido, proyecto incorrecto, correo no verificado, UID no vinculado, fallo de base de datos y guard de migracion. `npm run openapi:check` confirma 478/478 rutas y el artefacto en sincronizacion. En la corrida adicional de `test:contract`, 44 de 45 pruebas pasaron; la unica falla fue el probe de login local que esperaba 401 pero el harness pg-mem devolvio 500 porque no implementa `app_usuario_para_login(text)`. Los probes del nuevo endpoint y el contrato OpenAPI pasaron.

Despliegue exclusivamente en Railway `glowapp-qa-audit/qa-isolated`, servicio `glowapp-api-qa`: deployment `16686668-9533-42d7-8c29-73118ed3d618`, estado `SUCCESS`, rama `qa/phase2-oauth-hardening-20261202`. `GET /api/health` devolvio `status=OK`, commit `a0260250...`, y `firebase_identity_resolution.registered=true` con `checksum_matches_deployed_file=true`. El smoke remoto con `X-App-Audience: client` y un ID token deliberadamente invalido respondio HTTP 401 `INVALID_CREDENTIALS`; no se creo ni consulto una cuenta personal.

El enlace persistente requiere un flujo explicito posterior y prueba de control de ambas cuentas, segun el contrato de identidad. No se ejecuto un inicio positivo remoto ni se enlazo una identidad real/descartable durante esta tarea. Esto no invalida el criterio de tarea 7 (pruebas unitarias positiva/negativa y despliegue QA), pero el recorrido autenticado punta a punta queda para las tareas de integracion de cliente y vinculacion; produccion no fue modificada.
### Integracion Firebase Email/Password del cliente - tarea 8 de la Subfase 2.1 - 2 de diciembre de 2026

El commit `057bb5dfc7351c2f803ed3bdfcde4c9162cc9af6` integra el alta del cliente con Firebase Auth, aceptacion obligatoria de terminos, envio/reenvio y consulta de verificacion, intercambio del ID token verificado por la sesion API, login y logout conjunto Firebase/API. Las cuentas locales conservan el fallback de login mientras dure la migracion; no se vinculan UIDs por coincidencia de correo. Los datos temporales de invitacion del alta pendiente se guardan en almacenamiento cifrado y XP/invitaciones se atribuyen solo tras verificar el correo.

El backend agrega `POST /api/auth/firebase/register` y la migracion 213, idempotente por UID/proyecto, con alta cliente, consentimiento legal y rechazo generico de conflicto. `/api/health` reporta la migracion registrada y el checksum coincidente. OpenAPI cubre la ruta y el probe de cuerpo vacio devuelve 400.

Evidencia local: **5 pruebas Flutter**, **19 pruebas backend Firebase/migraciones**, probe contractual de registro y `npm run openapi:check` aprobados (479/479 operaciones). `flutter build web --release` termino correctamente usando configuracion de build QA ficticia, sin credenciales validas. La corrida advierte incompatibilidades Wasm existentes en `flutter_secure_storage_web` y `rive_common`; el build Web no-Wasm utilizado por Railway se completo.

Despliegues Railway `glowapp-qa-audit/qa-isolated`: API deployment `0665ed22-5f1c-431b-83f8-e9ab20c54411` y cliente deployment `3180521c-2a83-41b8-8c10-878170d3b8ca`, ambos SUCCESS en commit `039325b2...`. Health API HTTP 200, Postgres disponible, sin fallback de memoria ni datos sinteticos, migracion 213 registrada y checksum coincidente. La inspeccion de `Dockerfile.prod` encontro que el argumento de compilacion Flutter fijaba `FIREBASE_EMAIL_AUTH_ENABLED=false`; el commit `039325b2...` cambia el valor predeterminado a `true` y el build QA se completo correctamente. `main.dart.js`, bootstrap y CanvasKit JS/WASM responden HTTP 200; el bundle incluye el endpoint Firebase de registro y la pantalla de verificacion. El smoke remoto de registro con ID token deliberadamente invalido devuelve HTTP 401 `INVALID_CREDENTIALS`.

No se creo cuenta QA ni se envio correo durante estas pruebas. La inspeccion visual del cliente mostro pagina blanca y no se pudo completar el flujo UI; quedan pendientes diagnosticar esa pantalla y ejecutar la prueba punta a punta con identidad QA, incluyendo estados de correo verificado/no verificado, errores, cierre de sesion y ausencia de sesion/API token previo a verificacion. Produccion no fue modificada.
### Correccion y evidencia E2E parcial de tarea 8 - 2 de diciembre de 2026

El commit `b20da7870a7ef18aa27ddcf45b371b41d6905764` configura `ApiService.appAudience` antes de `AuthService.hidratarSesion()`, porque el API valida `X-App-Audience` tambien en `GET /api/auth/session`. La tarea añade recuperacion de clave para cuentas Firebase mediante `FirebaseAuth.sendPasswordResetEmail`; el flujo OTP PostgreSQL permanece para cuentas `LOCAL`. Prueba dirigida de `firebase_email_auth_service_test.dart`: **6/6 aprobadas**; `flutter analyze` dirigido no reporta errores y conserva una advertencia previa de `_StubScreen` sin uso. `flutter build web --release` QA concluyo correctamente con `FIREBASE_EMAIL_AUTH_ENABLED=true` y `APP_AUDIENCE=client`.

Railway `glowapp-qa-audit/qa-isolated`: cliente `glow-client-qa`, deployment `078de312-9a16-4374-ad7d-7fb72e3787ef`, y API `glowapp-api-qa`, deployment `e8804858-cd41-4a29-b725-d13372ea97f9`, ambos **SUCCESS/Online**, commit `b20da78`; sin despliegues pendientes ni fallos recientes. Cliente, `main.dart.js` y `/api/health` respondieron HTTP 200; health reporto `env=staging`, commit `b20da78`, Postgres disponible y sin datos sinteticos. `packages/glow_core/test/services/auth_session_restore_test.dart`: **3/3 aprobadas**, incluyendo envio Bearer y `X-App-Audience`, restauracion ante respuesta valida, borrado del token ante rechazo definitivo y conservacion ante error temporal.

Prueba manual reportada por el usuario: inicio de sesion en QA y recarga del navegador; despues de recargar, la app volvio a `#/home` en vez de mostrar login. **Persistencia de sesion: APROBADA** para este recorrido autenticado. La prueba de correo de recuperacion Firebase y el cierre conjunto Firebase/API aun no tienen evidencia manual remota. Por eso tarea 8 queda **PARCIAL**, no cerrada; no se envio un correo de recuperacion durante esta auditoria. Todos los despliegues y cambios de este registro corresponden a QA; produccion no fue modificada.

### Actualización de evidencia automatizada de tarea 8 - 2 de diciembre de 2026

En el checkout QA, la batería dirigida de autenticación, gate, construcción del login, limpieza de sesión y caché pasó **25/25**. Se corrigió únicamente una aserción estática obsoleta en `session_cleanup_ui_test.dart`: el resultado de logout expone los estados API mediante `apiLogout`. El análisis dirigido de seis archivos no reportó errores; quedaron ocho sugerencias informativas y un import sin uso preexistente en `verification_pending_screen.dart`.

La prueba automatizada del restablecimiento confirma que el cliente invoca `sendPasswordResetEmail` con el correo normalizado; es una prueba simulada y **no acredita entrega real**. El usuario reportó que no recibió el mensaje y no observó registro de envío. La persistencia de sesión tras recargar QA fue comprobada manualmente. Sigue sin evidencia manual autenticada del recorrido completo de registro/verificación y del cierre de sesión Firebase/API con retorno a login y rechazo de rutas protegidas. La tarea 8 permanece **PARCIAL**; no se tocó producción.

La comprobación manual restante se completó en el cliente QA autenticado el 2 de diciembre de 2026: desde `Mi Perfil Concierge` se pulsó **Cerrar Sesión Concierge**; el navegador quedó en `#/auth/login`. Después se solicitó `#/profile` sin volver a iniciar sesión y el cliente mostró el formulario de login, sin datos del perfil. Resultado: **logout y guard de perfil aprobados manualmente en QA**. La guía de Aura se cerró para poder usar los controles del perfil. La entrega real del correo de restablecimiento continúa fuera de este cierre.


### Verificacion de recuperacion de contrasena y anti-enumeracion - tarea 9 - 2 de diciembre de 2026

El commit `b20da7870a7ef18aa27ddcf45b371b41d6905764`, activo en los deployments SUCCESS del cliente y API en Railway `glowapp-qa-audit/qa-isolated`, enruta la recuperacion del cliente Firebase a `FirebaseAuth.sendPasswordResetEmail` y conserva el flujo OTP del API para cuentas locales. La UI presenta un mensaje generico y no expone el OTP. No se desplego ningun cambio durante esta verificacion.

Pruebas cliente: `flutter test test/firebase_email_auth_service_test.dart test/forgot_password_otp_privacy_test.dart` en `apps/glow_client`: **11/11 aprobadas**. Confirman el llamado Firebase con correo recortado y que el OTP del API no se muestra/autocompleta; usan gateway simulado y no verifican entrega de correo.

Pruebas API: `npm test -- --runInBand tests/passwordReset.flow.test.js src/tests/passwordResetRateLimiter.test.js` en `backend`, con `JWT_SECRET` efimero solo en el proceso de prueba: **12/12 aprobadas**. Cubren igualdad de respuesta para cuenta existente/inexistente, fallo Redis/correo sin enumeracion, OTP de un solo uso, consumo atomico y limites distribuidos/fail-closed. La variable efimera se retiro al terminar; no se utilizo un secreto de Railway.

Probe remoto de solo QA: `POST /api/auth/forgot-password`, `X-App-Audience: client`, correo sintetico `no-such-user@example.invalid`: **HTTP 200** con `success: true` y el mensaje neutro previsto. El probe no envio correo. No se solicito restablecimiento a una identidad real ni se cambio contraseña.

En esta verificacion inicial la tarea 9 quedaba **PARCIAL**: paridad de respuesta y cobertura automatizada aprobadas; faltaba el recorrido de recuperacion real. El seguimiento y cierre posterior se registra a continuacion. Produccion no fue modificada.


### Seguimiento E2E real de recuperacion - cierre de tarea 9 - 2 de diciembre de 2026

Con autorizacion expresa del usuario para un unico envio, se uso la pantalla de recuperacion en el cliente de `glowapp-qa-audit/qa-isolated` con la identidad QA Hotmail. Se envio una sola solicitud. El cliente mostró el mensaje generico: `Si el correo está registrado, recibirás instrucciones para restablecer la contraseña.` No se repitio el envio ni se cambio la contraseña por parte de Codex.

El usuario tomo el control del navegador, abrio el enlace recibido y completo el cambio de contraseña en Firebase. Luego ingreso personalmente la nueva contraseña en el login QA. Evidencia observada tras devolver el control: URL `https://glow-client-qa-qa-isolated.up.railway.app/#/home` y pantalla Home autenticada. No se leyo, capturo ni compartio la contraseña.

Con esto se confirma el recorrido real de recuperacion y acceso posterior en QA. Junto con las 11 pruebas Flutter, 12 pruebas API, la comparacion automatizada de respuestas para cuentas existentes/inexistentes y el probe remoto neutro documentados arriba, la tarea 9 queda **COMPLETADA**. Produccion no fue modificada.


### Verificacion de persistencia, expiracion y rutas protegidas - tarea 10 - 2 de diciembre de 2026

Entorno: cliente y API de glowapp-qa-audit/qa-isolated, deployment b20da78. La cuenta QA ya habia iniciado sesion tras la recuperacion real de contrasena de tarea 9.

Prueba manual web en QA: desde #/home se recargo el navegador; tras la carga la URL permanecio en #/home y el perfil seguia autenticado. La primera captura a los ~13 segundos fue blanca; una captura posterior mostró Home, aproximadamente 30 segundos despues. La consola no mostro errores de JS; si repitio avisos por un asset de fuente Noto Sans Symbols 2 con HTTP 404. Se registra como demora/aviso visual; no se interpreto como cierre de sesion. Desde Perfil se eligio Cerrar Sesion Concierge; el cliente terminó en #/auth/login. Tras logout, la solicitud a #/profile y la pantalla de login sin perfil quedaron observadas manualmente en la verificacion previa de QA (evidencia de tarea 8, 2 dic 2026).

Pruebas Flutter cliente: flutter test test/auth_gate_test.dart test/profile_session_guard_test.dart test/session_cleanup_ui_test.dart test/session_cache_test.dart en apps/glow_client: **15/15 aprobadas**. Cubren las decisiones del AuthGate sin sesion, la verificacion del claim exp antes de cargar identidad cacheada, ocultar identidad al logout/expiracion y la limpieza/navegacion tras logout.

Pruebas de restauracion: flutter test test/services/auth_session_restore_test.dart en packages/glow_core: **3/3 aprobadas**. Confirman restauracion con API, Bearer y X-App-Audience: client; rechazo definitivo HTTP 401 borra el token y marca la sesion inactiva; fallo temporal HTTP 503 conserva el token y permite reintento sin afirmar que la sesion vencio. Esta es la simulacion segura del vencimiento/revocacion: no se esperaron siete dias ni se modifico el JWT real.

La tarea 10 queda **COMPLETADA** en el alcance de cliente QA: recarga/restauracion, logout, proteccion de perfil y expiracion simulada tienen evidencia manual o automatizada. Se mantiene anotada la demora observada en recarga y el 404 de fuente para seguimiento visual. Produccion no fue modificada.


### Avance de la tarea 11 de la Subfase 2.1 - 2 dic 2026

En Railway `glowapp-qa-audit/qa-isolated`, el API `glowapp-api-qa` permanece en deployment SUCCESS del commit `b20da7870a7ef18aa27ddcf45b371b41d6905764`. `GET /api/health` devolvio HTTP 200, `env=staging`, PostgreSQL disponible y `inactive_user_token_guard.registered=true` con checksum coincidente con la migracion desplegada.

Se agrego `backend/src/tests/inactiveUserMultiSessionRevocation.test.js`: dos JWT sinteticos e independientes pasan `authMiddleware` mientras la identidad simulada esta activa. Al simular la desactivacion con una respuesta vacia de `app_usuario_identidad` (contrato de la migracion 210), ambos reciben HTTP 401 y `next()` no se llama. Pruebas dirigidas adicionales: `migraciones.test.js` (6/6) y `tokenBlacklistFailClosedDefault.test.js` (4/4). La nueva regresion paso 1/1.

La tarea queda PARCIAL: la prueba local confirma el comportamiento del middleware ante dos sesiones y el health confirma la migracion en QA, pero no se obtuvo una identidad descartable autenticada ni se desactivo una cuenta remota para observar ambos tokens en Railway. La pestana QA disponible estaba en login. No se cambiaron contrasenas, no se tocaron cuentas personales, no se modifico ni desplego produccion y no se desplego ningun cambio del API.


### Auditoría de privacidad por subsistema — tarea 12 — 2 de diciembre de 2026

Se documentó la matriz técnica en [`PRIVACIDAD_SUBSISTEMAS_TAREA12.md`](PRIVACIDAD_SUBSISTEMAS_TAREA12.md). Se revisaron identidad/cuenta, biometría e IA, reservas/compras/pagos/entrega, analítica, consentimientos/ARCO, mensajería/campañas y uso de Firestore en cliente; para cada subsistema la matriz separa exportar, anonimizar, suprimir y retener, e identifica titular, uso, terceros, evidencia y vacíos.

Evidencia de solo lectura en Railway `glowapp-qa-audit/qa-isolated`: API QA commit `b20da7870a7ef18aa27ddcf45b371b41d6905764`, health HTTP 200, PostgreSQL disponible y 83 migraciones aplicadas; los checksums 210, 212 y 213 reportaron coincidencia. El contrato de consentimiento v2.3 se obtuvo con `X-App-Audience: client`; declara métricas biométricas por 24 meses, foto-fingerprint por 24 horas y procesadores Perfect Corp (Taiwán) y Google Gemini (EE. UU.). Los avisos de cliente/API y las políticas/servicios de borrado y retención fueron contrastados en el checkout.

Hallazgos principales: el aviso servido por API difiere del aviso del cliente y del cierre real; el endpoint de exportación es biométrico y no cubre el expediente general; el cierre SQL no elimina explícitamente el vínculo Firebase ni todos los identificadores indirectos; la retención de eventos ya desidentificados a 90 días es un no-op; los terceros/logística y contratos requieren confirmación; falta demostrar ejecución efectiva de los jobs. No se consultaron filas personales ni se ejecutaron borrados, exportaciones o cambios de configuración.

**Evaluación inicial: PARCIAL.** En ese momento aún faltaba validar el esquema vivo; la nota siguiente reemplaza ese estado tras conseguir la introspección de solo lectura. Producción no fue modificada.


#### Validación directa del esquema y estado de retención QA — actualización de tarea 12 — 2 de diciembre de 2026

Se hizo introspección remota usando `railway ssh` con proyecto `glowapp-qa-audit`, entorno `qa-isolated` y servicio `glowapp-api-qa` explícitos. Cada consulta SQL comenzó con `BEGIN READ ONLY` y terminó en `ROLLBACK`; consultó solo `information_schema`, `pg_extension` y `schema_migrations`. No se leyeron filas de titulares ni se mostraron credenciales. Confirmación de contrato: health HTTP 200, commit `b20da7870a7ef18aa27ddcf45b371b41d6905764`, PostgreSQL disponible, 83 migraciones registradas y checksums verificados para 210/212/213.

El esquema vivo no contiene `biometric_scan_sessions` ni `biometric_scan_comparisons`; `schema_migrations` no registra las migraciones 100, 101, 102, 104 ni 106. El primer DELETE de la purga usa `biometric_scan_comparisons`, por lo que falla antes de avanzar. Además, `biometric_access_log.user_id NOT NULL` contradice el registro agregado con `user_id=NULL`; aun restaurando las tablas, hará falta la migración 106 antes de que el INSERT funcione. La purga está cableada al arranque del API, pero no puede completar en el esquema QA actual. No se ejecutó ni se provocó el borrado.

El inventario de todas las tablas públicas confirmó datos de cuenta, negocios, reservas, pedidos, pagos, facturación, envíos, disputas y mensajes; sus nombres y campos pertinentes están resumidos en la matriz. No aparecen `biometric_scan_sessions`, `biometric_scan_comparisons`, `user_photos`, `user_biometrics`, `analytics_events`, `marketing_consent_audit`, `ticket_workflow_audit` ni `newsletter_deliveries`; faltan migraciones 100/101/102/104/106 y 132/133/134. `biometric_consent_audit`, `biometric_consents`, `auditoria_consentimiento_biometrico`, `bookings` y `booking_reminder_deliveries` sí aparecen. `auditoria_consentimiento_biometrico.user_id` tiene FK `ON DELETE CASCADE`; `usuario_auth_identities.user_id` también tiene `ON DELETE CASCADE`, pero la baja de cuenta actual es lógica y no dispara esa cascada.

En el contenedor QA, `RETENTION_ENABLED` evalúa falso y `RETENTION_DRY_RUN` falso; el guard del servicio fuerza el modo sin modificaciones. `pg_cron` no está instalado, no existe servicio Railway tipo cron y el archivo `automaticRetentionCron.js` no tiene invocador en el backend. La lógica general de retención no está operativa en QA. El reporte de privacidad se actualizó con estas discrepancias. Resultado: **tarea 12 cerrada formalmente el 2 dic 2026**, tras la aprobacion de la matriz por el responsable del plan. Esta aprobacion no valida juridicamente plazos o terceros ni autoriza aplicar migraciones o habilitar jobs de retencion. Las remediaciones, armonización de avisos y confirmación de plazos/terceros quedan para tareas correctivas aparte. No se cambió QA ni producción.

La matriz se amplió tras inventariar los nombres de todas las tablas públicas QA y las columnas pertinentes de identidad, biometría, reservas, pedidos, pagos, envíos, facturación, disputas, mensajes y actividad. La consulta fue solo de metadatos; no contó ni leyó registros de clientes. Para la purga biométrica, el fallo inmediato por tablas 100/102 ausentes se distingue del segundo fallo potencial `user_id NOT NULL`/migración 106 ausente.
