# Prueba privada de Waitdeck 0.4.0-beta.2

Esta candidata sirve para evaluar decisiones entre hilos. Las recomendaciones de respuesta proceden del agente que hizo la pregunta. La persona elige y revisa cada respuesta. No se asignan tareas, se reanudan colas ni se seleccionan modelos automáticamente.

## Primera prueba privada

Abre la demo y pulsa **Ver equipo**. En el ejemplo de Apple Pay, el revisor miró una versión anterior. Comprueba las dos referencias, abre su conversación pulsando su nombre y vuelve al hilo principal. **Preparar revisión** usa la referencia del cambio actual. El criterio privado y tu respuesta quedan fuera del encargo.

Empieza con la demo. Después, si cuentas con permiso, `node bin/waitdeck.js --snapshot --port 0` admite un único extracto anonimizado. Elige el origen y pega el último mensaje de un turno terminado. Solo se procesa la copia que confirmes. El filtro puede pasar datos sensibles por alto. [Pasos de inicio, límites y retirada en Windows](CANDIDATA-LOCAL.md).

### Un encargo sin salir de la práctica

1. Abre [el ejercicio](preview/index.html) o inicia `Start-Waitdeck.cmd` y pulsa Intro. Verás «Práctica · Sin envíos». Selecciona T3 Code y contesta a la pregunta. Comprueba qué cambió en el cartel.
2. Prueba «Revisarlo yo» y contrasta el cartel con el encargo de arriba. Repite el ejercicio y elige «Pedir revisión…». Edita la instrucción y comprueba que todavía puedes volver sin crear un segundo hilo.
3. Envía la petición ficticia. Abre el hilo del ayudante y vuelve al principal. La práctica presenta un resultado fijo. Comprueba que el cartel solo se corrige cuando tú lo decides. «Usar mis chats» muestra instrucciones, sin acceder a tu perfil.

### De la pregunta al hilo

1. Pulsa **Todos los hilos**. En **Mapa**, elige un proyecto y una carpeta. En **Preguntas** comprueba que solo quedan las de esa rama. Quita los filtros. En **Subagentes**, despliega **Preparar encargo** y elige **Comparar opciones**. Escribe una frase y vuelve al mapa. El borrador en memoria se conserva al volver a abrir el encargo.
2. Pulsa **Hilos → Equipo**. Abre *Rate limits per customer* pulsando la pregunta. Contesta la primera, empieza una nota en la segunda y pulsa **Salir**. La cola te muestra dónde te quedaste. Los permisos y las fechas urgentes van primero. A igual prioridad, la ronda retoma lo que ya estabas escribiendo.
3. En **Mapa y práctica**, sigue la flecha de una pregunta ficticia y comprueba el nombre del hilo antes de decidir. Las preguntas del mapa de demostración enlazan solo con la demo. En la bandeja local, **Equipo** funciona con los mismos datos que **Hilos**.
4. En **Equipo**, pulsa **Mismo archivo →** bajo *Gallery: zoom on double tap*. Comprueba el archivo y la antigüedad de cada edición. Si cambia quién escribe mientras preparas la sugerencia, el texto se conserva. Revísalo y edítalo o vuelve a generarlo antes de copiarlo.

### Cuando un hilo desaparece

En la bandeja local normal, quita los filtros y vuelve a **Hilos → Todas**. **Borradores de hilos no disponibles** permite leer el texto que conserve esa pestaña para las fuentes seleccionadas. Comprueba en el hilo original si ya llegó. La recuperación no prepara un reenvío. Cerrar la pestaña puede perder el texto.

Si un hilo cambió, vuelve a leerlo antes de reutilizar un borrador. Una comprobación caduca a los cinco minutos. Cambiar de acción o recargar obliga a revisar otra vez. Si el primer intento aún estaba en marcha, espera a conocer su resultado antes de decidir. La práctica, el extracto privado y los enlaces en vivo tienen su propio tratamiento de los borradores.

## Lectura amplia opcional de T3 Code

Este modo accede al índice de T3. Los filtros de proyecto solo cambian la vista. Úsalo únicamente si tienes autorización sobre todos los hilos que pueda leer. Con T3 abierto en el mismo ordenador, ejecuta `node bin/waitdeck.js --t3-only --port 0` desde esta copia. Se abrirá una pestaña local. Busca **Solo lectura** bajo Waitdeck. Comprueba los pendientes de un proyecto conocido, abre una ronda y revisa el destino.

Esta opción limita las fuentes a T3 Code, incluidos los modelos que uses dentro de T3. Waitdeck no consulta las sesiones independientes de Claude Code ni de Codex. Sin `--allow-replies` los envíos permanecen desactivados. No compartas el enlace de inicio, que lleva una clave temporal. Cierra la pestaña y pulsa Ctrl+C en la terminal para detener la instancia. Cerrar solo la pestaña deja el servidor local activo.

### Pedir un subagente en T3

En **Subagentes → Preparar encargo** puedes probar y copiar los ejemplos sin enviarlos. Para pedir una revisión de verdad, solo si tienes permiso para leer el perfil y enviar mensajes, abre `Start-Waitdeck.cmd`, elige **3** y confirma con `OK`. Elige revisar o comparar y selecciona un hilo principal disponible. Comprueba el proyecto, la carpeta, el título y el texto. **Pedir subagente** muestra una última confirmación. Cancelarla conserva el borrador. El envío puede consumir cuota.

Waitdeck envía exactamente el texto visible al hilo principal. La plantilla pide al agente que use `delegate_task` una vez. Si quitas esa instrucción, el botón vuelve a decir **Enviar**. La petición de solo lectura forma parte del texto. Revisa los permisos en T3.

