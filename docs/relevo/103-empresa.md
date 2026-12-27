# Encargo · 103, departamentos y fichas

Haces la spec 103, departamentos, fichas y «mi ficha» (`docs/specs/103-empresa.md`). Lee antes `docs/ENCARGO.md` (secciones 3, 6 y 12), `docs/carriles.md`, «Quién ve qué» en `docs/arquitectura.md` y las ADRs 006 y 014.

Colócate: `git switch -c spec/103-empresa main`, `pnpm install --prefer-offline`, `pnpm worktree:env`. En Git Bash, `export PATH="$HOME/.local/bin:$PATH"` y `pnpm exec`, no `npx`. Las specs 101 y 102 ya están en `main`.

## Contratos

- Rutas: las dieciséis de `peopleEndpoints` que faltan y `listAudit` (`packages/contracts/src/api/{people,audit}.ts`).
- Texto delicado: `checkProfileText`. Eventos recortados: `withoutDetails` y `agentWithoutDetails`. Lo que recibe un agente de una persona: la salida de `directory.find`, en `packages/contracts/src/tools.ts`.

## Cómo encaja

- `test/db/two-companies.test.ts` ya tiene escritos los ataques a estas rutas. Quítalas de la lista de pendientes.
- «Mi ficha» y la herramienta `directory.find` salen de **una** función, exportada por `modules/people`. La usará el carril de agentes en la 203.
- Quién puede leer cada evento se decide al leer, con una función que `events` recibe desde `http/server.ts`. Aquí mira el departamento del agente; la 203 le añadirá los de la tarea. Déjalo preparado para eso y no más.
- Un departamento con documentos tampoco se borra: responde `conflict` y dice por qué, como con gente o agentes. La clave foránea ya lo impide; falta el mensaje.
- `basedOn` es la `updatedAt` que tenía delante quien cambia la ficha. Si ya no es esa, `conflict`, y se mira con la fila bloqueada. Postgres guarda microsegundos y el contrato lleva milisegundos: que nadie se quede sin poder guardar por eso.
- **La auditoría en palabras.** El contrato ya no devuelve `data`: devuelve `text` y `details`, que escribe cada módulo cuando pasa la cosa, y `topic`. Haz que `writeAudit` los exija, para que olvidarlos no compile, y escríbelos en todas las llamadas que ya hay. En `agents` y `knowledge` puedes tocar esas líneas y ninguna más. `data` se queda en la tabla, para las pruebas. Un papel, un nivel de autonomía o un importe se escriben como los diría una persona.
- Las listas van en orden alfabético español (`COLLATE "es-x-icu"`), también las que ya había en `org`, `people` y `agents`: hoy «Ángel» sale detrás de «Zoe».
- Un responsable solo toca fichas de sus departamentos, y no puede llevarse una a otro ni traerse una de otro.

## Ficheros

Tuyos: `apps/server`, salvo `modules/{agents,work,approvals,comms,knowledge}` y `ports/{model,storage}.ts`, que son del carril de agentes y trabaja a la vez que tú. Tus migraciones siguen la numeración hasta la 0019; las que ya están en `main` no se cambian. Pruebas de navegador, `tests/e2e/nucleo-*.spec.ts`.

## Cómo se comprueba

- Pruebas en rojo primero. `pnpm verify` y `pnpm e2e` en verde al final. Esperan turno solos.
- Ponte en el lugar de un responsable que quiere ver o tocar lo de otro departamento, y de un empleado curioso con el canal en directo abierto. Inténtalo en pruebas.
- Sabotea lo que más importa y di qué no se detectó.

## Qué no hacer

- Nada que mida a una persona: ni contadores, ni «última conexión», ni orden por actividad. La auditoría no se filtra por persona.
- Copiar en la auditoría el texto delicado que alguien decidió dejar.

El equipo tiene 8 GB para todos y va muy justo: nada pesado fuera de `pnpm exec node scripts/turn.ts`. Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.
