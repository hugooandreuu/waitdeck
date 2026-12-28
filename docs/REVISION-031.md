# Waitdeck 0.3.1 · Decisión de beta

Revisión de `86d789b` en la rama aislada `revision/0.3.1-final`. El commit original se bloqueaba en la séptima respuesta con seis turnos CLI largos en Chrome. La candidata corregida permite hacer el ensayo local. **Publicación en espera** hasta completar la lista final.

## Repetir la instalación y las regresiones

Desde la raíz de Waitdeck, con Node 22.15 o posterior y npm, ejecutar en orden. En PowerShell se puede usar `npm.cmd`.

```sh
npm run check:031
node --test test/resume.test.js test/round.test.js test/pending.test.js test/filters.test.js test/server.test.js test/pilot-031.test.js
npm test
```

El primer comando empaqueta el proyecto e instala el archivo local en una carpeta temporal con espacios, sin conexión ni scripts de instalación. Verifica el ejecutable instalado con `--version` y arranca su entrada con `--demo --no-open --port 0`. Comprueba 401 sin clave, demo sin permisos de envío, siete preguntas, cuatro en `tide-api` y los recursos servidos. Cierra el proceso y elimina solo su temporal. Cada ejecución crea una carpeta nueva en `evidence-local/pilot-031-*` con la página de ensayo y un CSV vacío de valoraciones. No se guarda la clave local.

Para la comprobación visual, abrir `docs/preview/index.html` y la dirección que imprime `node bin/waitdeck.js --demo --no-open --port 0`. Elegir español, filtrar por `tide-api`, entrar a la ronda, comprobar «Sugerencia» y descartar el primer falso positivo con «Esto ya no me espera». Al salir queda una pregunta. Terminar con Ctrl+C. Usar un perfil temporal y datos inventados.

## Regresiones y evidencia en Windows

| Reproducción | Condición de aceptación de la candidata | Prueba |
|---|---|---|
| Retener seis respuestas CLI y confirmar una séptima | Cada intento devuelve 202 mientras trabaja. «Salir» sigue disponible tras la comprobación inicial. El resumen espera la confirmación. | `resume.test.js`, `round.test.js` |
| Recargar durante un turno y responder al mismo hilo en otra pestaña | La recarga solo consulta recibos. La respuesta competidora no sobrescribe la primera ni pierde su borrador. | `resume.test.js`, `round.test.js` |
| Recargar tras un fallo conocido o perder la sesión antes de enviar | Un fallo definitivo permite editar. Si falta el recibo, se conserva la duda y no se reenvía automáticamente. Cambiar texto o revisión no permite reutilizar un recibo. | `resume.test.js`, `round.test.js` |
| Reiniciar el servidor durante la confirmación o sacar un hilo del proyecto o la búsqueda | La respuesta no se envía al nuevo proceso. La ronda mantiene el filtro y se conserva el texto escrito. | `round.test.js`, `filters.test.js` |
| Editar una respuesta en ronda, salir, enviar otro texto desde la tarjeta y recargar | El borrador anterior sigue accesible. Descartarlo conserva la marca de entrega. Una copia parcial conserva la pregunta pendiente. | `round.test.js`, `pending.test.js` |

En Chrome, una ejecución sobre la base dejó «Salir» bloqueado en el séptimo intento. En la candidata, con un adaptador simulado, se mantuvieron 20 turnos pendientes y se abrió una segunda pestaña para responder al primero. Tras recargar la inicial hubo 20 recibos, cero reenvíos y 20 llamadas únicas al simulador. La segunda conservó su «No». Se usó un perfil temporal y se simularon también las confirmaciones. Los casos automatizados separan el protocolo HTTP de la interfaz.

Con Node 26.5.0 y npm 11.17.0 pasó la instalación offline. En Chrome la vista previa y la demo local pasaron a 390, 700 y 1440 px sin desbordamiento horizontal. A 390 px la primera tarjeta empezó a 492 y 411 px respectivamente. La prueba estática recorrió cinco proyectos y abrió 20 sugerencias. La prueba automatizada registró ocho copias simuladas y doce entregas de demo, sin peticiones de red.

## Ensayo reproducible y piloto humano

1. Abrir el `index.html` de la carpeta que imprime `npm run check:031`. Filtrar por D1 a D5 en orden. Cada grupo tiene cuatro hilos H01 a H20. Abrir «Sugerencia», leer los hechos, ajustar los controles y revisar el borrador. Para comparar la misma secuencia se puede usar la tabla. El ensayo comprueba el funcionamiento y no genera valoraciones.
2. En D1 y D2 solo se copia. En D3 a D5 la página estática simula las entregas. Nunca iniciar agentes reales en este ensayo. Cualquier envío inesperado, destino equivocado o pérdida de texto obliga a parar.
3. En el piloto humano autorizado, usar cuatro hilos distintos por día durante cinco días. Mantener solo lectura los dos primeros días. Del tercero al quinto, seguir en solo lectura salvo autorización expresa para responder en la bandeja. Revisar destino, revisión y texto antes de cada confirmación. El piloto humano sigue pendiente.
4. En una copia de `ratings.csv` conservar día y número, añadir solo la regla mostrada y un resultado por hilo. No incluir textos, nombres, rutas ni identificadores reales. Usar `util` si ayuda a tomar la decisión, `inutil` si no aporta nada, `erroneo` si contradice los hechos o `ignorado` si se descartó sin usarlo. Elegir un solo resultado. Una valoración pendiente queda con las dos últimas columnas vacías.

| Posición diaria | Alcance | Trabajo | Riesgo | Regla de referencia en el ensayo |
|---|---|---|---|---|
| 1 | Pequeño | Separado | Rutina | `solo` |
| 2 | Grande | Separado | Rutina | `parallel` |
| 3 | Grande | Separado | Crítico | `review` |
| 4 | Pequeño | Explorar | Rutina | `isolate` |

También se admiten `clarify` para aclarar el alcance, `contract` para acordar el contrato, `pause` para pausar por cuota y `limit` para evitar más hilos. Registrar la regla que se vio.

```sh
npm run check:031 -- "<carpeta-del-ensayo>/ratings.csv"
```

El evaluador exige 20 hilos únicos. Cuenta como adverso cada resultado inútil, erróneo o ignorado. Siete adversos superan el 30 % y detienen el piloto incluso si faltan filas. Seis de veinte cumplen el umbral. Una muestra incompleta no permite aprobar. Cumplir el umbral no autoriza la publicación.

## Checklist de go/no-go

- [x] Suite completa en Windows con 457 pruebas aprobadas, 0 fallos y 2 omisiones por plataforma. Las dos omisiones cubren un ejecutable de shell y un bloqueo mediante archivo.
- [x] Instalación local en Windows con datos sintéticos, recursos íntegros y respuestas deshabilitadas.
- [x] Ronda, borradores y filtros probados con cambios de sesión, recarga y dos pestañas.
- [x] Ensayo de 20 hilos, CSV vacío y pruebas de límites de 6 y 7 resultados adversos.
- [ ] Verificar la candidata en Linux, macOS y en la versión mínima de Node, además de Windows.
- [ ] Completar cinco días y 20 valoraciones humanas. Ante siete adversas, recortar las reglas y repetir el piloto.
- [ ] Confirmar que no hubo incidentes de destinatario, envíos involuntarios ni pérdidas de borradores. La integración con proveedores reales queda sin validar.
- [ ] Revisar el resultado y obtener autorización expresa antes de integrar o publicar.
