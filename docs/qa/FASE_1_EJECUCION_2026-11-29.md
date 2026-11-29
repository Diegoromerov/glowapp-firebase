# Ejecución de Fase 1 — reproducibilidad y builds Cliente

**Fecha:** 29 de noviembre de 2026 (America/Bogota)  
**Repositorio:** `Diegoromerov/glowapp-firebase`  
**Baseline local:** `57c22ef3e8d8819be59700047a02c4bc57930909`; **corrida QA más reciente:** `46243426037`, código `58f23a6`.
**Alcance:** `apps/glow_client` y dependencia `packages/glow_core`  
**Estado:** CI, APK y bundle web completados; manifiesto fusionado inspeccionado desde el APK. Fase 1 cerrada para reproducibilidad y empaquetado. No se desplegó. Las pruebas funcionales de Fase 2+ quedan condicionadas a verificar staging: ambos health endpoints examinados reportaron `env=production`.

## Entorno

- Git 2.55.0.windows.2; Flutter stable 3.47.9; Dart 3.13.7.
- Melos 6.2.0 (igual a CI), ejecutado desde un paquete local aislado porque el lanzador global del entorno reportaba 6.3.3.
- Checkout sparse del baseline `57c22ef`; los cambios correctivos posteriores se hicieron directamente en `main` y validaron en CI. Artefactos y temporales locales están bajo `work/`.
- Comandos de Flutter se ejecutaron con `--no-pub` luego de bootstrap y con `APP_AUDIENCE=client`.

## Resultados

| Control | Resultado | Evidencia |
|---|---|---|
| Bootstrap | PASA | Melos bootstrap `--scope=glow_client --include-dependencies`: `glow_core` y `glow_client` resueltos; 2 paquetes. |
| Analyze | PASA con deuda | `flutter analyze --no-pub --no-fatal-infos --no-fatal-warnings` en ambos paquetes: exit 0; reportó 477 issues agregados, principalmente deprecaciones y warnings por imports no usados. El comando tolera warnings/infos, por lo que no se considera analyzer limpio. |
| Tests | PASA | `flutter test --no-pub` en ambos paquetes: 145 pruebas Cliente + 10 Core, todas aprobadas. No se usaron servicios externos; logs muestran fallback configurado a staging. |
| Web release | PASA (local + CI) | Local: compilación detallada `flutter build web --release --dart-define=APP_AUDIENCE=client --dart-define=API_URL=https://glowapp-api-staging-staging.up.railway.app --no-pub`; 92.9 s; 50,353,528 B. CI: bundle descargado del run `46232124899`, 50,352,261 B; `flutter_bootstrap.js` 14,541 B y `main.dart.js` 5,438,987 B. Ambos contienen el endpoint staging-staging y excluyen el host de producción por defecto. |
| APK release | PASA en CI | Run `46237407877`, commit `857cf5b`; APK 126.2 MiB (aprox. 132.3 MB); ZIP `glow-client-apk` 61,560,248 B, digest SHA-256 `5dc54be736112d81ffddd5f15c8d4a84f20fdfa2813c90d212725f6416130884`, retenido por GitHub hasta 6 dic 2026. APK QA firmado con keystore efímero; no sirve para publicar ni actualizar instalación de producción. |
| APK y manifiesto Android fusionado | PASA con hallazgo residual | Run `46243426037`, código `58f23a6`; APK 126,154,806 B. Artifact ZIP 61,560,251 B, digest GitHub `sha256:56be5cebb653d23241c465b0b6df574d6c2e1bea4323108e7318c182d155f6fd`. Descargado a disco D: e inspeccionado como Android binary XML. Firmado con keystore efímero QA; no publicable. `RECORD_AUDIO` aparece en el manifiesto fusionado, aunque el cliente configura `enableAudio:false` y solo captura imágenes fijas. |
| Publicación | NO EJECUTADA | Run manual CI `46235837835` en `main`, `app=cliente`, `canal=staging`, `deploy=false`; jobs Deploy cliente y Prestador omitidos. No hubo publicación. |

## Evidencia CI complementaria — 29 de noviembre de 2026

