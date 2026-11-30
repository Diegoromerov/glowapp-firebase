# Auditoría QA — Fase 3: navegación, enlaces y permisos

Fecha de auditoría: 2026-11-29; validaciones QA adicionales: 2026-11-30
Aplicación: GlowApp Cliente (`apps/glow_client`)
Entorno de referencia: QA aislado en Railway. Este informe no declara un despliegue nuevo a producción.

## Alcance

Revisar enlaces compartidos y rutas de autenticación, el momento en que se solicitan permisos de notificaciones y ubicación, y la disponibilidad de Android App Links. Revisar cámara, voz y ubicación en sus flujos de uso explícito.

## Correcciones implementadas en el código

- Notificaciones: el arranque ya no pide permiso al sistema. El registro del token se hace si el permiso ya está concedido; la solicitud nueva queda para el botón explícito en Ajustes.
- Ubicación: la lectura opcional para análisis biométrico y UV ya no abre el diálogo del sistema. El permiso se solicita desde la acción explícita del mapa.
- Enlaces profundos: se reconocen login, registro, recuperación y verificación de correo como rutas públicas. Se conserva el código `ref` en registro y en invitaciones móviles.
- Firebase Hosting: se elimina `**/.*`, que impedía incluir `.well-known/assetlinks.json`; se excluye en cambio `.last_build_id` y se mantiene la exclusión de `node_modules`.
- CSP en Railway QA: se permiten `www.gstatic.com` para la descarga de CanvasKit y `fonts.gstatic.com` para fuentes Flutter en `connect-src`; `font-src` también permite la fuente de Roboto.
- Dictado por voz: se agrega `RECORD_AUDIO` y la consulta de `RecognitionService` al manifiesto Android; en iOS se agregan las descripciones de micrófono y reconocimiento de voz requeridas por `speech_to_text`. La solicitud sigue ligada a la activación del control de voz. Requisito contrastado con la [documentación oficial de speech_to_text](https://github.com/csdcorp/speech_to_text/blob/main/speech_to_text/README.md#permissions).
- Micrófono bloqueado: el control de voz ahora explica el estado denegado permanentemente/restringido y ofrece abrir Ajustes; si el reconocimiento no está disponible, comunica el motivo con un mensaje visible.

## Evidencia y resultado

| Revisión | Resultado | Evidencia / límite |
|---|---|---|
| Contratos de rutas, arranque, enlaces y AuthGate | Aprobado | 42 pruebas pasaron: `deep_link_service_test`, `ruta_arranque_test`, `routes_contract_test` y `auth_gate_test`. |
| Análisis del servicio de ubicación | Aprobado | `flutter analyze` del archivo sin incidencias. |
| Análisis focalizado de Cliente | Aprobado con observaciones | Sin errores; hay un warning por `_StubScreen` sin uso y dos infos preexistentes sobre importación interna y `const`. |
| CI tras correcciones móviles | Aprobado | Workflow `46366727424`: análisis de `glow_core`, `glow_provider` y `glow_client`, junto con sus pruebas, finalizaron en `SUCCESS`. Los jobs de APK/Web/deploy se omitieron en este evento `push`; el APK no contiene las correcciones de voz recientes. |
| Build web release | Aprobado | `flutter build web --release --no-pub --no-wasm-dry-run` completó. El modo WASM no fue objeto de esta validación. |
| Asset de Android App Links en artefacto | Aprobado | El artefacto real de GitHub Actions incluye `.well-known/assetlinks.json` (331 bytes); workflow copia el archivo después del build Flutter y `upload-artifact` incluye archivos ocultos. |
| Despliegue de Railway QA | Aprobado | Commit `5e1c9cb` en `main`; Railway `glow-client-qa` y `glowapp-api-qa` finalizaron en `SUCCESS` en `qa-isolated`. QA respondió HTTP 200 en `/`, `/auth/register?ref=QA-AUDIT`, `/.well-known/assetlinks.json` y `main.dart.js`; el JS incluye la ruta de recuperación de contraseña. |
| Firebase Hosting staging | Aprobado | Workflow `46358503871` publicó el preview temporal [glowapp-client--staging-kqjhojz2.web.app](https://glowapp-client--staging-kqjhojz2.web.app); `46371715993` lo actualizó con la política de micrófono. `/.well-known/assetlinks.json` responde HTTP 200 y conserva el JSON esperado. La versión actual expira el 2026-12-07. En `46371715993`, el build web y el deploy staging pasaron; el job APK falló al preparar la firma QA por falta de secretos persistentes. |
| CSP de CanvasKit y fuentes en Railway QA | Desplegada; verificación HTTP aprobada | Commit `c00adc8` desplegado en `qa-isolated` (Railway deployment `ced68078`, `SUCCESS`). La respuesta de `/` incluye `www.gstatic.com` y `fonts.gstatic.com` en `connect-src`, y `fonts.gstatic.com` en `font-src`; `flutter_bootstrap.js`, CanvasKit WASM y Roboto responden HTTP 200. No se capturó consola de navegador para una comprobación visual final. |
| Permiso de micrófono en Firebase Hosting | Staging aprobado por HTTP; prueba interactiva pendiente | Se encontró que Firebase Hosting servía `microphone=()` en staging y live pese a que el chat usa `speech_to_text` con soporte web. Workflow `46371715993` publicó staging correctamente (preview expira el 2026-12-07). El origen staging devuelve HTTP 200, envía `microphone=(self)` y sirve `flutter_bootstrap.js` con HTTP 200. Producción conserva `microphone=()` y no se desplegó. No se verificó todavía el diálogo/resultado del reconocimiento con micrófono real en navegador. |
| Mensaje ante micrófono denegado en navegador | Publicado en staging; interacción pendiente | La implementación web de `permission_handler` representa el permiso denegado como permanente y `openAppSettings()` no abre los ajustes del sitio. El control ahora instruye cómo cambiar el permiso desde el navegador. Workflow `46374267242`: build web y deploy `staging` pasaron; el sitio y `main.dart.js` responden HTTP 200, con `microphone=(self)`. El job Android falló al preparar la firma QA que no está configurada. No se simuló aún la denegación real ni el diálogo del navegador. `flutter analyze lib/src/widgets/voice_input.dart` pasó localmente. |
| Digital Asset Links API | Declaración visible; asociación no aprobada | Google devuelve una declaración `delegate_permission/common.handle_all_urls` para staging y el paquete `com.glowapp.glow_client`, pero contiene `89:3D:…:8C:BB`; la huella del APK descargado es `B7:C9:…:51:62`. La API confirma el JSON servido, no que este APK supere la verificación de Android. |
| APK Android de QA | Build correcto; firma no alineada | Workflow `46361607149`, con `deploy=false`: Analyze & Tests, build Web y build APK finalizaron en `SUCCESS`. El [artefacto `glow-client-apk`](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46361607149/artifacts/15351635362) (APK: 126.368.146 bytes; retención de 7 días) se validó con `apksigner`; esquema APK v2 válido, signer `CN=GlowApp QA`. SHA-256 del certificado: `B7:C9:83:4B:EA:2D:14:B2:4F:E0:C0:E0:3D:93:BC:49:41:DC:04:79:C8:89:4A:9B:2E:75:1E:C9:F9:1B:51:62`. |
| Coincidencia de firma y Android App Links | No aprobada | La huella del APK anterior no coincide con la única huella publicada en `assetlinks.json` (`89:3D:C1:98:B2:5F:CA:50:01:BA:16:FA:6B:D5:6E:81:64:67:60:C4:2B:25:E1:B9:1E:E8:E7:BA:89:20:8C:BB`). El workflow generaba una clave aleatoria por corrida. Por lo tanto, la declaración HTTP y Digital Asset Links API no prueban que ese APK pueda verificar App Links en Android. |
| Firma QA persistente | Pendiente | No existen los secretos `QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS` ni `QA_KEY_PASSWORD` en Actions. Se cambió el workflow para exigir una firma QA persistente en canales no live y no generar otra clave efímera. Hasta cargar esos cuatro secretos, el siguiente build APK QA debe fallar con un mensaje explícito. |
| App Links en producción | Pendiente | `https://glowapp-client.web.app/.well-known/assetlinks.json` todavía devuelve `[]`. No se ejecutó el canal `live`; no se afirma que esté publicado en producción. |
| Firma Android live | Pendiente y bloqueante | `gh secret list` muestra `KEYSTORE_PASSWORD`, `KEY_ALIAS` y `KEY_PASSWORD`, pero no `KEYSTORE_BASE64`. No se verificó una llave de Play App Signing ni se debe usar la huella QA como firma live. |
| Gate de publicación Firebase live para App Links | Implementado; CI aprobado; ejecución live pendiente | Antes de subir el artefacto Cliente al canal `live`, el workflow exige el keystore de producción, exporta su certificado y compara su SHA-256 con la declaración Android de `assetlinks.json`. Si falta el keystore, el alias, la contraseña o la huella declarada no coincide, falla el build web y no se habilita el deploy. Las cuatro pruebas unitarias del verificador y el workflow `46370073621` finalizaron en `SUCCESS`. La comparación contra la clave real live aún no se ha ejecutado porque falta `KEYSTORE_BASE64`. |
| Verificación Android instalada | Pendiente; dispositivo accesible, Cliente no instalado | Se encontró `adb` en `D:\Android\Sdk\platform-tools\adb.exe` y un teléfono conectado (`24117RN76L`). `pm list packages com.glowapp` muestra `glow_provider`, no `glow_client`. No se instaló ningún APK Cliente: el workflow `46371715993` falló antes de compilarlo por falta de firma QA persistente. El APK antiguo firmado con clave efímera no coincide con `assetlinks.json` y no sirve para certificar App Links ni permisos. |
| Flujos de permiso en código Cliente | Revisión estática; correcciones aplicadas | Push solo llama `requestPermission()` cuando `solicitarPermiso=true`; las llamadas de arranque, login y registro usan el valor predeterminado `false`. La geolocalización opcional consulta `checkPermission()` y la solicitud está en el botón «Mi ubicación». Voz solicita después de activar el control y mostrar rationale; el estado bloqueado/restringido ofrece Ajustes y la indisponibilidad genera feedback visible. Cámara se inicializa tras aceptar el consentimiento biométrico al entrar a Captura. Se añadieron las declaraciones de micrófono/voz de Android e iOS. `dart analyze lib/src/widgets/voice_input.dart` no reporta problemas. No se encontraron pruebas automatizadas de timing/permisos de plataforma; `permisos_test.dart` cubre clasificación de errores de cámara. |
| Permisos dinámicos en Android/iOS | Android pendiente por APK; iOS no verificado | Falta probar diálogos y comportamiento real en Android/iOS, incluidos concedido, denegado y denegado permanentemente. Hay un teléfono Android accesible, pero no existe un APK QA actual instalable porque falta la firma persistente; la corrida `46361607149` es anterior a las declaraciones de voz. No se dispone de dispositivo iOS. |
| iOS Universal Links | Pendiente de alcance | No se confirmó entitlement `associated-domains`; depende de confirmar distribución iOS. |

## Estado de despliegue

Los commits `5e1c9cb` (correcciones de fase 3), `6847642` (copiar el asset al build Flutter), `c6c63b6` (incluir dotfiles), `3028293` (exigir clave estable por canal), `edb22a0` (declarar permisos de dictado en Android/iOS), `c938348` (manejar micrófono bloqueado) y `c00adc8` (corregir CSP) están en `main`. El primero quedó desplegado en Railway QA; `c00adc8` también quedó desplegado en `qa-isolated` con resultado `SUCCESS`. El workflow `46358503871` publicó el canal temporal Firebase `staging`; su `.well-known/assetlinks.json` devolvió HTTP 200 y el contenido esperado. El workflow `46361607149` se ejecutó con `deploy=false`; Analyze & Tests, build Web y APK pasaron, sin publicar. Sin embargo, `apksigner` comprobó que ese APK usa la huella `B7:C9:…:51:62`, que no es la única huella declarada para staging (`89:3D:…:8C:BB`). El build se firmó con una clave QA generada para esa corrida y precede los cambios de voz. El workflow `46366727424` pasó análisis y pruebas después de las correcciones, pero omitió builds/deploy porque fue un evento `push`. El workflow `46367764598` también pasó análisis/pruebas; omitió el APK y deploy por ser `push`. Producción sigue respondiendo `[]`. No se desplegó live.



## Revalidación de estado — 2026-11-30

Ejecución de verificación posterior a las correcciones:

- Las mediciones HTTP de este apartado se tomaron cuando `main` estaba en `33a269b316e7ba6a2187d70a12fed7ef459327cd`, antes de guardar esta revalidación. El workflow de calidad asociado (`46375096288`) terminó en `SUCCESS`; ese `push` ejecutó la puerta de calidad, no un build ni un despliegue Firebase. Después, el commit documental `dcf7a613174075f60cc740221161ab01105fd0d1` volvió a desplegar ambos servicios QA de Railway con resultado `SUCCESS` y dejó el cliente `Online`.
- En Railway `qa-isolated`, los servicios `glow-client-qa` y `glowapp-api-qa` tienen despliegues `SUCCESS` asociados al commit `33a269b`; el cliente está `Online`. Las solicitudes GET actuales a `/`, `/main.dart.js` y `/.well-known/assetlinks.json` responden HTTP 200. La CSP de Railway incluye `www.gstatic.com` y `fonts.gstatic.com` en `connect-src`, y `fonts.gstatic.com` en `font-src`.
- Firebase Hosting staging responde HTTP 200 en `/` y `/.well-known/assetlinks.json`; entrega `Permissions-Policy: geolocation=(self), camera=(self), microphone=(self), payment=(self)`.
- Firebase Hosting live responde HTTP 200 en `/`, pero su política sigue siendo `microphone=()`; `/.well-known/assetlinks.json` devuelve `[]`. No se desplegó live.
- El asset servido por Railway QA y Firebase staging conserva la huella Android `89:3D:…:8C:BB`. No se confirmó que corresponda al certificado del APK QA actual. La huella del APK efímero anteriormente inspeccionado era distinta.
- La lista vigente de secretos de GitHub no contiene `QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS` ni `QA_KEY_PASSWORD`; tampoco contiene `KEYSTORE_BASE64` de producción. Por lo tanto, siguen pendientes el APK QA con firma persistente, la instalación y verificación Android, y App Links de live.
- Esta sesión no pudo ejecutar pruebas interactivas con micrófono en navegador: el controlador de navegador no inicializó. Tampoco tuvo el volumen `D:` montado ni encontró `adb` en PATH, por lo que no se verificó la conexión física Android desde este entorno.

## Aislamiento Firebase en staging — 2026-11-30

La lectura directa de `/__/firebase/init.json` en el canal preview y en el dominio live de Firebase Hosting devuelve `projectId: glowapp-client` y el mismo `appId`. El workflow Cliente también inyectaba los secretos `CLIENT_FIREBASE_*` en todos los canales. Por lo tanto, antes de esta corrección la web QA se inicializaba con el proyecto Firebase live, aunque su API HTTP apuntara al backend QA. Además, el service worker importaba primero `/__/firebase/init.js` del Hosting live, lo que podía inicializar FCM con el proyecto live incluso si la app Flutter recibía configuración QA.

Se corrigió el pipeline y el service worker:

- `preview` y `staging` seleccionan secretos `QA_CLIENT_FIREBASE_*`, `QA_GOOGLE_WEB_CLIENT_ID` y `QA_FCM_VAPID_KEY`; `live` conserva los secretos de producción.
- Antes de compilar web o APK, el workflow exige que el project ID sea `glowapp-qa-audit`, que existan las configuraciones Web y Android del proyecto y que sus IDs correspondan al sender ID. La compilación se detiene si falta la configuración QA o apunta a otro proyecto.
- `GOOGLE_SERVICES_JSON` también se selecciona por canal; sin JSON QA, el workflow lo arma con los datos QA verificados.
- Flutter usa el VAPID seleccionado por canal. El service worker prefiere los parámetros de configuración de la app en su URL y usa `/__/firebase/init.js` solo como fallback.



La corrida manual `46380525378` se lanzó con `app=cliente`, `canal=staging` y `deploy=false`: `Analyze & Tests` terminó en `SUCCESS`; los jobs Web y Android fallaron en `Validate Client Firebase project for selected channel` porque `FIREBASE_PROJECT_ID` QA está vacío; `Deploy glow_client` fue `skipped`. Ambos builds se detuvieron antes de compilar; no hubo artefacto ni publicación Firebase. El resultado confirma que el guard bloquea staging sin permitir fallback a `glowapp-client`.
**Límite actual:** los secretos QA todavía no existen en GitHub Actions, así que no se ha construido ni desplegado un nuevo preview aislado. El preview existente sigue sirviendo el bundle anterior, que apunta a `glowapp-client`, y vence el 2026-12-07. Esta corrección no cambia live ni reemplaza ese canal existente.

## Revisión estática de reglas Firestore del Cliente — 2026-11-30

**Evaluación: 4/5 (riesgo menor).** `firestore-client.rules` toma los roles privilegiados de custom claims, limita el perfil a su propietario/admin, impide cambiar el campo `roles` desde el cliente, cierra escrituras directas de reservas y demás registros de negocio, y tiene denegación por defecto. No se observó un bypass evidente de propiedad o escalamiento de roles en esta lectura estática.

Hallazgo menor: la creación/actualización del perfil propio no valida esquema, tipos ni límites por campo; un usuario autenticado puede guardar contenido arbitrario dentro del límite de tamaño de Firestore. Se recomienda validar campos permitidos y límites una vez cotejados con el modelo de perfil que usa la app.

La configuración raíz `firebase.client.json` referencia estas reglas e índices. El workflow de Apps solo publica Hosting; no se encontró en esa automatización un despliegue de reglas, por lo que la correspondencia entre este archivo y las reglas activas del proyecto no queda verificada. No se modificaron reglas sin evidencia de cuál esquema debe preservarse.

## Flujo real de Auth y Firestore del Cliente — 2026-11-30

**Resultado: brecha funcional frente a la instrucción de usar Firebase Authentication y Firestore.**

- `apps/glow_client/pubspec.yaml` declara `firebase_auth` y `cloud_firestore`, pero una búsqueda de código en `apps/glow_client/lib` y `packages/glow_core/lib` no encontró imports ni llamadas a `FirebaseAuth`/`FirebaseFirestore`.
- Login, registro y recuperación de contraseña pasan por `AuthService` hacia `/api/auth/*`. El controlador del backend guarda `password_hash` con bcrypt en Postgres y firma JWT propios; el middleware verifica esos JWT. El flujo no usa Email/Password de Firebase.
- Las reglas `firestore-client.rules` existen, pero no se encontró uso directo de Firestore en Cliente ni una publicación de reglas en el workflow de Apps. La configuración activa de reglas no se verificó.
- Esto es una brecha de implementación respecto a la solicitud previa, no evidencia de un bypass de autorización. No se sustituyó el login ni la base de datos: las cuentas actuales tienen hashes de contraseña en Postgres y una migración requiere un plan de compatibilidad/restablecimiento para no bloquear a usuarios existentes.
- La CI de `46382510252` valida análisis y pruebas existentes, pero no prueba inicio de sesión ni persistencia contra Firebase Auth/Firestore.

## Revalidación de estado — 2026-11-30 (última ejecución)

- GitHub Actions 46385082647, sobre el commit 9ff3e10, terminó SUCCESS. Analyze & Tests pasó; los jobs de build y deploy Firebase fueron omitidos por tratarse de un evento push.
- Railway QA desplegó el commit 9ff3e10 con resultado SUCCESS. Los cinco servicios están Online, sin trabajo pendiente. La app, main.dart.js y /.well-known/assetlinks.json responden HTTP 200; el bundle usa el proyecto Firebase glowapp-qa-audit y el API QA. /api/health del backend responde HTTP 200 con entorno staging.
- Chrome headless cargó la app Flutter con CanvasKit. La CSP corregida permite Google Identity Services; el encabezado COOP es same-origin-allow-popups. En la sesión de navegador posterior al despliegue no se observaron errores de CSP, recursos bloqueados ni excepciones. Los recursos locales CanvasKit (JS y WASM, variantes estándar y Chromium) y Roboto WOFF2 responden HTTP 200. No se hizo clic en el botón Google ni se verificó el retorno del popup OAuth.
- Firebase Email/Password está habilitado en glowapp-qa-audit: un alta temporal por Identity Toolkit respondió HTTP 200 y la eliminación inmediata respondió HTTP 200. La cuenta descartable fue eliminada.
- Prueba de Firestore con otra cuenta temporal: la lectura autenticada de users/{uid} devolvió NOT_FOUND, pero la creación del perfil propio fue PERMISSION_DENIED, tanto con roles ausente como con roles=['client']. El archivo versionado firestore-client.rules permite al propietario crear su perfil; por tanto, el comportamiento activo no coincide con el archivo o la solicitud de creación no satisface la regla. No quedó documento ni cuenta de prueba. La regla activa aún no se pudo inspeccionar porque Firebase CLI no tiene cuentas autenticadas.
- El flujo de acceso del Cliente sigue usando /api/auth/* y el backend conserva bcrypt/Postgres y JWT propios. Tener el proveedor Firebase habilitado y los paquetes inicializados no demuestra que el Cliente haya migrado su login o persistencia a Firebase.
- El preview existente de Firebase Hosting continúa identificando el proyecto live glowapp-client. Faltan secretos QA de GitHub Actions para publicar un preview Hosting aislado; el guard impide fallback al proyecto live. No se desplegó Firebase Hosting live.

## Pendientes para cerrar fase 3

1. Cargar una clave QA persistente en GitHub Actions (`QA_KEYSTORE_BASE64`, `QA_KEYSTORE_PASSWORD`, `QA_KEY_ALIAS`, `QA_KEY_PASSWORD`), generar un APK y cotejar su huella contra staging. El workflow ya rechaza builds QA con clave ausente y evita claves aleatorias.
2. Separar o seleccionar las declaraciones App Links por canal antes de incluir la huella QA en el archivo compartido: el certificado QA no debe quedar autorizado en el dominio live sin una decisión explícita. Conservar la huella actual `89:3D:…:8C:BB` hasta confirmar su dueño.
3. Confirmar que el certificado del APK distribuido en producción es el del keystore configurado (o confirmar la huella Play App Signing si aplica), configurar `KEYSTORE_BASE64` y sus tres credenciales, y actualizar `assetlinks.json` con esa huella. El nuevo gate live comprobará automáticamente la coincidencia antes del deploy. Hoy producción devuelve `[]` y la firma no está lista.
4. Configurar la firma QA persistente, reconstruir el APK con los permisos de voz actuales e instalarlo en el Android conectado. Verificar App Links y permisos del SO en estados concedido, denegado y denegado permanentemente. `adb` y el dispositivo están disponibles; hoy falta un APK QA con firma estable.
5. Comprobar manualmente mapa, cámara, voz y notificaciones. Validar iOS Universal Links si iOS entra en el alcance y se confirma la distribución.
6. Hacer una prueba interactiva de Google Sign-In y confirmar el retorno del popup OAuth; Chrome headless tras el commit 9ff3e10 ya cargó la app sin errores CSP, con CanvasKit y Roboto locales en HTTP 200.
7. Configurar en GitHub Actions los secretos Firebase QA necesarios para Hosting staging (`QA_CLIENT_FIREBASE_*`, `QA_GOOGLE_WEB_CLIENT_ID`, `QA_FCM_VAPID_KEY` y, cuando aplique, la configuración Android QA); compilar un preview aislado y comprobar que `/__/firebase/init.json` identifica `glowapp-qa-audit`. El Cliente de Railway ya compila contra ese proyecto, pero no actualiza el preview Firebase Hosting.
8. Email/Password ya está habilitado en `glowapp-qa-audit` y se verificó con una cuenta temporal descartada. Falta integrar Firebase Auth en el flujo del Cliente: hoy sigue usando Postgres/bcrypt y JWT propios. Definir compatibilidad o restablecimiento antes de migrar cuentas existentes.
9. Resolver la diferencia entre `firestore-client.rules` y QA: una cuenta propia puede leer la ruta users/{uid} (perfil ausente devuelve NOT_FOUND), pero la creación del perfil devuelve PERMISSION_DENIED, incluso sin roles. Reautenticar Firebase CLI, comprobar las reglas activas y desplegar las reglas revisadas en QA; después integrar Firestore en los flujos Cliente y repetir el test. No existe uso funcional de Firestore en Cliente demostrado.

## Revisión de aislamiento de Firebase Hosting — 2026-11-30

**Hallazgo:** el job de preview Cliente tomaba la cuenta de servicio de producción y `projectId: glowapp-client`, incluso cuando el bundle se compilaba con la configuración Firebase QA. El preview publicado previamente confirmó el problema: `__/firebase/init.json` identifica `glowapp-client`.

**Corrección preventiva en workflow:** los builds Cliente no-live y su job de publicación ahora usan el entorno GitHub `glowapp-qa-audit / qa-isolated`. El deploy preview requiere `QA_CLIENT_FIREBASE_PROJECT_ID=glowapp-qa-audit` y una cuenta `QA_CLIENT_FIREBASE_SERVICE_ACCOUNT` cuyo `project_id` coincida; modifica el `site` de Hosting solo en el checkout efímero del job y despliega al proyecto QA. El deploy live conserva el flujo de producción. Si falta la cuenta QA, si pertenece a otro proyecto o si no existe el sitio Hosting por defecto, el preview falla sin recurrir a producción.

**Validación de configuración al 2026-11-30:** GitHub CLI muestra el entorno QA aislado, pero no tiene secretos configurados allí. Firebase CLI local no tiene sesión autenticada (`firebase projects:list` devuelve “Failed to authenticate”). Las comprobaciones HTTP a `glowapp-qa-audit.web.app/__/firebase/init.json` y `glowapp-client-qa.web.app/__/firebase/init.json` dieron 404; esto no demuestra por sí solo si existe un sitio sin despliegue. No se ejecutó un deploy Firebase ni se modificaron recursos remotos. Quedan por cargar en el entorno QA los secretos de configuración Firebase Cliente y la cuenta de servicio QA, confirmar/crear el sitio Hosting del proyecto y ejecutar un preview. Hasta completar esa ejecución no se declara aislado ni desplegado el nuevo Hosting QA.

El cambio quedó en `main` como `9384a3b` y la ejecución de GitHub Actions `46389783245` terminó `SUCCESS`: análisis y pruebas de Cliente, Prestador y `glow_core` pasaron. Por ser un `push`, los jobs de build y deploy fueron omitidos; este resultado valida CI, no un nuevo artefacto ni un deploy Firebase.

