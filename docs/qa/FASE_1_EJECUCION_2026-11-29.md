# Ejecución de Fase 1 — reproducibilidad y builds Cliente

**Fecha:** 29 de noviembre de 2026 (America/Bogota)  
**Repositorio:** `Diegoromerov/glowapp-firebase`  
**SHA de baseline local:** `57c22ef3e8d8819be59700047a02c4bc57930909`; **validación CI:** `6270b9e1f4548f840c2543085b57d63041ca0e46`; **revalidación CI final:** `46237407877` en SHA `857cf5b569a2147c5aae36df8e13577da11438e0`
**Alcance:** `apps/glow_client` y dependencia `packages/glow_core`  
**Estado:** builds y pruebas CI completados; revisión binaria del manifiesto fusionado pendiente de extracción local. No se desplegó. La validación funcional queda abierta porque los endpoints examinados reportan `env=production`.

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
| Manifiesto Android fusionado | PENDIENTE | APK fue producido; no se pudo extraer e inspeccionar el manifiesto binario localmente porque este entorno no tiene `apkanalyzer`/`aapt` instalado y la descarga del artifact no pudo recuperarse con la URL temporal del conector. El manifiesto fuente E1 está inventariado abajo; falta evidencia E2 de la fusión/plugins. |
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

El manifiesto fuente `apps/glow_client/android/app/src/main/AndroidManifest.xml` declara INTERNET, CAMERA, ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, POST_NOTIFICATIONS y USE_BIOMETRIC; desactiva backup y expone MainActivity para launcher. Define App Link HTTPS verificado para `glowapp-client.web.app` y esquema `glowapp`. Es evidencia E1. El release APK CI ya existe, pero falta extraer su manifiesto fusionado para confirmar permisos/metadata que agregan plugins; `apkanalyzer`/`aapt` no están instalados localmente y la URL temporal devuelta para descarga del artifact expiró antes de poder obtener el ZIP.

## Espacio y artefactos

La primera compilación consumió el espacio libre de C:; el error de LLVM fue confirmado como `No space left on device` durante `mergeReleaseNativeDebugMetadata`. Los temporales de `apps/glow_client/build` (aprox. 1.8 GB tras el intento) se movieron a `work/client-build-tmp` en C: dentro del espacio de trabajo enlazado al build; D: conserva unos 6.5 GB libres. Al cierre, C: volvió a mostrar unos 203 MB libres. Build web preservado. No se encontró APK en `build/app/outputs`. C: tenía unos 196 MB libres al último chequeo; D: unos 6.5 GB.

## Decisión y siguiente paso

La Fase 1 deja **bootstrap, analyze, tests, web release y APK release CI aprobados**. Analyze aún reporta 477 findings tolerados por el comando. El APK está firmado con clave temporal QA, no es publicable. Queda pendiente la inspección binaria del manifiesto fusionado. Se consultó únicamente `/api/health` en `glowapp-api-staging.up.railway.app` y `glowapp-api-staging-staging.up.railway.app`; ambos respondieron HTTP 200 con `env=production`, aunque con nombres de servicio distintos. Esto deja sin confirmar el aislamiento de staging, por lo que no se ejecutaron flujos de app ni llamadas con datos. No se desplegó. Antes de avanzar a pruebas dinámicas, confirmar por evidencia que el host/ambiente es QA aislado. Mantener cualquier CI manual en `app=cliente`, `canal=staging`, `deploy=false`. Ninguna corrección funcional de producto se consideró confirmada en esta fase; sí se corrigieron el pipeline de configuración Firebase/firma y el heap para habilitar build. Los informes QA se guardaron en main con commit `7eb781d9`; como ese commit solo cambió documentación, el run completo `46237407877` sobre `857cf5b` sigue siendo la evidencia válida del código probado.