- Corrida de build: [46235837835](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46235837835), SHA `6270b9e1f4548f840c2543085b57d63041ca0e46`; Analyze & Tests, build web, build APK y upload terminaron exitosamente; jobs Deploy omitidos.
- Revalidación de los documentos actuales: [46237407877](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46237407877), SHA `857cf5b569a2147c5aae36df8e13577da11438e0`; Analyze & Tests, build web y APK y upload terminaron exitosamente; jobs Deploy omitidos.
- En esta revalidación, APK 126.2 MiB; artifact de 61,560,248 B con digest `sha256:5dc54be736112d81ffddd5f15c8d4a84f20fdfa2813c90d212725f6416130884`, expira el 6 dic 2026. El SHA-256 reportado es del ZIP del artefacto, no del APK extraído.
- Artefacto del run final `glow-client-apk`: 61,560,248 B comprimido; digest GitHub `sha256:5dc54be736112d81ffddd5f15c8d4a84f20fdfa2813c90d212725f6416130884`; expira el 6 de diciembre de 2026. La clave de firma es efímera QA.
- El APK inicial no llegó a empaquetarse porque R8 agotó heap con la configuración previa; se elevó `org.gradle.jvmargs` a `-Xmx4G`. La siguiente corrida confirmó otra falla distinta: `storeFile` ausente porque CI escribía `key.properties` en `android/`, mientras Gradle lo busca en `android/app/`. La ruta y keystore del workflow se corrigieron en `6270b9e`; el siguiente build pasó.
- La configuración Android se generó desde secretos Firebase de cliente ya existentes y se validó contra package `com.glowapp.glow_client`, project ID, app ID, API key y sender ID; no se imprimieron valores secretos. No existe `GOOGLE_SERVICES_JSON` consolidado ni `KEYSTORE_BASE64`, así que la corrida QA usó JSON derivado y firma efímera, solo con `deploy=false` y canal staging.
- Build web del mismo run completado; el artefacto CI anterior `46232124899` permitió inspeccionar contenido extraído y confirmar endpoint staging-staging, excluyendo el host de producción.
- El log release indica build APK de 126.2 MiB; conserva warnings de Java source/target 8 obsoletos, APIs deprecated en dependencias y aviso de transición de acciones GitHub a Node 24.
- Artefacto `glow-client-web` (17,158,030 B comprimido; 50,352,261 B extraído). Se verificaron `flutter_bootstrap.js` y `main.dart.js`; el bundle tiene endpoint `glowapp-api-staging-staging.up.railway.app` y no el endpoint de producción.
- Run previo `46232124899`: el job Android aún omitía APK porque `GOOGLE_SERVICES_JSON` consolidado estaba vacío. Ese bloqueo quedó corregido después al derivar el JSON de secretos Firebase disponibles; el resultado final está en `46237407877`.

## Hallazgos de build y configuración

1. **Configuración Firebase y firma de QA (corregido para CI QA, P2).** No estaba el secreto consolidado `GOOGLE_SERVICES_JSON`; el workflow ahora deriva el JSON de los secretos de cliente ya configurados y comprueba que coincide con su app Android. Sin `KEYSTORE_BASE64`, crea keystore efímero solo en builds no-live sin deploy; el APK no puede publicarse ni actualizar instalaciones firmadas con la clave productiva. La ruta de ambos archivos quedó alineada con `apps/glow_client/android/app`.
2. **Deuda de análisis (P2, E2).** 477 findings en cliente + core, incluidos imports no usados (warnings) y APIs deprecadas (infos). No se aplicó autofix masivo: requiere separar cambios sin relación y priorizar antes de corregir. Analyze termina con código cero porque el comando CI local usa `--no-fatal-infos --no-fatal-warnings`.
3. **Dependencias web con incompatibilidad WASM (P3, E2).** El dry-run de Flutter menciona `flutter_secure_storage_web` por imports de `dart:html`/`dart:js_util`, y casts/checks JS en `rive_common`. El bundle web estándar sí se generó; no se evaluó build WASM.
4. **Compatibilidad Gradle/AGP/Kotlin (P2, E2).** Android usa Gradle 9.1/AGP 9 y emite avisos de Kotlin plugin `2.2.20` frente al Kotlin embebido `2.2.0`, opciones `android.builtInKotlin=false` y `android.newDsl=false` deprecadas, y plugins (`mobile_scanner`, `rive_common`, `share_plus` y plugins Flutter) que usan `org.jetbrains.kotlin.android` deprecado. La compilación Android completó en CI; Gradle advierte incompatibilidad futura con Gradle 10/AGP 10.

