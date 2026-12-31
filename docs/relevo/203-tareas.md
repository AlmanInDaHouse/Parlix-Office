# Encargo · 203, tareas y orquestador

Haces la spec 203, tareas y orquestador (`docs/specs/203-tareas-y-orquestador.md`). Es la pieza que manda en la fecha del caso guía: con ella, algo que pide una persona se reparte, se hace y se ve en la oficina. Este encargo sustituye a la parte de la 203 del anterior.

Lee antes `docs/ENCARGO.md` (secciones 2, 3, 8, 12 y 13), «Cómo trabaja un agente» en `docs/arquitectura.md` entero, las ADRs 003, 006 y 008, la cabecera de `apps/server/src/flows/index.ts` y los ficheros `api/work.ts`, `turns.ts`, `context.ts`, `tools.ts` y `live.ts` de `packages/contracts/src`. El diseño está cerrado: si al programarlo ves que algo no funciona, para y dímelo con la prueba delante.

## Por dónde va

Escrito al cerrar la sesión del 31 de diciembre de 2026. Todo está en la rama `spec/203-tareas`, subida. Tiene `main` juntado, con los contratos de la 103. Trabaja en tu propia copia: `git switch spec/203-tareas`, `pnpm install --prefer-offline`, `pnpm worktree:env` y `pnpm db:reset --si`.

**En una frase:** están los puntos 1 (la prueba, en rojo) y 2 (tablas y limpieza). No hay flujos, ni rutas, ni nada que se vea en la oficina.

### Hecho, y con qué prueba

| Qué                                                                                                                             | Dónde                                                 | Prueba                                                                |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------- |
| Tablas `task`, `task_department`, `task_step`, `task_round` y `question`. Claves de `document.task_id` y `step_context.step_id` | `migrations/0022_tasks.sql`, `modules/work/tables.ts` | `tasks-tables.test.ts`, y las de siempre de aislamiento y de columnas |
| Nadie revisa lo suyo: lo impide la base de datos, y no se puede mentir sobre quién lo hizo                                      | la misma migración                                    | `tasks-tables.test.ts`                                                |
| Limpieza de ficheros sin documento, cada hora, en el papel worker                                                               | `knowledge/sweep.ts`, `StoragePort.list`, `main.ts`   | `sweep-files.test.ts`, `storage.test.ts`                              |
| Quién tiene cada responsabilidad: `listDuties`                                                                                  | `people/duties.ts`                                    | `work-support.test.ts`                                                |
| Si un agente puede usar una herramienta ahora mismo: `mayUse`. Lo que sale de la empresa, nunca                                 | `agents/gate.ts`                                      | `work-support.test.ts`                                                |
| `lockAgents`, `beat`, `readHeartbeats`, `costOfSteps`, `costOfTask`, `hasContext`                                               | `modules/agents`                                      | `work-support.test.ts`                                                |

Las pruebas que hacían contextos u ofertas con identificadores al azar crean ahora su paso o su tarea con `addStep` y `addTask` (`test/db/work.ts`).

Pasadas al cerrar: 19 ficheros de pruebas de base de datos y `storage.test.ts`, en verde, además de los tipos y las fronteras. El resto de pruebas del servidor no se ha vuelto a pasar con la 0022. **No se ha pasado `pnpm verify`**, ni navegador, ni `pnpm dev`. De los criterios de la spec no hay ninguno marcado.

### A medias

- `test/db/tasks-crash.test.ts` está **en rojo a propósito**. Es la prueba del punto 1: mata el proceso con una tarea a mitad de un turno, otra en la cola de su agente, otra esperando a una persona y otra guardando su primer paso. `test/db/task-process.ts` es el worker que muere.
- `modules/work/index.ts` solo declara lo que esa prueba necesita (`openWorkFlows`, `createTask`, `readTask`, `answerQuestion`), y lanza «Pendiente de la spec 203». Nadie más lo llama. Es lo primero que hay que sustituir.
- De las funciones de la tabla de arriba, fuera de las pruebas no se usa ninguna todavía, salvo la limpieza.

### Lo que viene, y cómo lo he pensado

Esto es diseño, **sin programar ni probar**. Cámbialo si no aguanta.

