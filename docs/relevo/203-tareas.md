# Encargo · 203, tareas y orquestador

Haces la spec 203, tareas y orquestador (`docs/specs/203-tareas-y-orquestador.md`). Es la pieza que manda en la fecha del caso guía: con ella, algo que pide una persona se reparte, se hace y se ve en la oficina. Este encargo sustituye a la parte de la 203 del anterior.

Lee antes `docs/ENCARGO.md` (secciones 2, 3, 8, 12 y 13), «Cómo trabaja un agente» en `docs/arquitectura.md` entero, las ADRs 003, 006 y 008, la cabecera de `apps/server/src/flows/index.ts` y los ficheros `api/work.ts`, `turns.ts`, `context.ts`, `tools.ts` y `live.ts` de `packages/contracts/src`. El diseño está cerrado: si al programarlo ves que algo no funciona, para y dímelo con la prueba delante.

## Por dónde va

Escrito el 1 de enero de 2027, al acabar los ocho puntos. Todo está en la rama `spec/203-tareas`, sin subir. Trabaja en tu propia copia: `git switch spec/203-tareas`, `pnpm install --prefer-offline`, `pnpm worktree:env` y `pnpm db:reset --si`.

**En una frase:** está todo, con la 103 ya juntada. Solo falta que lo atascado salga en «te esperan», que es una lista de la 301. Se piden, se leen, se cancelan y se siguen tareas por sus rutas, sus eventos los lee quien puede leer la tarea, y un vigilante avisa de lo que se queda parado.

### Hecho, y con qué prueba

| Qué                                                                                                      | Dónde (`modules/work`)            | Prueba (`test/db`)                            |
| -------------------------------------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------- |
| Matar el proceso a mitad de un turno, entre dos pasos y esperando a una persona                          | `advance.ts`, `turn.ts`           | `tasks-crash.test.ts`                         |
| Qué toca después, decidido en un solo sitio y sin mirar la base de datos                                 | `next.ts`                         | todas las de `tasks-*`                        |
| La fila de cada agente, cuatro pensando a la vez, doce pasos por turno, tope de gasto                    | `turn.ts`, `src/slots.ts`         | `tasks.test.ts`, `unit/slots.test.ts`         |
| Tareas hijas: paga la madre, no tienen hijas, cinco como mucho, y la madre espera y vuelve a planificar  | `tools.ts`, `open.ts`             | `tasks.test.ts`                               |
| Plan que no vale: se dice una vez qué falla y, si insiste, se pregunta. Lo que contesta la persona manda | `plan.ts`, `ask.ts`               | `tasks-plan.test.ts`                          |
| Revisión del orquestador con el modelo de revisor, segunda vuelta, y los problemas a la vista            | `pieces.ts`, `result.ts`          | `tasks-review.test.ts`                        |
| El modelo que falla o tarda: cuatro intentos y se deja a una persona                                     | `turn-ask.ts`, `turn-answer.ts`   | `tasks-faults.test.ts`                        |
| Parar, reanudar, mudar y borrar un agente con trabajo, desde sus rutas                                   | `stops.ts`, y ganchos en `agents` | `tasks.test.ts`, `tasks-faults.test.ts`       |
| Quién lee una tarea, en una sola condición (`readableBy`), y la lista, la ficha y sus rutas              | `read.ts`, `list.ts`, `routes.ts` | `tasks-read.test.ts`, `two-companies`         |
| Qué sabía cada agente, sin lo que quien mira no podría abrir por su cuenta                               | `knew.ts`                         | `tasks-read.test.ts`                          |
| Cancelar, con las hijas y cortando la llamada en marcha; y seguir sin pagar dos veces                    | `manage.ts`, `agents/watch.ts`    | `tasks-cancel.test.ts`                        |
| Latido, plazos y vigilante en los dos papeles                                                            | `watcher.ts`, `turn-ask.ts`       | `tasks-watch.test.ts`                         |
| Quién lee los eventos de una tarea: quien puede leer la tarea                                            | `office/sight.ts`, `read.ts`      | `tasks-events.test.ts`, `event-cut`           |
| Lo que se hace con una tarea, en la auditoría y con palabras                                             | `audit-words.ts`                  | `audit-words.test.ts`                         |
| `directory.find`, y que cada persona sepa que la han consultado                                          | `tools.ts`, `knew.ts`             | `tasks-read.test.ts`                          |
| Borrar una ficha borra lo que los agentes consultaron de ella, también a medio turno                     | `forget.ts`, migración 0024       | `forgotten-person.test.ts`                    |
| Tablas, limpieza de ficheros, `listDuties`, `mayUse`, `lockAgents` y costes                              | puntos 1 y 2                      | `tasks-tables`, `sweep-files`, `work-support` |

