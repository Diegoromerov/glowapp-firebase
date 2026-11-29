# Ejecución de Fase 1 — reproducibilidad y builds Cliente

**Fecha:** 29 de noviembre de 2026 (America/Bogota)  
**Repositorio:** `Diegoromerov/glowapp-firebase`  
**SHA fuente local:** `57c22ef3e8d8819be59700047a02c4bc57930909`; **validación CI más reciente:** `eafb7180fe667be8cdd697e5b0571f0541e7d1a9` (cambios posteriores en documentación QA, sin cambios de código cliente)  
**Alcance:** `apps/glow_client` y dependencia `packages/glow_core`  
**Estado:** parcial; bootstrap, análisis, tests y bundle web completados; APK y manifiesto fusionado bloqueados por falta de configuración Firebase Android. No se desplegó.

## Entorno

- Git 2.55.0.windows.2; Flutter stable 3.47.9; Dart 3.13.7.
- Melos 6.2.0 (igual a CI), ejecutado desde un paquete local aislado porque el lanzador global del entorno reportaba 6.3.3.
- Checkout sparse, limpio, detached en `57c22ef`. Artefactos y temporales están bajo `work/`; el directorio `apps/glow_client/build` apunta a esos temporales mediante junction para no llenar C:.
- Comandos de Flutter se ejecutaron con `--no-pub` luego de bootstrap y con `APP_AUDIENCE=client`.

## Resultados

| Control | Resultado | Evidencia |
|---|---|---|
| Bootstrap | PASA | Melos bootstrap `--scope=glow_client --include-dependencies`: `glow_core` y `glow_client` resueltos; 2 paquetes. |
| Analyze | PASA con deuda | `flutter analyze --no-pub --no-fatal-infos --no-fatal-warnings` en ambos paquetes: exit 0; reportó 477 issues agregados, principalmente deprecaciones y warnings por imports no usados. El comando tolera warnings/infos, por lo que no se considera analyzer limpio. |
| Tests | PASA | `flutter test --no-pub` en ambos paquetes: 145 pruebas Cliente + 10 Core, todas aprobadas. No se usaron servicios externos; logs muestran fallback configurado a staging. |
| Web release | PASA (local + CI) | Local: compilación detallada `flutter build web --release --dart-define=APP_AUDIENCE=client --dart-define=API_URL=https://glowapp-api-staging-staging.up.railway.app --no-pub`; 92.9 s; 50,353,528 B. CI: bundle descargado del run `46232124899`, 50,352,261 B; `flutter_bootstrap.js` 14,541 B y `main.dart.js` 5,438,987 B. Ambos contienen el endpoint staging-staging y excluyen el host de producción por defecto. |
| APK release | BLOQUEADO | Primer intento local falló en NDK/LLVM al escribir símbolos por falta de espacio; al reintentar, Gradle llegó a `processReleaseGoogleServices` y falló porque no existe `apps/glow_client/android/app/google-services.json`. En CI run `46232124899`, el log confirma `GOOGLE_SERVICES_JSON` vacío, el paso `Build Android APK (Release)` omitido y ausencia de APK en upload. No se creó configuración ficticia. |
| Manifiesto Android fusionado | N/V | `:app:processReleaseMainManifest` falló porque depende de la salida de `processReleaseGoogleServices`; excluir esa tarea no permitió calcular `extractDeepLinksRelease`. No hay manifiesto release para inspeccionar. |
| Publicación | NO EJECUTADA | Corrida manual CI `46232124899` en `main`, `app=cliente`, `canal=staging`, `deploy=false`; jobs Deploy cliente y Prestador quedaron omitidos. No hubo publicación. |

## Evidencia CI complementaria — 29 de noviembre de 2026

