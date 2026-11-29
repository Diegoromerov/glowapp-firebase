# Ejecución de Fase 0 — preparación de auditoría Cliente

**Fecha:** 29 de noviembre de 2026  
**Repositorio:** `Diegoromerov/glowapp-firebase`  
**SHA congelado para la auditoría:** `7b807585206f5c87b8ab19258d9a3bbd9fec4726` (`main`)  
**Rama consultada al cierre:** `main` apuntaba a ese mismo SHA.  
**Estado:** preparación concluida con limitaciones registradas; Fase 1 aún no iniciada.

## 1. Alcance y fuente de verdad

- App bajo auditoría: `apps/glow_client` (`APP_AUDIENCE=client`).
- Dependencia compartida: `packages/glow_core`.
- CI, build, Firebase cliente y pruebas bajo revisión: `.github/workflows/apps-ci.yml`, `firebase.client.json`, `firestore-client.rules`, `apps/glow_client/firebase.json`.
- El `README.md` indica que el backend vive en `Diegoromerov/belleza-app`, pero el árbol de este repositorio también contiene una carpeta `backend/`. No asumiré que esa copia es la fuente productiva. Para contratos y controles backend de fases posteriores, confirmar el origen contra el repo matriz antes de usarla como evidencia.
- Se revisó el árbol en GitHub (3.959 entradas en el SHA de referencia). No existe `AGENTS.md` en raíz ni en `apps/`, `apps/glow_client/`, `packages/` o `packages/glow_core/`.

## 2. Línea base Git y CI

- SHA congelado: `7b807585206f5c87b8ab19258d9a3bbd9fec4726`, merge de documentación de estado de mapa.
- En ese SHA, GitHub devolvió **0 check runs y 0 workflow runs** asociados. No se debe atribuirle CI verde.
- El workflow más reciente consultado que sí corrió fue la ejecución manual **46205035203** en el SHA anterior `b2fe6d0806545e53c526c1227860463f7d85fd6d`. Su job de Analyze & Tests terminó exitoso para `glow_core` (5 pruebas) y `glow_provider` (23); `glow_client` quedó **skipped** porque se seleccionó Provider.
- Esa misma ejecución manual construyó y desplegó **glow_provider al ambiente production de Firebase Hosting** (jobs de build y deploy completados; despliegue ID 8137654179). El actor del workflow fue la cuenta del usuario. Este evento fue externo a la ejecución de esta Fase 0; no lo inicié ni lo repetí. Los jobs de build/deploy del Cliente quedaron skipped.
- Conclusión: antes de dar por validado el cliente hay que ejecutar su analyze/tests en el SHA que se audite. La última ejecución no valida Cliente.

### Configuración del workflow y prevención de despliegue

`.github/workflows/apps-ci.yml` usa Flutter stable **3.47.9**, Melos **6.2.0**, y acepta `app` (prestador/cliente/ambas), `deploy` (booleano, default false) y `canal` (preview/staging/live; default staging). El workflow permite despliegue live cuando se selecciona explícitamente; por eso la siguiente corrida de fase debe ser app=cliente, deploy=false, canal=staging, y verificar los inputs antes de iniciarla. No se inició workflow desde esta Fase 0.

La build del Cliente consume nombres de secretos de Actions para configuración Firebase, Google y firma Android, entre ellos `CLIENT_FIREBASE_API_KEY`, `CLIENT_FIREBASE_PROJECT_ID`, `CLIENT_FIREBASE_MESSAGING_SENDER_ID`, `CLIENT_FIREBASE_STORAGE_BUCKET`, `CLIENT_FIREBASE_WEB_APP_ID`, `CLIENT_FIREBASE_ANDROID_APP_ID`, `CLIENT_FIREBASE_IOS_APP_ID`, `GOOGLE_WEB_CLIENT_ID`, `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` y `GOOGLE_SERVICES_JSON`. El despliegue usa `CLIENT_FIREBASE_SERVICE_ACCOUNT`. Solo se inventariaron los nombres presentes en YAML; la conexión no permite inspeccionar valores ni confirmar presencia/configuración de secretos.

## 3. Herramientas locales y disponibilidad