### Cómo está montado

- **Un turno va en cinco ficheros.** `turn.ts` es el flujo: empezar, preguntar, recoger, usar. Cada cosa tiene el suyo: `turn-ask.ts`, `turn-answer.ts` y `turn-use.ts`. Todos pasan por `turn-step.ts`: coger el paso, ver qué toca, terminarlo o dejarlo. La puerta de la 301 va entre `turn-use.ts` y `tools.ts`.
- Las preguntas pendientes se leen solo con `pendingQuestions` (`questions.ts`), y los sitios contados se reparten con `src/slots.ts`, también en el correo que sale.
- **Un flujo no recuerda nada.** El de tarea mira, hace lo que toca y se duerme. El de turno hace lo mismo con `task_round`. Todo sale de las tablas, así que uno roto se sustituye por otro con otro identificador.
- **`holdTask` va siempre lo primero** al cambiar una tarea. Bloquea la tarea y a todos sus agentes de una vez, en el orden de siempre.
- **`show` va siempre lo último.** Recalcula cómo queda la tarea y cada agente a partir de sus pasos.
- **Lo que se aparca** (`budget_stopped`, `stuck`) deja libre la fila: el paso vuelve a `waiting`, `turn_id` queda a null y sus rondas se guardan. Su agente se queda mostrándolo hasta que alguien sigue o cancela.
- **El vigilante no hace ni reinicia nada: avisa.** Lo que está mal sale de las tablas en `findTroubles`, y se vuelve a mirar con la tarea en la mano antes de decirlo.
  - Lento: pasado el plazo (un minuto para el plan y la revisión, cinco para el trabajo) y con latido. No se corta.
  - Atascado: 45 segundos sin latido, 75 sin que nadie lo coja, o un flujo roto. Mira cada 30 segundos, así que lo primero tarda entre uno y uno y medio minutos en decirse.
  - Si nadie ha mirado en dos minutos, empieza a contar de nuevo: el ordenador estaba suspendido, y quien trabajaba también.
  - Si el flujo sigue vivo, el paso conserva su `turn_id` y al volver el worker sigue solo. Si está roto, lo queda a null y hace falta `resumeTask`.
  - Cuando nadie sigue con la tarea entre dos pasos, queda un paso `assign` «Seguir con la tarea». Se cierra solo si el flujo vuelve.
- **Solo late quien está con el turno.** Cambiar de estado a un agente ya no toca `heartbeat_at`: si lo hiciera, el vigilante haría parecer vivo a uno muerto.
- **`resumeTask` pone un flujo de tarea nuevo** en el lugar del que hubiera. El viejo, si vuelve, ve que ya no le toca y acaba. El del turno se conserva mientras siga abierto.
- **A un agente parado lo miran tres sitios**, y hacen falta los tres: al empezar, entre dos cosas, y justo antes de usar una herramienta.

### Decidido por el camino