- Run: [46232124899](https://github.com/Diegoromerov/glowapp-firebase/actions/runs/46232124899), SHA `eafb7180fe667be8cdd697e5b0571f0541e7d1a9`; Analyze & Tests y Build glow_client terminaron exitosamente. Los jobs de despliegue quedaron omitidos.
- Artefacto `glow-client-web` (17,158,030 B comprimido; 50,352,261 B extraído). Se verificaron `flutter_bootstrap.js` y `main.dart.js`; el bundle tiene endpoint `glowapp-api-staging-staging.up.railway.app` y no el endpoint de producción.
- El job Android confirma que `GOOGLE_SERVICES_JSON` está vacío; por ello omite el build APK. `upload-artifact` advierte que el APK no existe. No hubo APK ni manifiesto Android fusionado.

## Hallazgos de build y configuración

1. **APK condicionado a secreto Firebase ausente (bloqueo P2, E1/E2).** El plugin Google Services exige un archivo por variante. El workflow genera `google-services.json` desde el secreto `GOOGLE_SERVICES_JSON` y omite el paso de APK cuando no existe. Este entorno no tiene ese archivo ni acceso a los valores secretos. Requisito para continuar: proporcionar configuración Firebase Android no secreta/permitida para build QA o ejecutar APK mediante CI con secreto presente y `deploy=false`.
2. **Deuda de análisis (P2, E2).** 477 findings en cliente + core, incluidos imports no usados (warnings) y APIs deprecadas (infos). No se aplicó autofix masivo: requiere separar cambios sin relación y priorizar antes de corregir. Analyze termina con código cero porque el comando CI local usa `--no-fatal-infos --no-fatal-warnings`.
3. **Dependencias web con incompatibilidad WASM (P3, E2).** El dry-run de Flutter menciona `flutter_secure_storage_web` por imports de `dart:html`/`dart:js_util`, y casts/checks JS en `rive_common`. El bundle web estándar sí se generó; no se evaluó build WASM.
4. **Compatibilidad Gradle/AGP/Kotlin (P2, E2).** Android usa Gradle 9.1/AGP 9 y emite avisos de Kotlin plugin `2.2.20` frente al Kotlin embebido `2.2.0`, opciones `android.builtInKotlin=false` y `android.newDsl=false` deprecadas, y plugins (`mobile_scanner`, `rive_common`, `share_plus` y plugins Flutter) que usan `org.jetbrains.kotlin.android` deprecado. Gradle advierte incompatibilidad futura con Gradle 10/AGP 10; el build ya quedó bloqueado antes por espacio/Firebase, así que esta advertencia no se clasifica como fallo de compilación actual.

## Inspección Android disponible

El manifiesto fuente `apps/glow_client/android/app/src/main/AndroidManifest.xml` declara INTERNET, CAMERA, ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, POST_NOTIFICATIONS y USE_BIOMETRIC; desactiva backup y expone MainActivity para launcher. Define App Link HTTPS verificado para `glowapp-client.web.app` y esquema `glowapp`. Es evidencia E1 del manifiesto fuente. Se intentó generar el manifiesto de release con Gradle, incluso excluyendo `processReleaseGoogleServices`; AGP 9 aún requería la salida de dicha tarea para extraer deep links. No se consiguió manifiesto fusionado, y plugins podrían añadir permisos/metadata.

## Espacio y artefactos

La primera compilación consumió el espacio libre de C:; el error de LLVM fue confirmado como `No space left on device` durante `mergeReleaseNativeDebugMetadata`. Los temporales de `apps/glow_client/build` (aprox. 1.8 GB tras el intento) se movieron a `work/client-build-tmp` en C: dentro del espacio de trabajo enlazado al build; D: conserva unos 6.5 GB libres. Al cierre, C: volvió a mostrar unos 203 MB libres. Build web preservado. No se encontró APK en `build/app/outputs`. C: tenía unos 196 MB libres al último chequeo; D: unos 6.5 GB.

## Decisión y siguiente paso

La Fase 1 local queda **parcial**: bootstrap, tests y bundle web completo pasan; analyzer termina con tolerancia y reporta deuda; APK y manifiesto fusionado no verificables por falta de `GOOGLE_SERVICES_JSON`. La primera recompilación web instrumentada llegó a exit 0 pero su salida estaba incompleta (faltaban bootstrap y entrypoint); la segunda compilación detallada completó ambos archivos y validó los endpoints incorporados. Se consultó únicamente el endpoint `/api/health` de `glowapp-api-staging.up.railway.app` y el endpoint definido por CI `glowapp-api-staging-staging.up.railway.app`; ambos respondieron HTTP 200 con `env=production`, aunque con nombres de servicio distintos. Esto deja sin confirmar el aislamiento de staging, por lo que no se ejecutaron flujos de app ni llamadas con datos. No se desplegó. Obtener configuración Firebase Android válida para QA y aclarar el entorno seguro de API antes de avanzar con pruebas dinámicas. La CI en el SHA documental más reciente confirma el resultado del build web y la omisión del APK. Después repetir APK y revisar manifiesto fusionado, permisos, deep links, firma, configuración y tamaño. Mantener cualquier ejecución de Actions en app=cliente, canal=staging, `deploy=false`. Ninguna corrección funcional se consideró confirmada en esta fase.
