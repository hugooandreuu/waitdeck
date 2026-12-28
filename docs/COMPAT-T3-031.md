# Waitdeck 0.3.1 y T3 Code del 28 de diciembre

Revisión de compatibilidad sobre `3412a84` frente a [T3 Code v0.1.19-nightly.20261228.6911](https://github.com/pingdotgg/t3code/releases/tag/v0.1.19-nightly.20261228.6911). Se contrastaron los cambios de T3 con proyecciones SQLite inventadas. La rama del piloto queda intacta.

## Qué confirma Waitdeck

- **En cola** indica que T3 respondió `Queued` o muestra un turno en cola. Puede estar en pausa. **Pendiente** cubre una instrucción que T3 aún podría convertir en otro turno.
- **Enviado** indica que el comando de T3 respondió `Sent`. El nombre histórico del resultado en la API es `delivered`.
- **Recibido por el agente** requiere confirmación del proveedor. Una entrada en el historial o un turno activo no bastan. Waitdeck carece de esa confirmación.
- **Ejecutado** requiere comprobar el resultado de esa instrucción. Un turno terminado, por sí solo, tampoco lo demuestra. Ante una duda se consulta el hilo original y se evita repetir el mensaje.

## Casos reproducidos

- [Recuperación tras /compact, #67005](https://github.com/pingdotgg/t3code/pull/67005). Se simulan dos reinicios, una compactación fallida y la liberación parcial de la cola. Cada cambio de pausa invalida la revisión anterior. Una pausa previa se conserva aunque otra tarea arranque. El mapa mantiene visible la cola antigua. Waitdeck nunca libera la cola.
- [Resultado del subagente, #66995](https://github.com/pingdotgg/t3code/pull/66995). El padre muestra la petición pendiente del hijo cancelado. Al responder en T3, el hijo pasa por trabajo y fin. Esta lectura ya funcionaba. La prueba comprueba que la salida estructurada privada no pasa a la bandeja. La entrega del resultado al padre corresponde a T3.
- [Mensaje tardío de Antigravity, #66833](https://github.com/pingdotgg/t3code/pull/66833). Se cubren la instrucción pendiente antes de existir una cola, la promoción desde cola y el turno posterior. Se conserva la conversación y se evita volver a preguntar por una respuesta anterior a un mensaje del usuario en el mismo turno. Esta última regla depende del orden temporal y puede ocultar una pregunta si el usuario cambió de tema.
- **Stop** se reconoce por una solicitud de interrupción completada del último turno efectivo. Una cancelación genérica por sí sola resulta insuficiente. Tras Stop, la bandeja y el mapa retiran la sugerencia de continuar. Una petición con revisión antigua recibe HTTP 409 y una nueva queda sin permiso de envío. Un turno posterior independiente puede volver a admitir respuestas.

## Reproducción local

Desde la raíz de la rama, con Node 26.5.0 en Windows, se ejecutó el siguiente conjunto.

```sh
npm run build:preview
node --test test/adapters-t3.test.js test/map.test.js test/pending.test.js test/lang.test.js test/coach.test.js
npm test
```

Pasaron las 79 pruebas específicas. La suite completa tuvo 466 aprobadas, cero fallos y dos omitidas por plataforma. El mapa localizado más grande ocupó 59.494 bytes de los 60.000 permitidos.

La prueba `read-only CLI` arranca `node bin/waitdeck.js --no-open --port 0` con un directorio de usuario temporal. Consulta la página y el estado autenticado, comprueba los datos ficticios y cierra únicamente su propio proceso. El envío HTTP usa un lanzador simulado en otro proceso de prueba. La recarga, la pestaña desactualizada y el mapa se prueban mediante DOM simulado.

No se ejecutaron T3 ni proveedores reales, reinicios reales, envíos reales ni pruebas en macOS o Linux. Tampoco se verificó la carrera entre la última lectura y un Stop posterior a esa lectura. Ninguna prueba sintética cuenta como valoración humana.

## Criterio para el piloto

Mantener la versión en curso en solo lectura. Si aparece una pausa, Stop o una entrega ambigua, comprobar el hilo en T3 antes de continuar. Bloquear la apertura de envíos si se sugiere repetir un mensaje en cola o reanudar tras Stop. Antes de habilitar respuestas, validar la candidata en un entorno separado con la versión de T3 que se vaya a usar. Mantener el [criterio de cinco días y veinte hilos](REVISION-031.md) y frenar con siete valoraciones adversas.