- Una revisión que no se entiende dos veces no para la tarea: el resultado dice que nadie lo ha revisado.
- Si se borra a un agente antes de que empiece su parte, el orquestador vuelve a planificar.
- Si el orquestador está parado, no se reparte nada, y tampoco se manda a revisar.
- Dar más dinero pide `budget.edit` en toda la empresa, o en **todos** los departamentos por los que han pasado la tarea que paga y sus hijas.
- `listTasks` suma `status` y `view`, y `view` vale `open` si no se dice: `status=done` a solas no devuelve nada.
- Una pieza del contexto se tapa si algo de lo que lleva no se puede abrir, aunque el resumen del paso sí se lea en la tarea. Quien lee toda la empresa la ve también cuando el documento se ha borrado.
- Al cancelar queda un paso `close` que dice quién lo ha hecho.
- En la auditoría, de una tarea queda qué se hizo y con cuál, nunca cómo se llama. De una pregunta, que se contestó; ni la pregunta ni la respuesta.
- **Seguir con una tarea no abre otro turno si el suyo sigue abierto.** Una respuesta que nadie ha recogido solo la tiene el turno que la pidió: con otro, se pagaría dos veces. Otro nuevo, solo si el suyo está roto o ha terminado.
- **Una tarea apunta el departamento del agente dos veces**: al repartir y al empezar el turno, que es cuando se junta lo que se le da. Entre una y otra lo pueden haber mudado.
- Ningún mensaje de error dice cómo se llama una tarea que quien lo lee no puede abrir, ni `childTaskIds` que existe. De esas solo se dice cuántas son, y solo al ir a borrar a su agente.
- **Solo late quien espera al modelo**, que es lo único que puede tardar. Usar herramientas no late.
- Lo que un agente consultó de una ficha lo puede leer quien lee la tarea, porque las fichas las ve toda la empresa. Si la ficha se borra, se borra con ella.
- Al borrar una ficha, el turno que la tenía delante vuelve a la cola de su agente y sigue en otro flujo. Lo que había pedido y no estaba hecho no se hace: lo pidió con esos datos.
- Lo que sale de una tarea lo puede leer también quien pidió la madre.
- En las instrucciones del plan se añade que cada paso diga todo lo que el agente necesita: el agente no ve la petición.
- Las que ya estaban: `task_step.agent_id` sin clave foránea; `task_department` solo crece; lo pedido y el presupuesto no se cambian; **quien guarde ficheros que no sean documentos tiene que añadirse en `sweep.ts`, o se le borrarían**.

### Lo que viene

Nada más en esta spec, salvo lo que diga la revisión. Para las que siguen:

1. **301.** «Te esperan» (`listWaiting`) tiene que enseñar lo atascado y lo parado por presupuesto: son los pasos con `stopped`. `useTool` es el único sitio por el que pasa una herramienta.
2. **302.** En `knew.ts`, las piezas `mail` y `reading` van tapadas para quien no lee toda la empresa, hasta que la 302 diga quién puede leer un correo.
3. **303.** Al cerrar una tarea, `assignee` queda a null. Quien la recibió tiene que constar en otro sitio, o dejará de poder leerla.
4. **La nota se usa una vez**: va al plan o al turno que sale de ella, y a ninguno más.
5. El vigilante nunca pone `slow` a quien espera a una persona: `setAgentState` lanza.

### Comprobado a mano

- Con la API y el worker en dos procesos y el reloj de verdad: se pide una oferta, se mata el worker a mitad del trabajo, a los 86 segundos la tarea sale atascada y dice por qué, y al arrancar otro worker termina sola.
- Con `pnpm dev`: el orquestador sale de su despacho, llega a la mesa de marketing, marketing prepara la oferta y los dos quedan libres. `.capturas/203-en-la-mesa.png` y `203-terminada.png`.

### Sin mirar

- **Un modelo de verdad.** Nunca se ha llamado a ninguno. En un turno de trabajo no se le obliga a usar una herramienta: si contesta con texto se le dice una vez, y a la segunda el paso falla.
- **Muchas tareas a la vez.** La prueba más grande tiene cinco agentes y cinco tareas. El revisor probó con 40 a la vez, sin perder ni duplicar ninguna.
- La limpieza lee primero los ficheros y después los documentos, y ese orden importa. No hay prueba de ello.
- Los avisos de la 201 (`docs/relevo/avisos-201.md`): no se ha arreglado ninguno.
- **Lo que un agente repite de una ficha con sus palabras** se queda al borrarla: en el resultado de su paso, en la tarea, en el evento que lo cuenta, en lo que encargue a otros o en un documento. Se borran las copias de la ficha y lo que el modelo iba diciendo a medio turno, y nada más.

### Sabotajes

