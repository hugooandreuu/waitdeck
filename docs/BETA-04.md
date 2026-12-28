# Prueba privada de Waitdeck 0.4.0-beta.1

Esta candidata sirve para evaluar decisiones entre hilos. Las recomendaciones de respuesta proceden del agente que hizo la pregunta. La persona elige y revisa cada respuesta. No se asignan tareas, se reanudan colas ni se seleccionan modelos automáticamente.

## Probar con tus hilos de T3 Code

Con T3 abierto en el mismo ordenador, ejecuta `node bin/waitdeck.js --t3-only --port 0` desde esta copia. Se abrirá una pestaña local. Busca **Solo lectura** bajo Waitdeck. Comprueba los pendientes de un proyecto conocido, abre una ronda y revisa el destino. Puedes preparar una respuesta y copiarla. Si decides usarla, pégala tú en el hilo original.

Esta opción limita las fuentes a T3 Code, incluidos los modelos que uses dentro de T3. Waitdeck no consulta las sesiones independientes de Claude Code ni de Codex. Sin `--allow-replies` los envíos permanecen desactivados. No compartas el enlace de inicio, que lleva una clave temporal. Cierra la pestaña y pulsa Ctrl+C en la terminal para detener la instancia. Cerrar solo la pestaña deja el servidor local activo.

## Reproducción local

Desde la rama de la beta, con Node 22.15 o posterior, ejecuta `node bin/waitdeck.js --demo --port 0`. Se abre una instancia aislada en un puerto libre. La [vista previa](preview/index.html) también usa datos inventados. La demo simula las respuestas y no necesita permisos de envío.

1. Comprueba las siete preguntas en cinco destinos. Hay tres preguntas de T3 Code, tres de Claude Code y una de Codex. Filtra por `tide-api`. Deben quedar cuatro preguntas en dos destinos. En *Rate limits per customer*, la opción sugerida lleva la atribución del agente y empieza sin marcar. Comprueba el destino antes de contestar.
2. Filtra por `orchard-shop` y abre *Avisos*. Codex y T3 han editado `gallery.tsx` en los últimos 15 minutos. Elige un responsable de escritura y deja al otro la revisión. El hilo que espera permiso queda fuera del aviso. Al filtrar por Codex, la otra sesión cuenta sin revelar su título. Silenciar el aviso no detiene los hilos.
3. En *Gallery: keyboard navigation*, revisa la cola en pausa. La decisión correcta es comprobar el estado en T3. Waitdeck no ofrece continuar. En la aplicación local, las pestañas de una misma instancia ven los envíos confirmados en su siguiente lectura del mismo turno. Un mensaje en cola o enviado no prueba que el proveedor lo haya recibido o ejecutado. Al cambiar el turno o reiniciar el servidor, la ausencia de esa marca tampoco autoriza a repetirlo.

Para comprobar el paquete sin conexión, `npm run check:031` instala la versión de la rama en un directorio temporal, arranca la demo y genera una copia independiente de los veinte casos ficticios. El nombre del comando viene de 0.3.1. No modifica el piloto. Las regresiones de pestañas, borradores, filtros y colisiones usan datos simulados.

```sh
node --test test/destinations.test.js test/filters.test.js test/collision-ui.test.js test/silence.test.js test/pending.test.js test/single-send.test.js
```

## Decisión después del piloto

Mantener separado el [piloto de 0.3.1](REVISION-031.md). Siete valoraciones adversas en veinte hilos durante cinco días frenan el avance. Si supera ese filtro, proponer la siguiente comparación privada. No hay resultados de usuarios para esta beta.

- Seis personas que alternen herramientas y dos que solo usen T3. Analizar los grupos por separado.
- Preparar dos series equivalentes de seis escenas ficticias con claves de corrección previas. Incluir ronda mixta, respuesta parcial, colisión, archivos homónimos en rutas distintas, cola y Stop. Alternar orden y series entre ayudas nativas y las mismas ayudas con Waitdeck. Sin envíos reales.
- Registrar código anónimo, condición, escena, tiempo, acierto y valoración cerrada. Errores y abandonos cuentan como 180 segundos y se registran aparte. Comparar la reducción porcentual individual del tiempo total y tomar la mediana del grupo mixto.
- Avanzar solo con una mejora mínima del 20 %, aciertos totales iguales o mejores, al menos cuatro de seis personas que prefieran repetir con Waitdeck y cero errores críticos. Detener ante un destino equivocado, un reenvío en cola, continuar tras Stop o afirmar ejecución sin prueba. Con datos incompletos la decisión queda pendiente.

La comparación orienta una beta privada. Para recomendar modelos aún faltan mediciones comparables de calidad, retrabajo y tiempo por tipo de tarea.
