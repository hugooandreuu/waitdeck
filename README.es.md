# Waitdeck

**[Míralo con datos inventados](docs/preview/index.html)** · [English](README.md)

![Waitdeck: arriba las preguntas que te esperan y debajo una tarjeta por agente](docs/waitdeck.png)

Pones en marcha cinco agentes de programación y miras a otro lado. Al cabo de una hora han terminado tres, y cada uno ha dejado dos preguntas al final de una respuesta larga. Abres cada chat, bajas, contestas y te dejas una.

**Waitdeck saca las preguntas de las respuestas y te las pone en una sola ronda**, de todos tus agentes, primero lo más urgente. Pulsas un botón o escribes una línea, y a cada agente le llega una única respuesta con todo contestado en orden.

Funciona con las sesiones que ya tienes, también las terminadas. Sin complementos dentro de tus agentes, sin un modelo que lea tus chats y sin cuenta.

## Cómo se abre

Hace falta [Node](https://nodejs.org) 22.15 o posterior. Funciona en Windows, macOS y Linux.

```sh
node bin/waitdeck.js          # tus agentes
node bin/waitdeck.js --demo   # unos inventados, para echar un vistazo
```

No hay nada que instalar ni que configurar: encuentra los agentes que ya usas.

## Qué te da

![La ronda: una pregunta cada vez y debajo los agentes que vienen después](docs/round.png)

- **La ronda.** Todas las preguntas pendientes de todos los agentes, una detrás de otra: opciones con la que recomienda el agente, sí o no, o texto libre. No se envía nada hasta que has leído la respuesta y pulsas enviar.
- Una tarjeta por sesión, por proyectos, con la línea del tiempo de lo que pediste y los ayudantes que ha lanzado.
- La urgencia de cada una y la frase que la explica. «Urgente: te pide que confirmes el nombre del comercio, para hoy».
- Consejos cuando algo no va bien: dos agentes con el mismo archivo, uno que lleva mucho esperándote, una cuota a punto de acabarse, un cambio grande que nadie ha revisado, una conversación resumida varias veces.
- Español e inglés, claro y oscuro.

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

`npm test` pasa todas las pruebas. Para añadir otro agente basta un archivo en `src/adapters/` que siga [el contrato](docs/CONTRACT.md).

Waitdeck es un proyecto independiente, sin relación con T3 Code, Anthropic ni OpenAI. Licencia MIT.
