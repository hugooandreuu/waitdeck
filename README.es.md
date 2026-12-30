<h1>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/head-dark.png">
  <img alt="Waitdeck: contesta a todos tus agentes de programación en una ronda" src="docs/head-light.png" width="100%">
</picture>
</h1>

**[Pruébalo en tu navegador](https://hugooandreuu.github.io/waitdeck/)** · [Cómo se abre](#cómo-se-abre) · [El mapa](#el-mapa) · [English](README.md) · [![pruebas](https://github.com/hugooandreuu/waitdeck/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/hugooandreuu/waitdeck/actions/workflows/test.yml)

Pones en marcha cinco agentes de programación y miras a otro lado. Al cabo de una hora han terminado tres, y cada uno ha dejado dos preguntas al final de una respuesta larga. Abres cada chat, bajas, contestas y te dejas una.

**Todas las preguntas de tus agentes, en un sitio.** Waitdeck las saca de T3 Code, Claude Code y Codex y te las pone en una sola ronda, primero lo más urgente. Pulsas un botón o escribes una línea, y Waitdeck prepara una única respuesta para cada agente, con todo contestado.

[![Una ronda: una pregunta de T3 Code contestada por escrito y luego tres de Claude Code, que recibe una sola respuesta con las tres](docs/round.gif)](https://hugooandreuu.github.io/waitdeck/preview/index.html)

Funciona con las sesiones de T3 Code, Claude Code y Codex que ya tienes. Sin complementos, sin cuenta y sin un modelo que lea tus chats. Los agentes de estas imágenes son inventados.

### Conectar con el T3 que ya tienes abierto

Abre **Conectar con T3** en la web de Waitdeck que incluya esta función, o abre [docs/connect/index.html](docs/connect/index.html) desde la carpeta descomprimida en un navegador reciente. Con el archivo `Waitdeck-Web.html` basta un doble clic. Deja T3 abierto. El navegador se conecta directamente a T3, sin instalar Node ni arrancar otro servidor.

1. En T3 entra en **Settings → Sharing & access → Create link**. Marca solo **View environment** para leer. Añade **Operate tasks** si quieres responder. Este permiso permite iniciar trabajo y consumir cuota.
2. En **Share**, elige la dirección de este ordenador (**Clients on this machine**) y pulsa **Copy link**. Pégala únicamente en Waitdeck y comprueba el destino. Un código suelto no incluye la dirección.
3. Conecta en **Solo lectura** o elige **Permitir respuestas** antes de conectar. Abre un proyecto y un hilo. Para responder, espera a que acabe el turno, escribe, pulsa **Revisar respuesta** y confirma el hilo y el texto.

Es una opción experimental para T3 con protocolo 2. Muestra mensajes recientes y actualizaciones en directo cuando T3 las ofrece. Los subagentes, permisos y turnos activos se gestionan en T3. Volver a cargar requiere otro enlace y descarta los borradores. Si falta una confirmación, comprueba el hilo original antes de actuar. [Alcance y privacidad](SECURITY.md#waitdeck-web).

**Primera vez con subagentes.** Abre [el ejercicio local](docs/preview/index.html) en el navegador o ejecuta `node bin/waitdeck.js --demo --port 0`. Decide qué horario poner en un cartel. Compruébalo tú o pulsa **Pedir revisión…**, edita el encargo y compara lo que vio el ayudante con el original. Tú eliges qué se corrige. Es una simulación con respuestas preparadas. Nadie recibe tus mensajes.

**En Windows**, con Node.js 22.15 o posterior, haz doble clic en [Start-Waitdeck.cmd](Start-Waitdeck.cmd) desde la carpeta descomprimida. En cualquier sistema puedes usar `node bin/waitdeck.js --start --port 0`. Intro abre la práctica. La opción 2 muestra tus hilos de T3 en solo lectura. Úsala solo si puedes leer todo ese perfil. El filtro por proyecto cambia la vista. Para probar con datos ficticios de varios proyectos, elige **Todos los hilos** y busca `tide-api` u `orchard-shop`. [Prueba de la beta](docs/BETA-04.md).

**Para encontrar una pregunta**, abre **Mapa**. Elige un proyecto y verás sus hilos de todas las carpetas. Elige una carpeta para acotar también **Preguntas** y **Subagentes**. **Abrir hilo** muestra el mensaje original. Para volver al proyecto, pulsa **Todo el proyecto** o elige **Todas** en el selector de carpetas del móvil. **Quitar filtros** recupera los demás proyectos.

Al recargar, la pestaña recupera la vista, el proyecto y la carpeta que elegiste. No abre un hilo ni reanuda una ronda. Si cambia el acceso o no puede identificar la selección, te pide volver a elegir. Las búsquedas no se guardan y la página te avisa antes de quitar ese filtro.

**Para seguir a un subagente**, despliega los ayudantes de un hilo en el mapa o búscalos por nombre. **Subagentes** reúne a los que necesitan atención, los que trabajan y los que acabaron, con el hilo que los llamó. **Preparar encargo** permite redactar una revisión o comparar opciones. Prepararlo no inicia agentes. En solo lectura puedes editar y copiar el ejemplo.

**Para revisar cambios que se pisan**, abre **Hilos → Equipo**. En `orchard-shop`, abre **Mismo archivo →** en el hilo de Codex. Comprueba quién editó `gallery.tsx` y cuándo. Puedes dejar que uno escriba y pedir al otro que revise.

**Para leer un solo mensaje**, ejecuta `node bin/waitdeck.js --snapshot --port 0`. Pega únicamente un extracto propio o autorizado que hayas anonimizado. El filtro avisa de algunos datos sensibles y puede pasar otros por alto. Esta ventana trabaja en memoria, sin abrir historiales ni admitir envíos. Al recargar se pierde el borrador. [Inicio y retirada en Windows](docs/CANDIDATA-LOCAL.md).

## Cómo se abre

Con [Node](https://nodejs.org) 22.15 o posterior y Git:

```sh
npx github:hugooandreuu/waitdeck          # tus agentes
npx github:hugooandreuu/waitdeck --demo   # unos inventados
npx github:hugooandreuu/waitdeck --t3-only --port 0   # solo T3 Code, en modo lectura y con puerto libre
```

No hay nada que configurar: encuentra los agentes que ya usas.

<details>
<summary>Sin Git, con un zip o con una copia del código</summary>

Sin Git, lo mismo con la copia empaquetada:

```sh
npx https://github.com/hugooandreuu/waitdeck/archive/refs/heads/main.tar.gz
```

Con un zip: [descárgalo](https://github.com/hugooandreuu/waitdeck/archive/refs/heads/main.zip), descomprímelo, abre una terminal en esa carpeta y ejecuta `node bin/waitdeck.js`. Las versiones fijas están en [Releases](https://github.com/hugooandreuu/waitdeck/releases).

Con una copia del código:

```sh
git clone https://github.com/hugooandreuu/waitdeck.git
cd waitdeck
node bin/waitdeck.js
```

</details>

## Qué te da

[Prueba la ronda con datos inventados](https://hugooandreuu.github.io/waitdeck/preview/)

- Una tarjeta por sesión, por proyectos, con la línea del tiempo de lo que pediste y los ayudantes que ha lanzado.
- La urgencia de cada una y la frase que la explica. «Urgente: te pide que confirmes el nombre del comercio, para hoy».
- Consejos cuando algo no va bien: dos agentes con el mismo archivo, uno que lleva mucho esperándote, una cuota agotada, un cambio grande que nadie ha revisado, una conversación resumida varias veces.
- No se envía nada hasta que has leído la respuesta y pulsas enviar.
- En el idioma que tengas puesto en T3 Code o en Claude Code: español, inglés, alemán, francés, japonés, coreano, polaco, portugués, ruso, sueco o chino. En la página puedes cambiarlo. Encuentra las preguntas de los agentes que escriben en cualquiera de ellos, mejor en español y en inglés; en los demás se puede escapar alguna. La interfaz usa un fondo oscuro.

## Qué funciona con cada agente

| | Ver las sesiones | Sabe si espera un permiso | Contestar desde Waitdeck |
|---|---|---|---|
| T3 Code | sí | sí | sí, con `--allow-replies` |
| Claude Code | sí | sí, con la sesión abierta | `--allow-replies` con `--claude-live` para chats abiertos, o `--resume-here` / `--resume-tree` para chats de terminal inactivos |
| Codex | sí | no | terminal local con `--allow-replies` y `--codex-live ID` para un chat abierto, o `--resume-here` / `--resume-tree` para uno inactivo |

### Cuando el chat está en T3

Para leer sin enviar nada, abre `Start-Waitdeck.cmd` y elige **2** o ejecuta `node bin/waitdeck.js --t3-only --port 0`. En **Mapa** o **Hilos**, abre el proyecto y pulsa el título de una conversación. Verás tus mensajes a la derecha y las respuestas del agente a la izquierda. La lista lateral te deja pasar a otro hilo del proyecto o leer el encargo de un subagente. En el móvil, toca **Hilos** para ver la lista.

Mientras tienes el chat abierto, la respuesta crece a medida que T3 guarda texto en tu equipo. Puede llegar en bloques o toda al final. Cuando la lectura en directo no está disponible, Waitdeck comprueba los cambios cada 2,5 segundos con la pestaña visible. **Mensajes anteriores** abre otra página del historial. Si estás leyendo más arriba, **Mensajes nuevos** te lleva al final. Abre T3 para ver adjuntos, herramientas, permisos y el resto de un mensaje recortado.

Abre **Equipo** para ver el encargo, las ediciones registradas y la versión que revisó cada ayudante. Pulsa su nombre para leer la conversación si está disponible. Si ves **Revisión anterior**, el informe corresponde a otro cambio. Con **Preparar revisión** puedes comprobar el borrador antes de decidir qué hacer. La versión identifica los cambios visibles en el historial y puede diferir del estado actual del repositorio.

Para probarlo con datos inventados, abre `Start-Waitdeck.cmd`, elige **1** y pulsa **Ver equipo**. También puedes abrir [la demo sin instalación](docs/preview/index.html) desde la carpeta descomprimida.

Si trabajas con Claude o Codex dentro de T3, **usa T3**. Deja abierto T3 Code, elige **3** y confirma con `OK` o ejecuta `node bin/waitdeck.js --t3-only --allow-replies --port 0`. Abre el hilo principal y lee el mensaje. Si hay una sola pregunta clara y el hilo está libre, pulsa **Enviar «Sí»** o **Enviar «No»**. El botón envía la palabra indicada al hilo, que puede empezar a trabajar y consumir cuota. Las otras opciones permiten escribir o preparar una respuesta a varias preguntas.

**Pedir revisión…** prepara un borrador para el hilo principal. Edita qué debe contrastar el ayudante y qué debe dejar intacto. Antes de enviar, comprueba el texto y el destino. El chat decide si puede delegar. Para comprobar un solo dato suele bastar con leer el original. Si un ayudante necesita permiso, resuélvelo en su aplicación.

### Lanzar un subagente desde Waitdeck

1. Deja T3 Code abierto. En Windows abre `Start-Waitdeck.cmd`, elige **6** y escribe `OK`. También puedes ejecutar `node bin/waitdeck.js --t3-only --allow-replies --allow-subagents --port 0` desde la carpeta de Waitdeck. La opción 3 sigue siendo para responder.
2. En **Mapa** elige el proyecto y la carpeta, o abre **Subagentes → Nuevo subagente**. Elige un hilo principal terminado. Si no aparece, revisa los filtros, el modelo y las peticiones pendientes. El hilo necesita un perfil de T3 conocido y la CLI local.
3. Escribe el encargo. Puedes añadir tu última petición o el resultado visible, editarlos y quitar datos privados. Por ejemplo, «Comprueba los importes de marzo en etiquetas.csv del commit abc001. Dime qué referencia falta. No modifiques archivos».
4. Pulsa **Revisar encargo**. Comprueba el proyecto, el modelo y todo el texto. **Lanzar en T3** inicia trabajo y puede gastar cuota. Hay 90 segundos para confirmar. Puedes editar o cancelar antes de lanzar. Para pararlo después, usa T3.

**Lanzar en T3** inicia un hilo aparte con el perfil y el modelo del principal. T3 elige la ubicación inicial del proyecto y aplica sus permisos. Comprueba la carpeta si trabajas en otra rama. El hilo nuevo recibe el encargo visible y no hereda tu conversación. Waitdeck comprueba el identificador, el proyecto y la primera petición antes de vincular los hilos en **Subagentes**. Si aparece «Inicio sin confirmar», busca la referencia `Waitdeck-…` en T3. Waitdeck permite un lanzamiento por turno del principal y conserva el recibo al reiniciar.

**Pedirlo al principal** abre un borrador para que el propio agente delegue dentro del hilo. Revisa y envía la petición si quieres usar un [subagente nativo de T3](https://t3.codes/docs/subagents). Solo los agentes dentro de T3 pueden llamar a [`delegate_task`](https://t3.codes/docs/outside-agents). Comprueba si el agente llegó a delegar.

Para ensayar sin enviar nada, elige **1 → Todos los hilos → Subagentes → Nuevo subagente**. El último botón dice **Simular lanzamiento**.

### Codex en una terminal local · experimental

1. En el menú elige **5** y confirma con `OK` en el mismo perfil que tu Codex. Waitdeck crea un `hooks.json` temporal solo si no existe. Puedes abrir Codex ahora. Hasta que elijas un chat, la bandeja no recibe preguntas.
2. En ese chat mira [`/hooks`](https://developers.openai.com/codex/cli/slash-commands/). Revisa el comando de Waitdeck para el evento Stop antes de autorizarlo. Algunos clientes cargan la configuración al arrancar. Si no aparece, pulsa Intro en Waitdeck y sigue en Codex. No hace falta cerrar el chat.
3. En `/status`, copia solo el identificador de sesión y pégalo en la terminal de Waitdeck. Si ya conoces el identificador, la alternativa desde la carpeta del proyecto es `node bin/waitdeck.js --codex-live ID --allow-replies --port 0`. Sustituye `ID` y revisa igualmente `/hooks`. Espera la primera señal. El enlace solo recoge preguntas nuevas.
4. Contesta en un solo sitio. La pregunta espera cinco minutos y admite una respuesta de hasta 600 caracteres por turno. Para contestar en Codex pulsa antes **Seguir en Codex**. Un recibo confirma el paso al enlace local. Verifica la continuación en el chat. Ante una duda, evita repetir el envío.

Este modo requiere los [hooks locales de Codex CLI](https://developers.openai.com/codex/hooks/). El filtro se ejecuta al final de los turnos de todo el perfil. Solo pasa a Waitdeck las preguntas del chat elegido. Los permisos de herramientas se gestionan en Codex. Ctrl+C en Waitdeck retira el archivo temporal intacto. Codex puede conservar tu decisión de confianza. [Privacidad y retirada](SECURITY.md#open-codex-cli-chats).

### Contestar en un chat abierto de Claude Code · experimental

Deja abierto el chat. En otra terminal, desde la carpeta de Waitdeck y con el **mismo perfil de Claude**, ejecuta el siguiente comando.

```sh
node bin/waitdeck.js --claude-live --allow-replies --port 0
```

1. Escribe el comando temporal `/waitdeck-…` que aparece en la página **dentro del chat de Claude Code**. Hazlo una vez por chat. Si falta, prueba `/reload-skills`. Comprueba la última señal en Waitdeck.
2. Lee el mensaje original. Si solo hay una pregunta clara de sí o no, un clic envía la respuesta indicada. Si quieres poner condiciones, escribe tu respuesta. Puedes contestar varias preguntas juntas. El chat original puede seguir trabajando con sus herramientas, permisos y cuota.
3. Para contestar en la terminal, pulsa **Seguir en Claude** y espera a que vuelva a admitir texto. Escribir en ambos sitios puede dejar otro mensaje en cola. Sin respuesta, la espera acaba a los cinco minutos. Al salir normalmente con Ctrl+C en Waitdeck se retira el comando temporal.

La bandeja solo muestra preguntas de texto de los chats vinculados. El enlace funciona sin leer historiales, abrir otro Claude ni gestionar permisos de herramientas. El recibo indica que el [hook de fin de turno](https://code.claude.com/docs/en/hooks#stop-decision-control) escribió la respuesta. Comprueba en el chat qué hizo Claude. **Si hay duda, evita repetir el envío.** Necesitas [Claude Code 2.1.163 o posterior](https://code.claude.com/docs/en/changelog) con skills personales y hooks de comando habilitados. [Primera prueba y retirada en Windows](docs/CANDIDATA-LOCAL.md#claude-code-abierto).

### Reanudar un chat inactivo de terminal o responder en T3 · experimental

Filtra por proyecto, agente o búsqueda antes de pulsar **Contestar** o la tecla **A**. Las pestañas de estado solo cambian las tarjetas. Si copias parte de una respuesta, la siguiente ronda recupera las preguntas que saltaste y sus borradores. La marca «Copiada» solo indica que la respuesta llegó al portapapeles.

Para ensayar sin enviar nada, abre `node bin/waitdeck.js --demo`, elige **Todos los hilos** y filtra por `tide-api`. En la ronda puedes contestar las tres preguntas de Claude Code sobre los límites y la de Codex sobre el informe semanal.

Para **reanudar un chat inactivo de Claude Code o Codex en la terminal**, cierra esa conversación en las demás ventanas. Abre otra terminal en **la carpeta de confianza donde iniciaste el chat** y ejecuta tu copia local.

```sh
node /ruta/a/waitdeck/bin/waitdeck.js --allow-replies --resume-here
```

`--allow-replies` por sí solo permite contestar a T3 Code. Para **varios proyectos en una ventana**, ejecuta este comando desde cualquier carpeta. Sustituye la ruta por una carpeta de confianza. Incluye todos sus subproyectos. Puedes repetir `--resume-tree` para autorizar carpetas concretas.

```sh
node /ruta/a/waitdeck/bin/waitdeck.js --allow-replies --resume-tree "/ruta/a/proyectos" --interactive --port 0
```

- **Sí, empezar** inicia la tarea con un clic. Sustituye `--interactive` por `--start-on-yes` para activarlo. Revisa antes el proyecto y el mensaje completo. Waitdeck abre la conversación con un «Sí» y las herramientas habituales del agente. Si pide permisos, contesta en la terminal. Sal del chat para liberar la terminal.
- Este botón aparece en preguntas únicas de sí o no, sin notas ni borradores pendientes. Si quieres poner condiciones, escríbelas primero. Con el teclado, la tecla **S** enfoca el botón y **Enter** lo activa.
- **Enviar** inicia un turno con herramientas restringidas. Claude responde sin herramientas y Codex usa un entorno de solo lectura. Cualquier turno puede consumir cuota o tener coste.
- **Copiar y abrir en terminal** abre el chat en la terminal donde arrancaste Waitdeck. Comprueba el proyecto y la conversación antes de pegar la respuesta dentro del chat. El cliente original gestiona sus herramientas y permisos. Sal del chat para liberar la terminal. Solo se puede abrir uno a la vez.
- Omite ambos modos interactivos si solo quieres enviar respuestas. Si solo puedes copiar, revisa el aviso junto a la pregunta. Las carpetas autorizadas limitan dónde puedes responder. Los demás proyectos siguen visibles.

Mientras Claude Code o Codex responde, puedes seguir con la ronda o volver al tablero. Recargar consulta el recibo del intento pendiente. **Pedir parada** solicita detener el cliente local sin ventana. El mensaje puede haber llegado y se conservan los cambios hechos. Si se agotan los 30 minutos o aparece **Comprobar envío**, mira el hilo original antes de copiar nada. En una terminal interactiva controla el cliente desde la propia terminal.

Solo se ofrecen sesiones recientes de terminal con un turno terminado y un identificador verificable. Hace falta un ejecutable compatible en el PATH o en `~/.local/bin`. En Windows se admite un `.exe` y, para Claude instalado con npm, el paquete local reconocido junto a `claude.cmd`. Waitdeck abre su ejecutable o `cli.js` directamente. Reinicia Waitdeck después de actualizar el cliente. No se detectan todas las ventanas abiertas de Codex. Si la entrega queda en duda, el turno queda protegido frente a otro envío incluso después de reiniciar.

Si Waitdeck no puede saber el estado de una sesión, pone «no se sabe». No adivina.

Donde no se puede contestar desde Waitdeck, te copia la respuesta ya montada para que la pegues en el agente.

Las preguntas y la urgencia salen de reglas, no de un modelo. Por eso es gratis, privado e inmediato, y a veces se equivoca: puede dejarse una pregunta o tomar por pregunta una frase que no lo es. La respuesta completa está siempre a un clic. Si lee mal una frase, abre una incidencia con la frase (cambia antes los nombres).

## Guía de decisión

Pulsa **Sugerencia** junto al hilo del mapa, en una tarjeta abierta o durante la ronda. Comprueba los hechos y ajusta el alcance, la relación entre tareas y el riesgo. La guía explica su consejo, cuándo cambiaría y qué falta por saber. Si hay un permiso pendiente, resuélvelo en la aplicación original.

En la ronda está debajo de la respuesta. Verás el mensaje original y el borrador a la vez. Abre **¿Delegar o seguir aquí?** para ver el reparto, la carga de trabajo y, cuando proceda, ejemplos de modelo y esfuerzo. Las tarifas públicas son orientativas. La latencia y la calidad requieren mediciones propias. En la demo, entra en **Mapa y práctica** para ensayar ocho decisiones ficticias.

Puedes editar y copiar el borrador. Desde el mapa puedes abrir el hilo de T3 o copiar la orden de reanudación si está disponible. En la bandeja y en la ronda puedes pasar el texto a la respuesta para revisarlo. El envío sigue requiriendo la opción correspondiente y tu intervención.

El catálogo local empieza vacío. Importa un JSON v2 más reciente desde la guía para consultar mediciones emparejadas en esa página. Exporta el archivo si quieres llevarlo a otra ventana. Sin coincidencia exacta de modelo, esfuerzo y herramienta verás «Evidencia pendiente».

## El mapa

**¿Qué falta por revisar?** Abre `docs/preview/index.html` sin conexión o inicia la demo. Elige **Todos los hilos → Mapa → orchard-shop → Payments → Ver evidencia**. Verás que el revisor pidió cambios y que el hilo principal volvió a editar después. **Revisión anterior** conserva ese resultado. La versión se calcula con las ediciones visibles en el historial reciente (hasta 12 turnos por hilo). No incluye cambios locales que el agente no registró.

En **tide-api → Database**, abre **Ver evidencia → Criterio y responsables** para anotar cómo darás por buena la tarea y proponer un responsable por entrega. El plan se borra al recargar. Los autores que muestra el mapa proceden de los turnos registrados.

**Preparar revisión** abre un borrador editable. Con la opción 6 puedes pasarlo directamente a **Nuevo subagente** y revisarlo antes de lanzar. Si decides usarlo con un subagente de ese hilo en T3 o Codex, incluye el cambio exacto y conserva la línea `WD1-`. El informe debe empezar con esa referencia, un espacio y `OK` o `CHANGES`, seguido de una segunda línea con la comprobación y el resultado (mínimo 8 caracteres). Waitdeck muestra el resultado declarado si puede vincular el turno y la versión. La independencia queda por verificar. Con Claude Code, datos incompletos o archivos en conflicto puedes preparar una consulta en lectura. Estos borradores no envían nada ni lanzan agentes.

![El mapa: proyectos, grupos e hilos en un árbol sobre negro, con cada rama del color de su estado](docs/map.png)

La bandeja de T3 incluye el mapa por proyectos. Si quieres el árbol completo en su propia ventana, el mapa clásico muestra tus hilos abiertos por proyecto y grupo, con una línea sobre cómo terminó cada uno. Cada rama lleva el color de su estado, naranja si espera tu permiso, melocotón si te pregunta, azul si trabaja, verde si ha terminado y no lo has visto, rojo si se quedó a medias. Se actualiza solo, sin ningún agente en marcha y sin un modelo que lea nada.

Necesita una copia en tu ordenador, del zip o de Git:

```sh
node bin/waitdeck-map.js open
```

Un clic en un hilo de T3 Code lo abre. En una sesión de Claude Code o Codex copia la orden de terminal que te devuelve a ella.

No compartas el archivo `~/.waitdeck/map.html` ni el hilo «Mapa» de T3 Code: guardan la clave con la que la página lee los títulos de tus hilos en este ordenador. El mapa es una primera versión. Solo se ha usado con T3 Code en Windows; en macOS y Linux solo ha pasado las pruebas automáticas.

<details>
<summary>Dentro de T3 Code, como uno de sus propios hilos</summary>

1. Ejecuta `npx -p github:hugooandreuu/waitdeck waitdeck-map install` (o `node bin/waitdeck-map.js install` desde un clon). Copia el programa a `~/.waitdeck/app`, lo enciende y lo arranca al iniciar sesión: con un archivo de Inicio en Windows, un LaunchAgent en macOS y una entrada de autostart en un escritorio Linux.
2. En T3 Code, entra en Settings > Tools > MCP servers > Add server y copia los tres valores que ha escrito `install`: Name, Command y Arguments (uno por línea).
3. Abre un hilo llamado «Mapa», escribe «abre el mapa» y fíjalo. Solo se hace una vez.

`uninstall` quita el programa, su arranque al iniciar sesión y el permiso para retomar. Guarda el puerto y la clave, para que el hilo «Mapa» vuelva a funcionar si lo reinstalas; `uninstall --all` borra también eso. `status` dice en la primera línea si está listo y, si no, qué hacer. Ejecuta `install` en el ordenador donde corre el servidor de T3 Code, que tiene que ser el mismo desde el que lo miras. Si lo instalaste con `npx` y no tienes un clon, escribe `npx -p github:hugooandreuu/waitdeck waitdeck-map` donde esta página ponga `node bin/waitdeck-map.js`.

**El botón de retomar.** A un hilo cortado o sin cuota se le puede decir que siga desde el mapa. Está apagado hasta que ejecutes `node bin/waitdeck-map.js allow-resume`, solo existe para hilos de T3 Code y solo envía «sigue» (o «continue») cuando lo pulsas.

</details>

## ¿Hay algo parecido?

Hay varias herramientas buenas que enseñan qué agente espera, y algunas permiten lanzarlos y controlarlos. La más cercana a la ronda es [Inbox](https://github.com/petekp/inbox), que también busca preguntas sin contestar: va como complemento dentro del agente y usa un modelo para leer cada respuesta. Waitdeck lee desde fuera, con reglas, y junta a todos tus agentes en la misma ronda. Si quieres más acierto y no te importan las llamadas a un modelo, prueba Inbox.

## Privacidad

Waitdeck funciona sin cuenta propia ni telemetría. La herramienta de terminal lee en tu equipo. La opción web consulta el T3 que elijas. Cuando envías una respuesta o retomas un hilo desde el mapa, tu agente puede conectarse a su proveedor. Más en [SECURITY.md](SECURITY.md).

## Colaborar

`npm test` pasa todas las pruebas. Para añadir otro agente basta un archivo en `src/adapters/` que siga [el contrato](docs/CONTRACT.md). Los detalles están en [CONTRIBUTING.md](CONTRIBUTING.md) y los cambios en [CHANGELOG.md](CHANGELOG.md), los dos en inglés.

Si Waitdeck te ahorra una vuelta por tus chats, una estrella ayuda a que otros lo encuentren.

Waitdeck es un proyecto independiente, sin relación con T3 Code, Anthropic ni OpenAI. Licencia MIT.
