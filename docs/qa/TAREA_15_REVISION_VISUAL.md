# Tarea 15 — Revisión visual y accesibilidad autenticada

**Fecha del avance:** 2 de diciembre de 2026  
**Entorno:** Railway QA aislado (`qa-isolated`)  
**Estado:** PARCIAL; la revisión autenticada multidispositivo se ejecutó, pero hay errores de backend y recursos pendientes de resolver o aceptar formalmente.

## Evidencia de acceso antes de autenticarse

Se inspeccionó la pantalla de acceso de QA en navegador real en viewports de 390×844 (móvil), 768×1024 (tablet) y 1365×900 (escritorio), y se consultó el árbol de accesibilidad de Flutter Web. No se detectó desbordamiento horizontal en esos tamaños. En móvil la tarjeta ocupa casi todo el ancho útil, con campos y acciones visibles; en tablet el recorte del fondo deja parcialmente cortado el texto superior de la imagen; en escritorio queda bastante espacio alrededor de una tarjeta centrada. La inspección fue visual dentro de la sesión del navegador; las capturas aún no se guardaron como artefactos del repositorio.

Con la semántica accesible habilitada, el árbol expone título, correo, contraseña, mostrar contraseña, recuperar contraseña, iniciar sesión, acceso Google, crear cuenta y términos. La secuencia de Tab recorrió correo → contraseña → mostrar contraseña → recuperar contraseña → iniciar sesión → Google → crear cuenta → términos. La evidencia visual disponible no permite confirmar un indicador de foco suficientemente perceptible; requiere nueva comprobación al reanudar la sesión.

## Hallazgo de consola

En la consola del navegador QA apareció:

```text
[GSI_LOGGER]: The given origin is not allowed for the given client ID.
```

El acceso por Google no puede considerarse validado mientras el origen QA no esté autorizado para ese cliente OAuth. No se modificó la configuración OAuth. La consola inicial no mostró errores de carga de CanvasKit ni fuentes en esta sesión. Los errores repetidos de medios vistos en capturas anteriores no se reprodujeron durante esta inspección.

## Revisión autenticada — 2 de diciembre de 2026

La sesión QA autenticada se inspeccionó en 390×844 (móvil), 768×1024 (tablet) y 1365×900 (escritorio), conservando abierta la sesión. Se revisaron inicio, perfil, citas, configuración, aviso de privacidad y Habeas Data. No se cambiaron consentimiento biométrico, preferencias, direcciones ni otros datos del usuario.

| Pantalla | Resultado visual/funcional | Estado |
|---|---|---|
| `/home` | El mapa y mosaicos cargaron en los tres tamaños; no se observó desbordamiento horizontal. “Ver lista” mostró “No hay prestadores en este radio” y ofreció ampliar la búsqueda; no había fixture QA disponible. Un botón del buscador carece de nombre accesible en el árbol semántico. | Parcial; flujo mapa/lista usable, falta fixture y etiqueta accesible |
| `/profile` | Perfil visible en los tres tamaños. La carga de direcciones falla con HTTP 500; “Reintentar” volvió a fallar. | Bloqueada en direcciones |
| `/my-bookings` | Pestañas Próximas/Historial, estados vacíos y botón “Explorar Prestadores” visibles; sin citas QA que mostrar. Revisada en móvil y escritorio. | Aprobación visual parcial; requiere fixture para flujo de reserva |
| `/settings` | Pantalla visible en escritorio. Carga de preferencias devuelve HTTP 500. Los controles de analítica/diagnóstico estaban apagados y no se modificaron. | Bloqueada en preferencias |
| `/privacy` | Aviso completo, legible y adaptable; sin desbordamiento horizontal en móvil, tablet o escritorio. | Aprobada visualmente |
| `/habeas-data` | No se pudo consultar el estado biométrico; la interfaz informa que se recargue antes de cambiarlo y mantiene el control deshabilitado. | Bloqueada; se mantuvo fail-closed |

### Recursos, consola y entorno

- El endpoint de salud de la API respondió HTTP 200, `pgAvailable=true`, `servingFabricatedData=false`, `dbMode=postgres`; registraba 83 migraciones y última aplicación el 2 de diciembre de 2026 a las 13:24:54 UTC. Los servicios API y cliente están desplegados desde la rama `qa/phase2-oauth-hardening-20261202`, commit backend `f5e8e45`.
- Se observó un 404 reproducible para `fonts/notosanssymbols2/v24/I_uyMoGduATTei9eI8daxVHDyfisHr71-vrgfE71.woff2`. Un WOFF2 de `fonts/notosanssymbols/v43/` presente en el build respondió 200. En la consola este recurso faltante se reporta como aviso repetido de fuente; no impidió dibujar las pantallas.
- La consola de la sesión autenticada no mostró errores JavaScript bloqueantes en el momento revisado. En la revisión de acceso anterior sí apareció `[GSI_LOGGER]: The given origin is not allowed for the given client ID`; el inicio Google sigue sin validarse.
- Railway QA tiene dos servicios PostgreSQL activos y la API declara conectividad saludable. No se pudo consultar RailQL porque no está habilitado para esta cuenta, y el endpoint de diagnóstico de esquema exige autenticación administrativa. Por ello no se atribuye una causa raíz a los HTTP 500 ni se afirma que las migraciones afectadas estén ausentes.
- La inspección visual se realizó directamente en navegador, pero las capturas no se exportaron como archivos del repositorio.