1. **Flujo `work.task`**, sin fila. Un bucle con un solo paso de base de datos, `advance`, que lee la tarea y sus pasos, hace lo que toca y se duerme. Todo lo que sabe está en las tablas, así que uno roto se sustituye por otro con otro `task.run_id`. El primero lleva el identificador de la tarea.
2. **Flujo `work.turn`**, con `queue: agentId`. Su identificador es `task_step.turn_id`. Cada respuesta del modelo se guarda en `task_round` con lo que contestaron las herramientas. Si una tarea se aparca, el turno acaba, `turn_id` queda a null y la fila se libera; al seguir, otro turno lee esas rondas y no paga dos veces. Las rondas se borran al cerrar el paso.
3. **Los pasos se crean de uno en uno**, no todos al planificar: `plan`, `assign`, `work`, `review` y `close`. `plan_step_id` y `plan_position` dicen de qué parte del plan sale cada uno; la segunda vuelta es otro paso `work` con los mismos. La revisión va detrás de cada trabajo, no al final de todos.
4. **`assign` es la visita**: empieza cuando el orquestador va a la mesa y acaba cuando vuelve, unos segundos después. El turno del agente no espera a eso.
5. **El estado de un agente se calcula** de sus pasos en un solo sitio (`showAgents`), que llama a `setAgentState`. Si no, dos tareas a la vez se pisarían.
6. **Orden de bloqueos**, siempre el mismo: tareas (primero la madre), estado de los agentes con `lockAgents`, eventos, y al final `wakeFlow`. Un abrazo mortal dentro de un paso rompería el flujo para siempre.
7. **Lo que se contesta manda**: después de validar el plan, el código pone la responsabilidad elegida en `handoffTo`, también si el modelo cierra o pregunta lo mismo otra vez. Si pide un dato, se pregunta.
8. **Late** dentro de `flow.step`, nunca en el código suelto del flujo: ahí un temporizador seguiría latiendo después de perder el turno. Por lo mismo, la espera entre reintentos va dentro del paso. Y ahí se coge uno de los cuatro sitios del worker.
9. **`prepareOffer` y las búsquedas** van en su `flow.withOrg` con un punto de guardado, para que una herramienta que falla llegue al modelo como `refused` sin romper el paso. Lo que diga `isOutage` se relanza.
10. **El vigilante** mira también lo que nadie ha cogido en un minuto y los flujos rotos, no solo los latidos.
11. **Ganchos para `agents`**, que no puede importar `work`: igual que `leavePlan`, desde `http/server.ts`. Uno despierta los turnos al reanudar una parada (también en `updateAgent`, cuando cambia de departamento); otro dice qué tarea impide borrar un agente.
12. **Topes para que no dé vueltas**: ocho planes por tarea y cinco hijas por madre. Son números míos.

Después, los puntos 3 a 8 del encargo en su orden. En `two-companies.test.ts` siguen pendientes las siete rutas de la 203.

### Decidido por el camino

- `task_step.agent_id` no tiene clave foránea, como `step_context`: borrar un agente no cambia lo que hizo.
- `task_department` solo crece. Una fila se va únicamente si se borra el departamento entero.
- Lo pedido, quién lo pidió y el presupuesto de una tarea no se pueden cambiar: el servidor no tiene permiso en esas columnas. El dinero añadido va aparte, en `extra_usd`.
- La limpieza espera una hora antes de dar un fichero por perdido. Hoy solo los documentos guardan ficheros: **quien guarde otros tiene que añadirse en `sweep.ts`, o se le borrarían**.
- Que una tarea hija no tenga hijas lo mirará el código en `work.request`, no la base de datos.

### Lo que pido

- **Resuelto: el encargo del orquestador a un agente va con `trusted: true`**, como dice `docs/arquitectura.md`. Los datos que lleve de fuera siguen contando como de fuera, también para la regla de 2. `test/db/turns.test.ts` lo pasa con `false`: se corrige aquí.
- **Resuelto, en `main` y ya juntado aquí: el modelo simulado mira las piezas `previous`.** Si hay algo hecho y nadie tiene que recogerlo, contesta `close`, y dice qué falta si lo hay. Si lo recoge una persona, contesta `work` sin pasos y con `handoffTo`. Solo vuelve a repartir si trae una `note` que pide un cambio.
- **La nota se usa una vez**: va al plan o al turno que sale de ella, y a ninguno más (`docs/decisiones.md`). Si la dejas en los planes siguientes, el trabajo se repite. Las respuestas (`answer`) sí se quedan.
- **Contratos, cambiado en `main`**: `office-event/1` rechaza `slow: true` con `waiting_person`, así que `setAgentState` lanza. El vigilante nunca se lo pone a quien espera a una persona, y tampoco a quien espera una aprobación. `AgentLive.since` es `null` en `waiting_person`.
- **Las pruebas de base de datos van ahora hasta de cuatro en cuatro** (`apps/server/vitest.config.ts`).

### Sin mirar

- Los avisos de la 201 (`docs/relevo/avisos-201.md`): no se ha arreglado ninguno.
- La 103 no tenía nada en su rama cuando lo miré: ni la función que decide quién lee cada evento, ni los campos nuevos de `writeAudit`.
- La limpieza lee primero los ficheros y después los documentos, y ese orden importa. No hay prueba de ello.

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
