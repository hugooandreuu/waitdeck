# Waitdeck

**[Pruébalo en tu navegador, sin instalar nada](https://hugooandreuu.github.io/waitdeck/)** · [La ronda](https://hugooandreuu.github.io/waitdeck/preview/index.html) · [El mapa](https://hugooandreuu.github.io/waitdeck/preview/map.html) · [Descargar](#cómo-se-abre) · [English](README.md)

**Contesta en una sola ronda todas las preguntas que te han dejado tus agentes de programación.** Para T3 Code, Claude Code y Codex.

[![Una ronda: una pregunta de T3 Code contestada por escrito y luego tres de Claude Code, que recibe una sola respuesta con las tres](docs/round.gif)](https://hugooandreuu.github.io/waitdeck/preview/index.html)

Los agentes de las imágenes y de la vista previa son inventados.

Pones en marcha cinco agentes de programación y miras a otro lado. Al cabo de una hora han terminado tres, y cada uno ha dejado dos preguntas al final de una respuesta larga. Abres cada chat, bajas, contestas y te dejas una.

**Waitdeck saca las preguntas de las respuestas y te las pone en una sola ronda**, de todos tus agentes, primero lo más urgente. Pulsas un botón o escribes una línea, y a cada agente le llega una única respuesta con todo contestado en orden.

Funciona con las sesiones que ya tienes, también las terminadas. Sin complementos dentro de tus agentes, sin un modelo que lea tus chats y sin cuenta.

## Cómo se abre

Hace falta [Node](https://nodejs.org) 22.15 o posterior. Funciona en Windows, macOS y Linux.

**Con un comando:**

```sh
npx github:hugooandreuu/waitdeck          # tus agentes
npx github:hugooandreuu/waitdeck --demo   # unos inventados
```

Ese usa Git. Sin Git, lo mismo con la copia empaquetada:

```sh
npx https://github.com/hugooandreuu/waitdeck/archive/refs/heads/main.tar.gz
```

**Con un zip:** [descárgalo](https://github.com/hugooandreuu/waitdeck/archive/refs/heads/main.zip), descomprímelo, abre una terminal en esa carpeta y ejecuta `node bin/waitdeck.js`. Las versiones fijas están en [Releases](https://github.com/hugooandreuu/waitdeck/releases).

**Con Git:**

```sh
git clone https://github.com/hugooandreuu/waitdeck.git
cd waitdeck
node bin/waitdeck.js
```

El mapa necesita una de estas dos últimas, una copia que se quede en tu ordenador. No hay paquetes que instalar ni nada que configurar: encuentra los agentes que ya usas.

## Qué te da

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/waitdeck-dark.png">
  <img alt="El tablero: arriba las preguntas que te esperan y debajo una tarjeta por agente" src="docs/waitdeck.png">
</picture>

- **La ronda.** Todas las preguntas pendientes de todos los agentes, una detrás de otra: opciones con la que recomienda el agente, sí o no, o texto libre. No se envía nada hasta que has leído la respuesta y pulsas enviar.
- Una tarjeta por sesión, por proyectos, con la línea del tiempo de lo que pediste y los ayudantes que ha lanzado.
- La urgencia de cada una y la frase que la explica. «Urgente: te pide que confirmes el nombre del comercio, para hoy».
- Consejos cuando algo no va bien: dos agentes con el mismo archivo, uno que lleva mucho esperándote, una cuota a punto de acabarse, un cambio grande que nadie ha revisado, una conversación resumida varias veces.
- Español e inglés, claro y oscuro.

## El mapa

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/map.png">
  <img alt="El mapa: proyectos, grupos e hilos en árbol, con el camino hasta los que te necesitan encendido" src="docs/map-light.png">
</picture>

Todos tus hilos abiertos en un árbol vivo: proyecto, grupo, hilo y una línea con cómo acabó cada uno. El camino hasta los que te necesitan va encendido. Se actualiza solo, sin ningún agente en marcha y sin un modelo que lea nada.

**En tu navegador**, con T3 Code, Claude Code y Codex juntos:

```sh
node bin/waitdeck-map.js open
```

Un clic en un hilo de T3 Code lo abre. En una sesión de Claude Code o Codex copia la orden de terminal que te devuelve a ella.

**Dentro de T3 Code**, como uno de sus propios hilos:

1. En Windows, ejecuta `node bin/waitdeck-map.js install`. Copia el programa a `~/.waitdeck/app`, lo enciende y lo arranca al iniciar sesión. Al acabar te dice qué escribir en T3 Code, Settings, MCP servers.
2. Abre un hilo llamado «Mapa», escribe «abre el mapa» y fíjalo. Solo se hace una vez.

`uninstall` quita el programa, su arranque al iniciar sesión y el permiso para retomar. Guarda el puerto y la clave, para que el hilo «Mapa» vuelva a funcionar si lo reinstalas; `uninstall --all` borra también eso. `status` te dice qué está encendido. En macOS y Linux `install` no cambia nada y te da los pasos para hacerlo a mano.

**El botón de retomar.** A un hilo cortado o sin cuota se le puede decir que siga desde el mapa. Está apagado hasta que ejecutes `node bin/waitdeck-map.js allow-resume`, solo existe para hilos de T3 Code y solo envía «sigue» (o «continue») cuando lo pulsas.

No compartas ni exportes el hilo «Mapa» ni el archivo `~/.waitdeck/map.html`: guardan la clave con la que la página lee los títulos de tus hilos en este ordenador. El mapa es una primera versión, probada solo en Windows.

## Qué funciona con cada agente

| | Ver las sesiones | Sabe si espera un permiso | Contestar desde Waitdeck |
|---|---|---|---|
| T3 Code | sí | sí | sí, con `--allow-replies` |
| Claude Code | sí | sí, con la sesión abierta | no, aún no hay vía oficial |
| Codex | sí | no | todavía no |

Si Waitdeck no puede saber el estado de una sesión, pone «no se sabe». No adivina.

Donde no se puede contestar desde Waitdeck, te copia la respuesta ya montada para que la pegues en el agente.

Las preguntas y la urgencia salen de reglas, no de un modelo. Por eso es gratis, privado e inmediato, y a veces se equivoca: puede dejarse una pregunta o tomar por pregunta una frase que no lo es. La respuesta completa está siempre a un clic. Si lee mal una frase, abre una incidencia con la frase (cambia antes los nombres).

## ¿Hay algo parecido?

Hay varias herramientas buenas que enseñan qué agente espera, y algunas permiten lanzarlos y controlarlos. La más cercana a la ronda es [Inbox](https://github.com/petekp/inbox), que también busca preguntas sin contestar: va como complemento dentro del agente y usa un modelo para leer cada respuesta. Waitdeck lee desde fuera, con reglas, y junta a todos tus agentes en la misma ronda. Si quieres más acierto y no te importan las llamadas a un modelo, prueba Inbox.

## Privacidad

Todo se queda en tu ordenador: sin cuenta, sin telemetría y sin internet. Solo lee, salvo que lo abras con `--allow-replies`. Más en [SECURITY.md](SECURITY.md).

## Colaborar

`npm test` pasa todas las pruebas. Para añadir otro agente basta un archivo en `src/adapters/` que siga [el contrato](docs/CONTRACT.md). Los detalles están en [CONTRIBUTING.md](CONTRIBUTING.md) y los cambios en [CHANGELOG.md](CHANGELOG.md), los dos en inglés.

Waitdeck es un proyecto independiente, sin relación con T3 Code, Anthropic ni OpenAI. Licencia MIT.
