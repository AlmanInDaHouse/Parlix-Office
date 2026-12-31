# Encargo · 203, tareas y orquestador

Haces la spec 203, tareas y orquestador (`docs/specs/203-tareas-y-orquestador.md`). Es la pieza que manda en la fecha del caso guía: con ella, algo que pide una persona se reparte, se hace y se ve en la oficina. Este encargo sustituye a la parte de la 203 del anterior.

Lee antes `docs/ENCARGO.md` (secciones 2, 3, 8, 12 y 13), «Cómo trabaja un agente» en `docs/arquitectura.md` entero, las ADRs 003, 006 y 008, la cabecera de `apps/server/src/flows/index.ts` y los ficheros `api/work.ts`, `turns.ts`, `context.ts`, `tools.ts` y `live.ts` de `packages/contracts/src`. El diseño está cerrado: si al programarlo ves que algo no funciona, para y dímelo con la prueba delante.

## Por dónde va

Escrito el 1 de enero de 2027, al acabar los puntos 8 y 7. Todo está en la rama `spec/203-tareas`, sin subir. Trabaja en tu propia copia: `git switch spec/203-tareas`, `pnpm install --prefer-offline`, `pnpm worktree:env` y `pnpm db:reset --si`.

**En una frase:** está todo menos el punto 6, que espera a que la 103 entre en `main`, y la prueba a mano en la oficina. Se piden, se leen, se cancelan y se siguen tareas por sus rutas, y un vigilante avisa de lo que se queda parado.

### Hecho, y con qué prueba

| Qué                                                                                                      | Dónde (`modules/work`)            | Prueba (`test/db`)                            |
| -------------------------------------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------- |
| Matar el proceso a mitad de un turno, entre dos pasos y esperando a una persona                          | `advance.ts`, `turn.ts`           | `tasks-crash.test.ts`                         |
| Qué toca después, decidido en un solo sitio y sin mirar la base de datos                                 | `next.ts`                         | todas las de `tasks-*`                        |
| La fila de cada agente, cuatro pensando a la vez, doce pasos por turno, tope de gasto                    | `turn.ts`, `slots.ts`             | `tasks.test.ts`, `unit/slots.test.ts`         |
| Tareas hijas: paga la madre, no tienen hijas, cinco como mucho, y la madre espera y vuelve a planificar  | `tools.ts`, `open.ts`             | `tasks.test.ts`                               |
| Plan que no vale: se dice una vez qué falla y, si insiste, se pregunta. Lo que contesta la persona manda | `plan.ts`, `ask.ts`               | `tasks-plan.test.ts`                          |
| Revisión del orquestador con el modelo de revisor, segunda vuelta, y los problemas a la vista            | `pieces.ts`, `result.ts`          | `tasks-review.test.ts`                        |
| El modelo que falla o tarda: cuatro intentos y se deja a una persona                                     | `turn.ts`                         | `tasks-faults.test.ts`                        |
| Parar, reanudar, mudar y borrar un agente con trabajo, desde sus rutas                                   | `stops.ts`, y ganchos en `agents` | `tasks.test.ts`, `tasks-faults.test.ts`       |
| Quién lee una tarea, en una sola condición (`readableBy`), y la lista, la ficha y sus rutas              | `read.ts`, `list.ts`, `routes.ts` | `tasks-read.test.ts`, `two-companies`         |
| Qué sabía cada agente, sin lo que quien mira no podría abrir por su cuenta                               | `knew.ts`                         | `tasks-read.test.ts`                          |
| Cancelar, con las hijas y cortando la llamada en marcha; y seguir sin pagar dos veces                    | `manage.ts`, `agents/watch.ts`    | `tasks-cancel.test.ts`                        |
| Latido, plazos y vigilante en los dos papeles                                                            | `watcher.ts`, `turn.ts`           | `tasks-watch.test.ts`                         |
| Tablas, limpieza de ficheros, `listDuties`, `mayUse`, `lockAgents` y costes                              | puntos 1 y 2                      | `tasks-tables`, `sweep-files`, `work-support` |

### Cómo está montado

- **Un flujo no recuerda nada.** El de tarea mira, hace lo que toca y se duerme. El de turno hace lo mismo con `task_round`. Todo sale de las tablas, así que uno roto se sustituye por otro con otro identificador.
- **`holdTask` va siempre lo primero** al cambiar una tarea. Bloquea la tarea y a todos sus agentes de una vez, en el orden de siempre.
- **`show` va siempre lo último.** Recalcula cómo queda la tarea y cada agente a partir de sus pasos.
- **Lo que se aparca** (`budget_stopped`, `stuck`) deja libre la fila: el paso vuelve a `waiting`, `turn_id` queda a null y sus rondas se guardan. Su agente se queda mostrándolo hasta que alguien sigue o cancela.
- **El vigilante no hace ni reinicia nada: avisa.** Lo que está mal sale de las tablas en `findTroubles`, y se vuelve a mirar con la tarea en la mano antes de decirlo.
  - Lento: pasado el plazo (un minuto para el plan y la revisión, cinco para el trabajo) y con latido. No se corta.
  - Atascado: 45 segundos sin latido, 75 sin que nadie lo coja, o un flujo roto, que se dice en cuanto se ve.
  - Si el flujo sigue vivo, el paso conserva su `turn_id` y al volver el worker sigue solo. Si está roto, lo queda a null y hace falta `resumeTask`.
  - Cuando nadie sigue con la tarea entre dos pasos, queda un paso `assign` «Seguir con la tarea». Se cierra solo si el flujo vuelve.
