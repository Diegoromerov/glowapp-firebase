# Tarea 15 — Revisión visual y accesibilidad autenticada

**Fecha del avance:** 2 de diciembre de 2026  
**Entorno:** Railway QA aislado (`qa-isolated`)  
**Estado:** PARCIAL; no se inspeccionaron todavía pantallas autenticadas.

## Evidencia de acceso antes de autenticarse

Se inspeccionó la pantalla de acceso de QA en navegador real en viewports de 390×844 (móvil), 768×1024 (tablet) y 1365×900 (escritorio), y se consultó el árbol de accesibilidad de Flutter Web. No se detectó desbordamiento horizontal en esos tamaños. En móvil la tarjeta ocupa casi todo el ancho útil, con campos y acciones visibles; en tablet el recorte del fondo deja parcialmente cortado el texto superior de la imagen; en escritorio queda bastante espacio alrededor de una tarjeta centrada. La inspección fue visual dentro de la sesión del navegador; las capturas aún no se guardaron como artefactos del repositorio.

Con la semántica accesible habilitada, el árbol expone título, correo, contraseña, mostrar contraseña, recuperar contraseña, iniciar sesión, acceso Google, crear cuenta y términos. La secuencia de Tab recorrió correo → contraseña → mostrar contraseña → recuperar contraseña → iniciar sesión → Google → crear cuenta → términos. La evidencia visual disponible no permite confirmar un indicador de foco suficientemente perceptible; requiere nueva comprobación al reanudar la sesión.

## Hallazgo de consola

En la consola del navegador QA apareció:

```text
[GSI_LOGGER]: The given origin is not allowed for the given client ID.
```

El acceso por Google no puede considerarse validado mientras el origen QA no esté autorizado para ese cliente OAuth. No se modificó la configuración OAuth. La consola inicial no mostró errores de carga de CanvasKit ni fuentes en esta sesión. Los errores repetidos de medios vistos en capturas anteriores no se reprodujeron durante esta inspección.

## Pendientes para cerrar la tarea

- Iniciar sesión manualmente en la pestaña QA y revisar las pantallas autenticadas.
- Repetir revisión visual, teclado/foco, CSP/recursos y consola en móvil, tablet y escritorio.
- Guardar capturas verificables de las vistas autenticadas.
- Registrar defectos resueltos o excepciones aceptadas.
- Revisar la autorización del origen QA para el cliente OAuth de Google y validar el resultado, sin modificar esa configuración hasta que corresponda.

No se declara aprobada ninguna pantalla autenticada con la evidencia actual. No se tocó producción.