| Herramienta | Encontrada | Evidencia / requisito |
|---|---|---|
| Git | Sí, 2.55.0.windows.2 | Salida de `git --version`. |
| Flutter | Sí, stable 3.47.9 | Coincide con la versión fijada en el workflow. |
| Dart | Sí, 3.13.7 | Dentro del constraint `>=3.0.0 <4.0.0` de los paquetes Flutter. |
| Melos | No | `melos` no está reconocido; el workflow activa 6.2.0. |
| Espacio en C: | No disponible | PowerShell informó **0 bytes libres** durante esta Fase 0. |

No hay checkout previo ni worktree adjunto a este chat. Intenté clonar `main` en `work/phase0-glowapp-firebase`; la descarga de objetos llegó a checkout parcial, pero el checkout falló por `No space left on device`. Git informó que clone tuvo éxito pero checkout falló. El SHA del clon es el congelado, pero el directorio de trabajo quedó incompleto y `git status` muestra cientos de archivos ausentes por esa interrupción; no es una copia limpia ni debe usarse para cambios o pruebas.

Un intento de sparse checkout no recuperó espacio. La herramienta local bloqueó la eliminación recursiva de la copia temporal incluso después de verificar que el destino exacto era el directorio creado para esta tarea. No insistí con comandos alternos de borrado. El directorio temporal se deja identificado; espacio libre siguió siendo 0 en la última lectura.

## 4. Entornos y accesos QA

- No hay worktree/repo adjunto ni cuentas QA, usuario de prueba o datos QA adjuntos a este chat.
- Los endpoints staging y producción están codificados como destinos en el workflow, pero no se autenticó contra ellos ni se comprobó su disponibilidad.
- La existencia y vigencia de las credenciales QA, secretos de Actions, service accounts de Firebase, cuenta sandbox de pagos y acceso a dispositivo/emulador no se pudieron confirmar desde las interfaces disponibles.
- No se usaron credenciales productivas, cuentas de usuario, pagos, correos ni datos personales.
- No se hizo petición a API ni mutación de datos. El único despliegue observado es el workflow Provider citado arriba, no ejecutado por esta Fase 0.

## 5. Matriz de preparación por flujo

| Grupo para fases 2–5 | Preparación mínima | Estado |
|---|---|---|
| Registro/login/recuperación | Cuenta QA Cliente, correo controlado y backend staging | Cuenta no proporcionada; staging no comprobado. |
| Sesión/consentimiento/borrado | Cuenta QA descartable y política de datos staging confirmada | Sin identidad QA ni contrato de borrado de backend confirmado. |
| Enlaces y permisos | Android emulador/dispositivo, navegador y dominio de staging | Herramientas/plataformas no inventariadas en esta sesión; recorrido pendiente. |
| Reserva/pago/cancelación/GlowStore | Datos QA aislados y credenciales sandbox del procesador | No proporcionados ni probados; prohibido sustituir por producción. |
| Seguridad multiusuario | Dos cuentas QA en tenants separados, JWT y backend staging | No proporcionados; repo fuente backend por aclarar. |
| Accesibilidad/rendimiento | Dispositivo representativo, lector de pantalla, teclado y red de prueba | No inventariado/medido; fase posterior. |

## 6. Decisiones y condiciones para iniciar Fase 1

1. Liberar almacenamiento hasta que el disco tenga espacio suficiente para un checkout, dependencias Flutter y artefactos temporales. La copia fallida no se considera reutilizable.
2. Hacer checkout limpio del SHA `7b807585206f5c87b8ab19258d9a3bbd9fec4726` o del SHA más reciente, recongelando el commit y comprobando `git status`.
3. Activar Melos 6.2.0 y usar Flutter 3.47.9; verificar bootstrap del scope `glow_client` + `glow_core`.
4. Confirmar que la próxima acción de CI selecciona solo Cliente, `deploy=false` y staging. Build y pruebas no implican deploy.
5. Obtener o crear credenciales QA de staging y sandbox con datos desechables; registrar solo el identificador de la cuenta QA, nunca contraseñas/tokens en el informe.
6. Resolver si el backend de evidencia será `Diegoromerov/belleza-app` o una ruta específica de este repo; respetar el README como indicio de source of truth hasta que se compare.

**Criterio de Fase 0:** línea base, reglas, scripts, versiones, accesos requeridos y bloqueos quedaron identificados. Preparación documental completada. El bloqueo de almacenamiento/Melos impide iniciar con seguridad la ejecución local de Fase 1.
