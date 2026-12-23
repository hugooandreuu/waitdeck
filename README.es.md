# Waitdeck

**[Míralo con datos inventados](docs/preview/index.html)** · [English](README.md)

![Waitdeck: una tarjeta por agente, primero los que te esperan](docs/waitdeck.png)

Pones en marcha cinco agentes de programación, miras a otro lado y al cabo de una hora no sabes cuál sigue trabajando, cuál ha terminado y cuál lleva desde las nueve y diez esperando un sí.

Waitdeck los pone en una sola página. Lee lo último que ha dicho cada agente y te dice **qué necesita de ti, con qué urgencia y para cuándo**.

## Cómo se abre

Hace falta [Node](https://nodejs.org) 22.13 o posterior. Funciona en Windows, macOS y Linux.

```sh
node bin/waitdeck.js          # tus agentes
node bin/waitdeck.js --demo   # unos inventados, para echar un vistazo
```

No hay nada que instalar ni que configurar: encuentra los agentes que ya usas.

## Qué te da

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

La urgencia sale de reglas, no de un modelo: por eso es gratis y privada, y a veces se equivoca. Si lee mal una frase, abre una incidencia con la frase (cambia antes los nombres).

## Privacidad

Todo se queda en tu ordenador: sin cuenta, sin telemetría y sin internet. Solo lee, salvo que lo abras con `--allow-replies`. Más en [SECURITY.md](SECURITY.md).

## Colaborar

`npm test` pasa todas las pruebas. Para añadir otro agente basta un archivo en `src/adapters/` que siga [el contrato](docs/CONTRACT.md).

Waitdeck es un proyecto independiente, sin relación con T3 Code, Anthropic ni OpenAI. Licencia MIT.