### Hallazgos abiertos

| ID | Hallazgo | Prioridad | Evidencia/estado |
|---|---|---|---|
| T15-01 | Preferencias de usuario responden HTTP 500. | Alta | Reproducido al abrir Configuración; requiere logs autorizados para determinar la causa. |
| T15-02 | Direcciones de entrega responden HTTP 500. | Alta | Reproducido al abrir Perfil y al reintentar; requiere logs autorizados. |
| T15-03 | No se consulta el estado del consentimiento biométrico. | Alta | Pantalla conserva el control deshabilitado y falla cerrada; no se alteró el consentimiento. |
| T15-04 | Fuente Noto Sans Symbols 2 solicitada por Flutter responde 404. | Baja | URL exacta 404; un asset vecino incluido responde 200. |
| T15-05 | Control del buscador sin etiqueta accesible. | Media | Corrección de código en `integration/f2-firebase-auth` (`d16b3f7`): tooltip accesible “Buscar estilistas o servicios”; suite Flutter Cliente 170/170 aprobada después del cambio. La verificación autenticada del árbol semántico post-fix todavía no se capturó. |
| T15-06 | Acceso Google no validado para el origen QA. | Media | Mensaje GSI de origen no autorizado en la revisión de login anterior. |

### Pendiente para cierre

- Obtener logs HTTP/runtime de QA o habilitar acceso de solo lectura a esa fuente; diagnosticar y corregir los 500 de preferencias/direcciones/consentimiento.
- Corregir o aceptar formalmente el asset 404 y la etiqueta accesible faltante.
- Validar Google OAuth cuando el origen QA esté autorizado.
- Adjuntar capturas verificables exportadas para cada tamaño y revisar nuevamente los flujos afectados.

La tarea permanece parcial; los hallazgos sin resolver están registrados y ninguno se acepta por omisión. No se desplegaron cambios ni se tocó producción.

### Corrección de etiqueta accesible del buscador — 3 de diciembre de 2026

Se añadió un `Tooltip` al control de búsqueda de prestadores para que lectores de pantalla tengan un nombre (“Buscar estilistas o servicios”), sin cambiar la acción ni la apariencia. El cambio está en PR #295, commit `d16b3f7`. `flutter test --no-pub --reporter expanded` en `apps/glow_client` pasó **170/170**. No se repitió la sesión visual autenticada, por lo que T15-05 queda corregido en código y pendiente de confirmación visual. Tarea 15 sigue **PARCIAL** por errores HTTP 500 en perfil/preferencias, fuente 404 y capturas/exportación pendientes.

## Mapa de pantallas a verificar después del acceso

Derivado estáticamente de `apps/glow_client/lib/main.dart`; la existencia de una ruta no equivale a que la pantalla haya pasado la revisión visual:

| Ruta | Pantalla/objetivo | Estado de revisión autenticada |
|---|---|---|
| `/home` | Inicio y catálogo de prestadores | Revisada en tres tamaños; sin fixture, control sin etiqueta |
| `/profile` | Perfil de usuario y datos personales | Revisada en tres tamaños; direcciones con HTTP 500 |
| `/my-bookings` | Historial de reservas | Revisada en móvil y escritorio; estado vacío, sin fixture |
| `/my-glow` | Panel de cuenta Glow | No inspeccionada |
| `/settings` | Configuración y cierre de sesión | Revisada en escritorio; preferencias con HTTP 500 |
| `/privacy` | Política y opciones de privacidad | Revisada en tres tamaños; lectura adaptable |
| `/habeas-data` | Consentimiento y Habeas Data | Revisada; consulta de estado no disponible, control seguro deshabilitado |
| `/booking` | Flujo de reserva; solo si el catálogo QA ofrece fixture disponible | No se pudo recorrer; catálogo sin fixture |

La tabla consolida las rutas previstas y su estado observado. `/my-glow` sigue pendiente de revisión; `/booking` no pudo recorrerse porque el catálogo no tiene fixture disponible. La existencia de una ruta no equivale a que su flujo haya pasado.