Se han roto a propósito 93 cosas, una a una, y todas las nota ya alguna prueba. Las 40 primeras se rompieron al acabar el punto 5 y no se han repetido. Otra más no la notaba nadie porque sobraba: un segundo cerrojo del vigilante, que se ha quitado. Doce no las notaba nadie, y por eso hay pruebas nuevas. De los puntos 3 a 5: un agente parado que sigue (tres sitios distintos), el orquestador parado que reparte, que al reanudarlo no despierten sus tareas, una herramienta que falla a medias, mandar dos veces al modelo lo que ya consultó, y que conteste a un dato quien puede leer la tarea pero no la pidió. De los puntos 7 y 8: los intentos que no se cuentan de nuevo al seguir, avisar de toda la fila y no solo del primero, avisar cuando alguien acaba de llegar, y un agente que seguía lento después de pararlo y reanudarlo.

El revisor rompió otras 20, y 16 no las notaba nadie. Quince tienen ya su prueba. La otra era una línea que sobraba, el latido al coger el turno, y se ha quitado. De lo arreglado en esa revisión se han roto 15 cosas más, y todas se notan.

## Dónde

La rama ya existe: esto fue para empezar.

Sal de `main`, que ya tiene la 201 y la 102 enteras. No uses `base/203`: se quedó atrás. `git switch -c spec/203-tareas main`, `pnpm install`, `pnpm worktree:env` y `pnpm db:reset --si`.

## Lo que ya tienes hecho

De la 102 (`src/flows/index.ts`):

- `startFlow(tx, flujo, id, { queue: agentId })` y `wakeFlow(tx, flujo, id)`, siempre en la transacción del cambio que los causa. El identificador es el de la tarea, el turno o la acción.
- **La fila**: los de una misma `queue` van de uno en uno y por orden, aunque sean flujos distintos. Uno que duerme conserva su sitio. Por eso ninguno puede esperar a otro de su misma fila: el flujo de la tarea no lleva fila; los turnos, la de su agente.
- `flow.withOrg` (base de datos, exactamente una vez), `flow.step` (fuera de la base de datos; si el proceso muere a mitad, se repite entero) y `flow.waitForWake(segundos)`. Un flujo mira siempre antes de esperar.
- Un paso que lanza queda fallido para siempre. Lo que haya que saber de un fallo del modelo lo devuelve el paso; no lo lanza. Un flujo roto no se reanuda: se arranca otro con otro identificador, que lee de la base de datos qué está hecho.
- Los nombres de los pasos acaban en la consola: dicen qué se hace, no a quién.

De la 201 (tuya, y arreglada por mí mientras esperabas: lee sus siete últimos commits): `openModelCalls` y su `callModel`, `isHalted`, `compileContext`, `addToContext`, `readContext`, `dataOf`, `setAgentState`. Lo que cambia para ti:

- `callModel` devuelve también `refused`: lo que el modelo pidió mal, ya contestado. Va con los resultados de las demás herramientas en la ronda siguiente, y al contexto guardado con `toolResultPiece(result, [])`. Un turno en el que todo lo pidió mal no ha terminado: sigue. `test/db/turns.test.ts` lo hace.
- `compileContext` y `addToContext` no se pueden repetir para un mismo paso: siempre dentro de `flow.withOrg`. Pruébalo matando el proceso.
- Un plan solo se le compila al orquestador.
- Las paradas tienen nivel. A ti te da igual: `isHalted` mira todas.
- El mensaje de un error de la base de datos lleva dentro lo que se estaba guardando. A la consola, solo con `report`; y nunca en el `problem` de un paso ni en un evento.

De la 202 (tuya): `documents.search`, `documents.read` y `offers.prepare`.

## Por este orden

1. **La prueba que manda, en rojo**: matar el proceso a mitad de un turno, entre dos pasos y esperando a una persona. Al volver, la tarea termina sin repetir la llamada al modelo ni duplicar pasos o eventos. El banco de la 102 (`test/db/bench.ts`, `flows-crash.test.ts`) ya sabe matar procesos.
2. Las tablas: `task`, `task_step`, la pregunta y lo que haga falta. Con ellas, dos cosas pendientes de la 202: la clave foránea de `document.task_id`, y la limpieza que quita del disco los ficheros sin documento.
3. Flujo de tarea y flujo de turno. El de acción es de la 301.
4. El plan, las preguntas y lo que contesta la persona, que manda sobre el modelo.
5. La revisión por otro agente, con su restricción en la base de datos.
6. Los eventos y el estado de cada agente. Comprueba que aplicar todos los eventos da lo mismo que leer la base de datos.
7. Latido, plazos y el vigilante, en los dos papeles y con reloj falso en las pruebas.
8. Cancelar y seguir. Las rutas de `workEndpoints`, menos las del chat (204).

