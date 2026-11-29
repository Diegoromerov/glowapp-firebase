# Ejecución de Fase 0 — preparación de auditoría Cliente

**Fecha de verificación local:** 29 de noviembre de 2026 (America/Bogota)  
**Repositorio:** `Diegoromerov/glowapp-firebase`  
**Baseline auditado:** `7b807585206f5c87b8ab19258d9a3bbd9fec4726`  
**`main` al documentar:** `28075ff294428f157ab572dd9657d2f7d2fb3859` (avance documental sobre el baseline; código de la app sin cambio en ese commit).  
**Estado:** preparación local completada; gate técnico de Melos y accesos QA pendiente. Fase 1 no iniciada.

## 1. Alcance e instrucciones

- App Cliente: `apps/glow_client`; dependencia compartida: `packages/glow_core`.
- Alcance auxiliar: `.github/workflows/apps-ci.yml`, configuración Firebase Cliente y reglas de Firestore del Cliente.
- `README.md` indica que el backend fuente está en `Diegoromerov/belleza-app`, aunque este repo contiene una carpeta `backend/`. No asumir esa carpeta como fuente productiva; confirmar la fuente antes de revisar contratos backend.
- El checkout limpio se hizo en `work/phase0-glowapp-firebase-clean`, con sparse checkout (3,618 rutas registradas en el índice) y SHA `7b80758…`. `git status --porcelain` vacío; el checkout es shallow y detached.
- La copia anterior `work/phase0-glowapp-firebase` sigue incompleta por el intento previo y no se usa. No la eliminé.
- No se encontró `AGENTS.md` dentro de la copia del repo.

## 2. Git y CI

- El baseline congelado `7b80758…` no tiene check runs ni workflow runs asociados.
- La última ejecución consultada previamente fue el run manual `46205035203` en `b2fe6d0`: verificó Core (5 tests) y Provider (23 tests), omitió Cliente y desplegó Provider a Firebase Hosting production. Fue una acción externa ejecutada por la cuenta del usuario; no fue iniciada ni repetida en esta auditoría.
- El workflow fija Flutter stable 3.47.9 y Melos 6.2.0. Inputs manuales: app (default cliente), deploy (default false), canal (default staging). Push a main puede analizar y probar ambas apps; builds y publicación son manuales.
- La siguiente ejecución de Actions debe seleccionar Cliente y confirmar `deploy=false`, canal staging. La conexión no permite inspeccionar valores de secretos. El informe previo enumera sus nombres de configuración sin valores.

## 3. Herramientas y checkout local

| Herramienta | Resultado |
|---|---|
| Git | 2.55.0.windows.2 |
| Flutter | stable 3.47.9, coincide con CI |
| Dart | 3.13.7, compatible con constraint `>=3.0.0 <4.0.0` |
| Melos requerido | 6.2.0 |
| Melos ejecutable observado | 6.3.3, no coincide con CI |

C: tiene aproximadamente 2.0 GB libres tras el checkout. La copia nueva está limpia y fijada al SHA indicado. Se activó Melos 6.2.0 vía Pub; el lock global registra 6.2.0, pero el snapshot/lanzador existente devuelve 6.3.3 incluso después de reactivarlo. Se restauró el snapshot previo y se conservó una copia del snapshot 6.3.3 bajo el caché de Pub. No se eliminó nada de forma recursiva.

No se ejecutaron `melos bootstrap`, análisis, tests, builds ni despliegues en esta fase. La copia vieja incompleta permanece aparte; usar únicamente el checkout limpio una vez se recongele con la rama actual.

## 4. Accesos y flujos QA

No se adjuntaron cuentas Cliente QA, datos desechables, credenciales sandbox, dispositivos/emuladores ni un entorno staging verificado. No se autenticó contra APIs, ni se mutaron datos. Para fases 2–5 se necesitan cuenta de correo controlado; identidad QA descartable; dos cuentas/tenants para controles de autorización; datos staging y credenciales sandbox del proveedor de pagos. Para accesibilidad/rendimiento se requiere dispositivo representativo y herramientas de asistencia.

Nunca incluir contraseñas, tokens ni valores de secretos en el informe.

## 5. Gate de entrada a Fase 1

1. Actualizar/recongelar el SHA desde `main` y validar checkout limpio.
2. Corregir la discrepancia del lanzador para comprobar Melos **6.2.0** exactamente; no ejecutar bootstrap mientras reporte 6.3.3.
3. Verificar paquetes y dependencias Cliente/Core en el checkout limpio.
4. Si se usa Actions, elegir app=cliente, deploy=false, canal=staging y confirmar esos inputs antes de correr.
5. Fase 1 solo hará bootstrap, analyze, tests y builds locales sin publicar; cuentas QA se requieren antes de pruebas dinámicas de fases posteriores.
6. Confirmar repo fuente backend antes de usar evidencia backend.

**Criterio:** SHA, checkout, instrucciones, flujo CI y dependencias están identificados. La preparación está cerrada documentalmente; la puerta técnica para Fase 1 permanece cerrada hasta resolver Melos y recongelar desde main.