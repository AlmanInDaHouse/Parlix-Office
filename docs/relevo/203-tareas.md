# Encargo · 203, tareas y orquestador

Haces la spec 203, tareas y orquestador (`docs/specs/203-tareas-y-orquestador.md`). Es la pieza que manda en la fecha del caso guía: con ella, algo que pide una persona se reparte, se hace y se ve en la oficina. Este encargo sustituye a la parte de la 203 del anterior.

Lee antes `docs/ENCARGO.md` (secciones 2, 3, 8, 12 y 13), «Cómo trabaja un agente» en `docs/arquitectura.md` entero, las ADRs 003, 006 y 008, la cabecera de `apps/server/src/flows/index.ts` y los ficheros `api/work.ts`, `turns.ts`, `context.ts`, `tools.ts` y `live.ts` de `packages/contracts/src`. El diseño está cerrado: si al programarlo ves que algo no funciona, para y dímelo con la prueba delante.

## Dónde

Sal de `base/203`: es la 201 con la segunda parte de la 102, y los choques resueltos. `git switch -c spec/203-tareas base/203`, `pnpm install`, `pnpm worktree:env` y `pnpm db:reset --si`. Lo que se arregle después en la 102 se junta encima.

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
- Lo pesado, con `pnpm exec node scripts/turn.ts --corta <orden>`. Nada fuera de ahí: el equipo tiene 8 GB para todos.
- Rompe a propósito lo que más importa (plan con un agente inventado, revisión hecha por quien lo hizo, dos turnos del mismo agente a la vez, respuesta de la persona que el modelo ignora, tarea madre que se cierra con una hija abierta, agente parado que sigue) y di qué no notó nadie.
- Al final, a mano y con `pnpm dev`: pide algo al orquestador por la ruta, y mira en la oficina cómo se reparte y termina. Dos capturas en `.capturas/`, y míralas.

## Qué no hacer

- Llamar a un modelo de verdad: no hay clave, y las pruebas no la usan nunca.
- Una regla de seguridad en las instrucciones del modelo. Va en código, o no cuenta.
- Bucles que piensan solos, sondeos cortos a la base de datos, y cualquier métrica por persona, aunque sea interna.
- Importar DBOS fuera de `src/worker`, o usar `@dbos-inc/vercel-ai`.

Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.