## Inspección Android disponible

El APK del run `46243426037` contiene package `com.glowapp.glow_client`, version 1.0.0 (code 1), minSdk 24 y targetSdk 36. `allowBackup=false`; `debuggable` y `usesCleartextTraffic` no están explícitos (Android aplica valores por defecto). Permisos fusionados: `INTERNET`, `CAMERA`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS`, `USE_BIOMETRIC`, `RECORD_AUDIO`, `ACCESS_NETWORK_STATE`, `USE_FINGERPRINT`, `VIBRATE`, `WAKE_LOCK`, `com.glowapp.glow_client.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`, `com.google.android.c2dm.permission.RECEIVE` y `com.google.android.providers.gsf.permission.READ_GSERVICES`.

MainActivity es exported para launcher, App Link HTTPS `glowapp-client.web.app` con `autoVerify=true` y esquema `glowapp`. Firebase Auth agrega `GenericIdpActivity` y `RecaptchaActivity` exportadas con esquemas restringidos `genericidp://firebase.auth/` y `recaptcha://firebase.auth/`. Las demás actividades revisadas no son exported; los receivers exported encontrados requieren permisos de sistema/Google; providers y servicios no son exported salvo `RevocationBoundService`, protegido con permiso Google de revocación. No se ejecutó recorrido en dispositivo.

Hallazgo **A-01 / P2: permiso RECORD_AUDIO innecesario**. El manifiesto de `camera_android-0.10.12` lo declara. La pantalla de captura usa `CameraController(... enableAudio:false)` y `takePicture()`; no se encontró `startVideoRecording`. Se intentó excluirlo mediante manifest merger selector, pero el APK de la corrida `46243426037` conserva el permiso. Por tanto, la exclusión no está corregida; el intento de configuración se retiró del manifiesto fuente para no dejar una regla inefectiva. Investigar el mecanismo compatible con la versión concreta de AGP/plugin y volver a compilar antes de considerar resuelto.

## Espacio y artefactos

La primera compilación consumió el espacio libre de C:; el error de LLVM fue confirmado como `No space left on device` durante `mergeReleaseNativeDebugMetadata`. Los temporales de `apps/glow_client/build` (aprox. 1.8 GB tras el intento) se movieron a `work/client-build-tmp` en C: dentro del espacio de trabajo enlazado al build; D: conserva unos 6.5 GB libres. Al cierre, C: volvió a mostrar unos 203 MB libres. Build web preservado. No se encontró APK en `build/app/outputs`. C: tenía unos 196 MB libres al último chequeo; D: unos 6.5 GB.

## Decisión y siguiente paso

Fase 1 queda **cerrada en reproducibilidad, analyze/tests y builds**: bootstrap, tests cliente/core, web release y APK release CI aprobados. Analyze mantiene 477 findings tolerados por el comando. APK firmado con clave QA efímera y no publicable. La inspección E2 del APK completó; `RECORD_AUDIO` queda como hallazgo residual A-01/P2. CI más reciente `46243426037` aprobó Analyze & Tests, build web y APK; no se desplegó.

Los endpoints `/api/health` de `glowapp-api-staging.up.railway.app` y `glowapp-api-staging-staging.up.railway.app` respondieron HTTP 200 con `env=production`. La configuración versionada del backend `Diegoromerov/belleza-app/railway.yml` declara staging como intención y aclara que el entorno real debe existir aparte en Railway; no demuestra aislamiento de base de datos. No se ejecutaron flujos de cliente ni llamadas que lean o escriban datos. Gate para las pruebas dinámicas de Fase 2+: confirmar por configuración/operación que el endpoint y DB son QA aislado y disponer de cuenta descartable.
