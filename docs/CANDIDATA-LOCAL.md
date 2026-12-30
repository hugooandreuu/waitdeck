# Primera sesión privada en Windows

Esta guía sirve para la copia local de **Waitdeck 0.4.0-beta.2**. Necesitas Node 22.15 o posterior. Descomprime todo el ZIP y abre `Start-Waitdeck.cmd`. Elige **1** y **Ver equipo** para probar el ejemplo. Cuando termines, pulsa **Ctrl+C** en la consola. Para leer tus hilos en T3, vuelve a abrir el menú y elige **2**. No necesitas instalar paquetes.

También puedes usar los comandos siguientes desde **Símbolo del sistema (CMD)** en la carpeta de la candidata, donde están `bin`, `scripts` y `package.json`. Si estás en otra carpeta, usa `cd /d "ruta de la candidata"`.

## 1. Usa la demo antes de abrir un hilo

```bat
node bin\waitdeck.js --demo --port 0
```

La pestaña muestra **Demo · Sesiones ficticias**. Si no se abre, usa el enlace temporal de la consola. Mantén ese enlace en privado. Para detener cualquier modo, cierra la pestaña y pulsa **Ctrl+C** en la consola.

- Pulsa **Todos los hilos** y elige `tide-api`. Abre *Rate limits per customer* en **Preguntas**. Pulsa **Quitar filtros** para volver a ver los demás proyectos. En móvil, abre el recuento de hilos en la ronda para cambiar de destino.
- Selecciona una opción. **Sugerencia**, debajo de la respuesta, muestra el mensaje del agente y un borrador editable. La pregunta actual queda resaltada cuando se reconoce sin ambigüedad. Pasar el borrador al editor pide permiso para sustituir una opción o un texto previo. Aún puedes editarlo. En esta demo los envíos se simulan.
- Abre **¿Delegar o seguir aquí?** para razonar sobre la tarea. En **Mapa y práctica**, busca *Gallery: zoom on double tap*. El otro hilo de la galería ha tocado el mismo archivo. Prueba a silenciar el aviso y comprueba que la guía sigue explicando la colisión.
- Pulsa **Empezar práctica**. Primero decide en cuatro casos sin ayuda y luego en cuatro con una lista opcional de comprobaciones. Confirma para ver el razonamiento. Las opciones se barajan. Al final verás aciertos, pasos, tiempo activo y consultas a la guía. Son dos series diferentes. Pueden influir el orden y el aprendizaje. [El piloto con personas sigue pendiente](BETA-04.md#decisión-después-del-piloto).

## 2. Prueba una copia de un solo mensaje

```bat
node bin\waitdeck.js --snapshot --port 0
```

Busca **Solo lectura**. Elige el origen y empieza con este texto inventado.

> He terminado los textos de la ficha. Para el siguiente paso hay dos decisiones.
>
> 1. ¿Quieres que usemos una tabla para comparar las opciones?
> 2. ¿Preparo también la versión móvil?

Confirma que tienes permiso, pulsa **Revisar copia** y comprueba que hay dos preguntas. Prepara una respuesta. **Cerrar copia** descarta la vista. Comprueba que vuelve a aparecer el campo vacío. Si quieres conservar el borrador, cópialo antes. El portapapeles lo gestiona tu sistema.

Si después quieres usar un hilo tuyo, extrae solo el último mensaje de un turno terminado y límpialo **antes** de pegarlo. Quita datos de personas, credenciales, rutas internas, identificadores y enlaces privados. El filtro puede equivocarse en ambos sentidos. Cuando tengas dudas, usa el ejemplo inventado. Evita pegar exportaciones completas. El límite es de 20 000 caracteres.

Esta ventana solo procesa el texto confirmado en tu equipo. Deja los adaptadores y los envíos desactivados. No conoce la actividad real del agente, su presupuesto ni los archivos que estén cambiando en otros hilos. Las fechas relativas parten de hoy. Al recargar se descartan el extracto y el borrador. El navegador conserva la clave de acceso local en la pestaña. Revisa las [precauciones de privacidad](../SECURITY.md#private-review-and-portable-launchers) si utilizas extensiones o un equipo compartido.

## 3. Deja dos accesos opcionales y reversibles

Usa una carpeta local nueva que controles. El directorio superior debe existir. Estos comandos son de CMD. En PowerShell la variable equivalente es `$env:LOCALAPPDATA`.

```bat
node scripts\portable.mjs install "%LOCALAPPDATA%\Waitdeck-local"
explorer "%LOCALAPPDATA%\Waitdeck-local"
```

Abre **Demo.cmd** para practicar o **Waitdeck.cmd** para revisar un extracto. Ambos usan un puerto libre e ignoran parámetros añadidos al acceso. No necesitan la carpeta de desarrollo para arrancar. La instalación mantiene la ruta del Node que usaste. Si cambias su ubicación, vuelve a crear la copia. La ruta de Node debe ser ASCII y estar libre de signos de porcentaje. La carpeta de destino sí admite tildes.

Para retirarla, detén la instancia y vuelve a la carpeta **original** de la candidata.

```bat
node scripts\portable.mjs rollback "%LOCALAPPDATA%\Waitdeck-local"
```

Se comprueban el destino, el inventario y los archivos presentes antes de retirarlos. Una copia sin algún archivo se puede retirar si el manifiesto y los directorios siguen intactos. Si hay archivos añadidos, modificados, truncados, enlaces o falta el manifiesto, la retirada se detiene. Conserva la carpeta para inspeccionarla. Este procedimiento no cambia el inicio de Windows, la configuración de T3, el PATH ni los historiales. No gestiona instalaciones anteriores del mapa.

## Cómo interpretar al coach

La etiqueta **Lo recomienda el agente** procede del mensaje original. La guía de Waitdeck usa señales observadas y lo que indicas tú. Aplica estas reglas locales, por orden de seguridad.

| Situación | Siguiente paso | Motivo |
| --- | --- | --- |
| Permiso pendiente, cola detenida o alcance desconocido | Comprueba el hilo o aclara lo que falta | Todavía hay una condición que resolver |
| Dos hilos modifican una misma ruta | Una persona edita y otra revisa en lectura, o esperan turno | Evita cambios incompatibles |
| Tarea pequeña y comprobable | Mantén autor y modelo, esfuerzo bajo si está disponible | El hilo ya tiene el contexto |
| Dos entregas independientes | Un responsable y una prueba por entrega, esfuerzo medio | Cada parte puede avanzar por separado |
| Decisión de alto riesgo | Revisión independiente con esfuerzo alto antes de aplicar | Hace falta cuestionar supuestos y verificar consecuencias |

La detección de archivos compara rutas recientes disponibles. Archivos homónimos en carpetas distintas se tratan por separado. Sin eventos de edición no se puede descartar un conflicto. Silenciar afecta a los avisos. Nunca concede permisos ni coordina escritores por sí solo.

La guía muestra ejemplos de configuración según el cliente observado. Para modelos conocidos trata de mantener la familia. En un hilo sin modelo identificado puede ofrecer varias posibilidades. Los precios de referencia son tarifas estándar de API por millón de tokens de entrada y salida consultadas el 29 de diciembre de 2026. Puedes comprobarlas en [Claude](https://platform.claude.com/docs/en/about-claude/pricing), [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) y [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra). Consulta también [los ajustes de esfuerzo de Claude](https://platform.claude.com/docs/en/build-with-claude/effort). Una tarifa de API no indica el saldo, coste ni disponibilidad de tu plan. Un esfuerzo mayor puede aumentar tiempo y consumo. La latencia local figura como desconocida hasta medirla. Los ejemplos no acreditan superioridad.

## Claude Code abierto

Para responder en un chat abierto, comprueba primero que quieres usar **su cuota y permisos actuales**. Haz la prueba en una conversación desechable y sin datos privados. La activación también puede consumir cuota. Deja abierto Claude Code. En otra ventana de CMD, desde la raíz de tu copia local de Waitdeck, ejecuta

```bat
node bin\waitdeck.js --claude-live --allow-replies --port 0
```

- Usa el mismo perfil que en el chat. Si iniciaste Claude con `CLAUDE_CONFIG_DIR`, abre Waitdeck con ese mismo valor. La terminal indica dónde se crea el comando. Los directorios del perfil y de skills deben ser de confianza y sin enlaces. Para otro perfil puedes abrir otra bandeja con puerto libre.
- En la página copia el comando temporal que empieza por `/waitdeck-`. Úsalo **una vez en el chat**. Si falta, prueba `/reload-skills`. Comprueba en la página la última señal y el proyecto. El texto que devuelva Claude por sí solo no confirma el enlace. Si ya había una pregunta, comprueba que al repetirla no cambió su sentido.
- Necesitas las [funciones de Claude Code 2.1.163 o posterior](https://code.claude.com/docs/en/changelog) y permiso para ejecutar skills personales y hooks de comando. Waitdeck no ejecuta Claude para comprobar su versión. Con funciones desactivadas, una política de empresa, un subagente, `--agent`, un diálogo nativo de opciones o una solicitud de permisos, sigue en Claude. Si el mensaje es demasiado largo o la pregunta no se reconoce, también.
- Al enlazar, las siguientes preguntas de texto se quedan abiertas hasta cinco minutos. Elige el chat por proyecto, identificador y mensaje. Si vas a escribir en la terminal, pulsa antes **Seguir en Claude** y espera al prompt. También puedes interrumpir en Claude con Esc. Enter puede [dejar otro mensaje en cola](https://code.claude.com/docs/en/interactive-mode#queue-messages-while-claude-works). Evita contestar por ambos sitios.

### Comprobación supervisada

En un chat de prueba vinculado, pide «Sin herramientas, pregúntame exactamente “¿Preparo el informe de mañana?” y espera. Ante un sí, responde solo RECIBIDO. No prepares nada». Verifica que coincide el texto y pulsa una vez **Enviar «Sí»**. Solo el chat elegido debe continuar. Recarga la bandeja y comprueba que no hay otro turno. Un recibo positivo solo confirma que el hook escribió la respuesta. Si no ves el resultado esperado, detente y mira el chat. Evita repetir el envío.

Para una comprobación más amplia, usa solo casos ficticios. Prueba los siguientes por separado y detente en la primera discrepancia.

1. Cancela con Esc en Claude antes de enviar. Debe retirarse la pregunta. Comprueba también **Seguir en Claude** sin responder.
2. Prueba un texto con un final inequívoco y pide que lo repita. El límite de respuesta es de 9.900 unidades UTF-16. Los emojis pueden ocupar dos. Comprueba que una unidad de más impide enviar el texto en lugar de recortarlo.
3. En una serie de preguntas sin herramientas, tras ocho continuaciones seguidas responde en Claude. El tope puede ser menor. El contador de Waitdeck es conservador. No eleves el límite del cliente para esta prueba.
4. Si se interrumpe el proceso de Waitdeck, la bandeja anterior debe quedar inactiva. Al arrancar de nuevo hay un comando distinto. Ninguna respuesta debe repetirse.

Sal de Waitdeck con Ctrl+C. Un cierre forzado puede dejar el comando y su archivo de conexión. Revisa solo los dos archivos de ese arranque según [la guía de retirada](../SECURITY.md#open-claude-code-chats). El hook que Claude ya cargó puede seguir ejecutándose sin conectar hasta que salgas de ese chat o uses `/clear` o `/resume`. Mantén las rutas de Node y de Waitdeck bajo tu control mientras siga cargado.

## Si en otra sesión autorizas acciones reales

Mantén esta evaluación en demo o copia privada. Leer el índice completo de T3 requiere decidir sobre todos los hilos accesibles. Filtrar la bandeja solo limita lo que ves. El uso de clientes reales requiere otra decisión, un chat desechable y una comprobación supervisada del destino, permisos, coste y recibo.

En un futuro ensayo, cancela primero la confirmación y verifica que el chat no cambie. Solo con autorización para esa prueba, envía un único texto ficticio a un destino de prueba. Recarga la misma pestaña y compara el recibo con la conversación original. Si no coincide el destino, hay duplicados o el estado queda incierto, detén la prueba. No repitas el envío.

**Pedir parada** intenta detener el cliente de fondo de ese intento. Un mensaje puede haber llegado ya. Un proceso auxiliar puede seguir vivo. **Comprobar envío** significa que hay que mirar el hilo original. Copiar el texto no autoriza a reenviarlo. Las sesiones interactivas se controlan en su terminal. Una actualización de Claude instalada por npm requiere reiniciar Waitdeck para volver a validar la ruta.