- **Solo late quien está con el turno.** Cambiar de estado a un agente ya no toca `heartbeat_at`: si lo hiciera, el vigilante haría parecer vivo a uno muerto.
- **`resumeTask` pone flujos nuevos** en el lugar de los que hubiera, el de tarea y los de turno. Los viejos, si vuelven, ven que ya no les toca y acaban.
- **A un agente parado lo miran tres sitios**, y hacen falta los tres: al empezar, entre dos cosas, y justo antes de usar una herramienta.

### Decidido por el camino

- Una revisión que no se entiende dos veces no para la tarea: el resultado dice que nadie lo ha revisado.
- Si se borra a un agente antes de que empiece su parte, el orquestador vuelve a planificar.
- Si el orquestador está parado, no se reparte nada, y tampoco se manda a revisar.
- Dar más dinero pide `budget.edit` en toda la empresa, o en **todos** los departamentos por los que han pasado la tarea que paga y sus hijas.
- `listTasks` suma `status` y `view`, y `view` vale `open` si no se dice: `status=done` a solas no devuelve nada.
- Una pieza del contexto se tapa si algo de lo que lleva no se puede abrir, aunque el resumen del paso sí se lea en la tarea. Quien lee toda la empresa la ve también cuando el documento se ha borrado.
- Al cancelar queda un paso `close` que dice quién lo ha hecho.
- Lo que sale de una tarea lo puede leer también quien pidió la madre.
- En las instrucciones del plan se añade que cada paso diga todo lo que el agente necesita: el agente no ve la petición.
- Las que ya estaban: `task_step.agent_id` sin clave foránea; `task_department` solo crece; lo pedido y el presupuesto no se cambian; **quien guarde ficheros que no sean documentos tiene que añadirse en `sweep.ts`, o se le borrarían**.

### Lo que viene

1. **Punto 6.** Lo básico está: las pruebas comparan los eventos con la base de datos. Falta quién puede leer cada evento, con la función de la 103. **En los eventos de una tarea manda la tarea, no dónde esté hoy el agente**, así que hay que cambiar `departmentsOfEvents`, que hoy suma el departamento actual del agente:
   - Con `taskId`: los departamentos por los que ha pasado la tarea y aquel al que se manda. El del agente, no.
   - Sin tarea: el departamento del agente.
   - `agent.state`: solo el departamento del agente, aunque lleve `taskId`. Si no, la foto y los eventos no coincidirían.
   - La prueba: un agente de Ventas hace una tarea y se muda a IT. Quien lleva IT no lee sus eventos enteros, y quien lleva Ventas los sigue leyendo.
   - Al juntar `main`, dejarlo escrito en la spec 203 y en `docs/arquitectura.md`.
2. **A mano, con `pnpm dev`:** pedir algo al orquestador por la ruta, ver en la oficina cómo se reparte y termina, y dejar dos capturas en `.capturas/`.
3. **La nota se usa una vez**: va al plan o al turno que sale de ella, y a ninguno más.
4. El vigilante nunca pone `slow` a quien espera a una persona: `setAgentState` lanza.

### Sin mirar

- **`pnpm dev` y el navegador.** Las rutas están probadas por HTTP, no desde la oficina. La visita del orquestador a la mesa está comprobada en los eventos, no con los ojos.
- **Un modelo de verdad.** Nunca se ha llamado a ninguno. En un turno de trabajo no se le obliga a usar una herramienta: si contesta con texto se le dice una vez, y a la segunda el paso falla.
- **Muchas tareas a la vez.** La prueba más grande tiene cinco agentes y cinco tareas.
- La limpieza lee primero los ficheros y después los documentos, y ese orden importa. No hay prueba de ello.
- Los avisos de la 201 (`docs/relevo/avisos-201.md`): no se ha arreglado ninguno.

### Sabotajes

Se han roto a propósito 40 cosas, una a una, y todas las nota ya alguna prueba. Ocho no las notaba nadie, y por eso hay pruebas nuevas: un agente parado que sigue (tres sitios distintos), el orquestador parado que reparte, que al reanudarlo no despierten sus tareas, una herramienta que falla a medias, mandar dos veces al modelo lo que ya consultó, y que conteste a un dato quien puede leer la tarea pero no la pidió.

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