Informa al acabar el 5 y al acabar todo. En el primer informe, solo lo que deba saber antes de seguir.

## Lo que es fácil hacer mal

- **Al llegar a un tope**, la tarea se aparca en `budget_stopped` y espera a una persona. Seguir con más dinero pide `budget.edit`.
- **Reanudar una parada despierta los flujos** que esperaban por ella, en la misma transacción.
- **Borrar un agente** mira si tiene trabajo en cola o a medias: si lo tiene, `conflict` y dice cuál.
- Un agente parado conserva su sitio en la fila, pero no ocupa uno de los cuatro del worker mientras espera.
- Una herramienta que escribe va dentro de `flow.withOrg`: lo que devuelve el paso se guarda en la misma transacción, y repetirlo no deja dos ofertas.
- `prepareOffer` recibe todo lo que el agente tenía delante. Lo sabe el compilador de contexto: pásaselo desde ahí.
- El plan solo puede nombrar agentes y responsabilidades de la lista que se le dio. Con otro, se repite una vez y luego se pregunta.
- Hasta la 103, quién tiene cada responsabilidad está en `person_responsibility`, con los datos de ejemplo. Si te falta una función para leerlo, ponla en un fichero nuevo de `modules/people` y expórtala en su `index.ts`: es lo único que puedes tocar ahí.
- Hasta la 303 no hay tarjeta de traspaso. Un plan con `handoffTo` deja la tarea terminada, con su resultado, y dice a quién le tocaría. No finjas la tarjeta.
- Hasta la 301, una herramienta con efecto fuera de la empresa se rechaza y lo dice.
- Quién puede leer cada evento de una tarea: la 103 deja la función que decide al leer. Tú le añades los departamentos de la tarea. Si no ha entrado aún, deja escrita la tuya y dímelo.

## Ficheros

Tuyos: `apps/server/src/modules/{agents,work}`, lo que toques de `knowledge` por la limpieza, `ports/{model,storage}.ts`, `models.json`, sus pruebas, sus migraciones (de la 0020 a la 0039, siguiendo la numeración) y `evals`. En `main.ts`, `http/server.ts`, `fixtures.ts` y `two-companies.test.ts`, solo las líneas de tus módulos. El carril nucleo trabaja a la vez en el resto de `apps/server`. Contratos y `testkit` son míos: si el modelo simulado necesita saber algo más, pídelo.

## Cómo se comprueba

- Pruebas en rojo primero. Mientras trabajas, solo las tuyas; `pnpm verify` antes de cada informe. Las de navegador enteras las paso yo antes de juntar.
- Lo pesado, con `pnpm exec node scripts/turn.ts --corta <orden>`. Nada fuera de ahí: el equipo tiene 16 GB para todos.
- Rompe a propósito lo que más importa (plan con un agente inventado, revisión hecha por quien lo hizo, dos turnos del mismo agente a la vez, respuesta de la persona que el modelo ignora, tarea madre que se cierra con una hija abierta, agente parado que sigue) y di qué no notó nadie.
- Al final, a mano y con `pnpm dev`: pide algo al orquestador por la ruta, y mira en la oficina cómo se reparte y termina. Dos capturas en `.capturas/`, y míralas.

## Qué no hacer

- Llamar a un modelo de verdad: no hay clave, y las pruebas no la usan nunca.
- Una regla de seguridad en las instrucciones del modelo. Va en código, o no cuenta.
- Bucles que piensan solos, sondeos cortos a la base de datos, y cualquier métrica por persona, aunque sea interna.
- Importar DBOS fuera de `src/worker`, o usar `@dbos-inc/vercel-ai`.

Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.
