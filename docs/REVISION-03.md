# Waitdeck 0.3 · Guía de decisión

Candidata local del 27 de diciembre de 2026. La base es `diseno-negro-naranja` en `8e1c486`. El prototipo `208a4e6` sirve para comparar la guía.

## Probar sin hilos personales

1. Ejecuta `npm run build:preview` y abre `docs/preview/index.html` y `docs/preview/map.html` en español. También puedes iniciar `node bin/waitdeck.js --demo --no-open` y abrir la dirección local que muestra.
2. En «Checkout: Apple Pay» abre «Sugerencia». Con Grande, Separado y Rutina debe proponer dos entregas. Cambia a Compartido para ver cuándo conviene acordar una interfaz. El texto que edites se conserva al volver a esa pregunta en la misma página. Si cambia la revisión, las acciones quedan bloqueadas.
3. En una tarjeta o en la ronda pasa el texto al editor y comprueba que puedes revisarlo. El mapa mantiene el texto en el navegador. El envío desde el mapa dentro de 4747 queda para 0.3.1.
4. Ejecuta `npm test`. Los casos de decisión, silencios, límite de cuota, contraste y seguridad están en `test/`. Las mediciones del catálogo son opcionales. Una combinación de modelo, esfuerzo y herramienta desconocida queda pendiente. La importación se pierde al recargar la página.

## Medidas de la revisión

Chrome en Windows, sesiones inventadas de la auditoría y página de demostración en español. Una captura por vista y tamaño en la pasada final. Cada número es la posición vertical en píxeles desde el borde superior de la ventana. La tarjeta se mide al cargar y el consejo después de abrir la guía y seleccionar Grande, Separado y Rutina.

| Ventana | Tarjeta anterior | Tarjeta actual | Consejo del prototipo | Consejo del mapa | Paso propuesto en el mapa | Consejo en ronda |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 390 × 844 | 1228 | 492 | 807 | 243 | 325 | 291 |
| 700 × 930 | 889 | 460 | 769 | 229 | 289 | 277 |
| 1440 × 1000 | 609 | 607 | 199 | 311 | 393 | 278 |

La guía de escritorio deja el árbol visible a su lado. En esa vista el consejo queda 112 px más abajo que en el diálogo del prototipo. A 320, 390, 700, 768 y 1440 px no hubo desplazamiento horizontal de la página. Los botones de la guía, los selectores y los accesos principales medidos alcanzan 44 × 44 px. La galería y las medidas quedan en `evidence-local/`, fuera de Git. No hay puntuación de Antiwebslop.

En la demo de 4747 la primera tarjeta apareció en y=411. Se comprobó el refresco del servicio de mapa en un puerto temporal con un adaptador de prueba. Se verificaron la conservación del foco, el bloqueo al cambiar de revisión incluso con el ratón pulsado y la ausencia de peticiones POST al editar y pasar un borrador. Sin sesiones reales, permisos habilitados ni envíos a agentes. Falta probar en el marco integrado de T3 y en dispositivos físicos.

## Decisiones de implementación

- Se considera reciente una edición de código de hace 15 minutos o menos. Hacen falta dos hilos trabajando. Se omiten rutas relativas, archivos generados y archivos de bloqueo. El silencio sigue al archivo durante 30 días aunque cambien los participantes.
- El 80 % de consumo en una ventana vigente solo frena una propuesta de paralelizar. Un bloqueo por cuota se atribuye al hilo interrumpido. Un permiso en cualquier hijo abierto tiene prioridad en la guía.
- El catálogo usa puntos porcentuales de cuota semanal para toda la muestra. Si no se midieron, el valor es nulo. La procedencia local la declara quien importa el archivo. Las fuentes enlazadas orientan sobre cómo organizar el trabajo y no acreditan rendimientos.
- La plantilla del mapa y cada página con idioma fijado quedan por debajo de 60 000 bytes. La versión automática incluye los once idiomas para seguir al anfitrión y ocupa unos 109 kB.

## Piloto pendiente

Cinco días, 20 hilos distintos, una valoración por hilo. En los días 1 y 2 usar solo lectura. En los días 3 a 5, solo con autorización expresa, habilitar `--allow-replies` en la bandeja de 4747 y revisar cada envío. El mapa sigue sin enviar borradores.

Registrar solo día, número correlativo, regla y resultado (útil, inútil, erróneo o ignorado). Omitir textos, rutas e identificadores reales. Contar una sola vez cada resultado adverso. Con 7 o más de 20 se supera el 30 % y se detiene la publicación para recortar las reglas y repetir las pruebas. Con 6 de 20 no se supera. Si faltan valoraciones, el piloto queda incompleto. Cualquier envío involuntario detiene la prueba.
