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

Para probar la **0.4.0-beta.1** desde esta rama, ejecuta `node bin/waitdeck.js --demo --port 0`. La demo local usa hilos inventados. Filtra por `tide-api` para ver cuatro preguntas en dos destinos o por `orchard-shop` para ver quién ha editado `gallery.tsx`. [Prueba de la beta](docs/BETA-04.md).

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
| Claude Code | sí | sí, con la sesión abierta | terminal con `--allow-replies --resume-here` |
| Codex | sí | no | terminal con `--allow-replies --resume-here` |

### Contestar en el mismo chat · 0.3.1 experimental

Filtra por proyecto, agente o búsqueda antes de pulsar **Contestar** o la tecla **A**. Las pestañas de estado solo cambian las tarjetas. Si copias parte de una respuesta, la siguiente ronda recupera las preguntas que saltaste y sus borradores. La marca «Copiada» solo indica que la respuesta llegó al portapapeles.

Para ensayar sin enviar nada, abre `node bin/waitdeck.js --demo`. En la ronda puedes contestar las tres preguntas de Claude Code sobre los límites y la de Codex sobre el informe semanal.

Para usarlo con tu cuenta, cierra la conversación en las demás ventanas. Abre una terminal en **la carpeta de confianza donde iniciaste el chat** y ejecuta tu copia local.

```sh
node /ruta/a/waitdeck/bin/waitdeck.js --allow-replies --resume-here
```

La primera opción permite contestar a T3 Code. La segunda añade los chats compatibles de Claude Code y Codex de esa carpeta. Revisa el destino y confirma cada envío. Empieza un turno nuevo, que puede consumir cuota o tener coste. Claude se inicia sin herramientas y Codex con el entorno de ejecución en modo de solo lectura. Para pedir cambios en archivos, continúa en tu terminal.

Mientras Claude Code o Codex responde, puedes seguir con la ronda o volver al tablero. Si recargas la pestaña, Waitdeck consulta el intento pendiente sin reenviar el texto. El límite por turno es de 30 minutos. Si se agota, comprueba el chat original.

Solo se ofrecen sesiones recientes de terminal con un turno terminado y un identificador verificable. Hace falta un ejecutable compatible en el PATH o en `~/.local/bin` (en Windows, un `.exe`). Waitdeck no puede detectar todas las ventanas abiertas de Codex. Si no se confirma la entrega, comprueba el chat original antes de pegar nada. Waitdeck bloquea otro envío al mismo turno, incluso si lo reinicias.

Si Waitdeck no puede saber el estado de una sesión, pone «no se sabe». No adivina.

Donde no se puede contestar desde Waitdeck, te copia la respuesta ya montada para que la pegues en el agente.

Las preguntas y la urgencia salen de reglas, no de un modelo. Por eso es gratis, privado e inmediato, y a veces se equivoca: puede dejarse una pregunta o tomar por pregunta una frase que no lo es. La respuesta completa está siempre a un clic. Si lee mal una frase, abre una incidencia con la frase (cambia antes los nombres).

## Guía de decisión

Pulsa **Sugerencia** junto al hilo del mapa, en una tarjeta abierta o durante la ronda. Comprueba los hechos y ajusta el alcance, la relación entre tareas y el riesgo. La guía explica su consejo, cuándo cambiaría y qué falta por saber. Si hay un permiso pendiente, resuélvelo en la aplicación original.

Puedes editar y copiar el borrador. Desde el mapa puedes abrir el hilo de T3 o copiar la orden de reanudación si está disponible. En la bandeja y en la ronda puedes pasar el texto a la respuesta para revisarlo. El envío sigue requiriendo la opción correspondiente y tu intervención.

El catálogo local empieza vacío. Importa un JSON v2 más reciente desde la guía para consultar mediciones emparejadas en esa página. Exporta el archivo si quieres llevarlo a otra ventana. Sin coincidencia exacta de modelo, esfuerzo y herramienta verás «Evidencia pendiente».

## El mapa

![El mapa: proyectos, grupos e hilos en un árbol sobre negro, con cada rama del color de su estado](docs/map.png)

Un extra, aparte de la ronda. Todos tus hilos abiertos en un árbol vivo: proyecto, grupo, hilo y una línea con cómo acabó cada uno. Cada rama lleva el color de su estado, naranja si espera tu permiso, melocotón si te pregunta, azul si trabaja, verde si ha terminado y no lo has visto, rojo si se quedó a medias. Se actualiza solo, sin ningún agente en marcha y sin un modelo que lea nada.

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

Waitdeck lee en tu equipo, sin cuenta propia ni telemetría. Cuando autorizas y envías una respuesta o retomas un hilo desde el mapa, tu agente puede conectarse a su proveedor. Más en [SECURITY.md](SECURITY.md).

## Colaborar

`npm test` pasa todas las pruebas. Para añadir otro agente basta un archivo en `src/adapters/` que siga [el contrato](docs/CONTRACT.md). Los detalles están en [CONTRIBUTING.md](CONTRIBUTING.md) y los cambios en [CHANGELOG.md](CHANGELOG.md), los dos en inglés.

Si Waitdeck te ahorra una vuelta por tus chats, una estrella ayuda a que otros lo encuentren.

Waitdeck es un proyecto independiente, sin relación con T3 Code, Anthropic ni OpenAI. Licencia MIT.