Justo antes de pedir la delegación, Waitdeck vuelve a comprobar si el hilo y sus subagentes están libres. Si detecta trabajo en curso, conserva tu borrador. T3 aún podría recibir otro trabajo después de esa comprobación. Si se pierde la respuesta del servidor, **Comprobar envío** solo consulta el recibo del intento anterior. Si falta, comprueba el historial de T3 antes de decidir qué hacer.

El aviso de entrega queda en esta pestaña hasta que se vea otro hijo directo, lo ocultes o recargues. Un hijo nuevo puede proceder de otro encargo. Comprueba el título y el resultado en el hilo principal. Una actividad sin nombre indica que T3 informa de trabajo adicional, sin identificar qué encargo es. Ante una cola o entrega incierta, comprueba el hilo original antes de volver a enviar.

En [T3 Code 0.1.16](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/outside-agents.md), la herramienta de [delegación](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/subagents.md) requiere un agente dentro de T3. Waitdeck nunca inicia por su cuenta una conversación independiente para simular ese vínculo.

## Reproducción local

Desde la rama de la beta, con Node 22.15 o posterior, ejecuta `node bin/waitdeck.js --demo --port 0` y pulsa **Todos los hilos**. Se abre una instancia aislada en un puerto libre. La [vista previa](preview/index.html) también usa datos inventados. La demo simula las respuestas y no necesita permisos de envío.

1. Abre **Preguntas** para ver las siete preguntas en cinco destinos. Hay tres preguntas de T3 Code, tres de Claude Code y una de Codex. Filtra por `tide-api`. Deben quedar cuatro preguntas en dos destinos. En *Rate limits per customer*, la opción sugerida lleva la atribución del agente y empieza sin marcar. Comprueba el destino antes de contestar.
2. Quita los filtros, elige **Hilos**, filtra por `orchard-shop` y abre *Avisos*. Codex y T3 han editado `gallery.tsx` en los últimos 15 minutos. Elige un responsable de escritura y deja al otro la revisión. El hilo que espera permiso queda fuera del aviso. Al filtrar por Codex, la otra sesión cuenta sin revelar su título. Silenciar el aviso no detiene los hilos.
3. En *Gallery: keyboard navigation*, revisa la cola en pausa. La decisión correcta es comprobar el estado en T3. Waitdeck no ofrece continuar. En la aplicación local, las pestañas de una misma instancia ven los envíos confirmados en su siguiente lectura del mismo turno. Un mensaje en cola o enviado no prueba que el proveedor lo haya recibido o ejecutado. Al cambiar el turno o reiniciar el servidor, la ausencia de esa marca tampoco autoriza a repetirlo.

Para comprobar el paquete sin conexión, `npm run check:031` instala la versión de la rama en un directorio temporal, arranca la demo y genera una copia independiente de los veinte casos ficticios. El nombre del comando viene de 0.3.1. No modifica el piloto. Las regresiones de pestañas, borradores, filtros y colisiones usan datos simulados.

```sh
node --test test/destinations.test.js test/filters.test.js test/collision-ui.test.js test/silence.test.js test/pending.test.js test/single-send.test.js
```

## Practicar en la demo

En la bandeja de la demo, pulsa **Mapa y práctica** y luego **Empezar práctica** en el [mapa ficticio](preview/map.html). Resuelve cuatro casos sin ayuda y cuatro distintos con una lista opcional de comprobaciones. Hay que elegir entre seguir en el hilo, repartir el trabajo, dejar una sola persona editando y pedir una revisión independiente. La explicación llega después de confirmar. El mapa usa las rutas y las ediciones observadas en los ejemplos.

Al terminar, compara aciertos, pasos, tiempo activo y pistas abiertas. Despliega una decisión para revisar sus motivos. Cada selección, cambio de opción, pista abierta y confirmación suma un paso. Puedes volver al mapa con Escape y continuar. Al recargar se pierde el intento. Los grupos, los casos y las opciones se barajan. La práctica y el orden influyen en el resultado, así que este ejercicio individual queda separado del estudio con personas.

## Decisión después del piloto

Mantener separado el [piloto de 0.3.1](REVISION-031.md). Siete valoraciones adversas en veinte hilos durante cinco días frenan el avance. Si supera ese filtro, proponer la siguiente comparación privada. No hay resultados de usuarios para esta beta.

- Seis personas que alternen herramientas y dos que solo usen T3. Analizar los grupos por separado.
- Preparar dos series equivalentes de seis escenas ficticias con claves de corrección previas. Incluir ronda mixta, respuesta parcial, colisión, archivos homónimos en rutas distintas, cola y Stop. Alternar orden y series entre ayudas nativas y las mismas ayudas con Waitdeck. Sin envíos reales.
- Registrar código anónimo, condición, escena, tiempo, acierto y valoración cerrada. Errores y abandonos cuentan como 180 segundos y se registran aparte. Comparar la reducción porcentual individual del tiempo total y tomar la mediana del grupo mixto.
- Avanzar solo con una mejora mínima del 20 %, aciertos totales iguales o mejores, al menos cuatro de seis personas que prefieran repetir con Waitdeck y cero errores críticos. Detener ante un destino equivocado, un reenvío en cola, continuar tras Stop o afirmar ejecución sin prueba. Con datos incompletos la decisión queda pendiente.

La comparación orienta una beta privada. Para recomendar modelos aún faltan mediciones comparables de calidad, retrabajo y tiempo por tipo de tarea.
