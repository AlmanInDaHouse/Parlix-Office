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

El equipo tiene 16 GB para todos los carriles: nada pesado fuera de `pnpm exec node scripts/turn.ts`. Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.

## Por dónde va

Escrito el 31/12/2026, al cerrar la spec. Los doce criterios tienen su prueba y están marcados. `PENDING['103']` ya no existe en `two-companies.test.ts`. Falta que el orquestador pase las pruebas de navegador enteras y la junte.

### Hecho, con su prueba

| Qué                                                                                                 | Dónde (`apps/server/src/`)                                                              | Prueba (`apps/server/test/db/`) |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------- |
| La auditoría en palabras y `listAudit`                                                              | `modules/audit`, migración 0008                                                         | `audit-words`, `audit`          |
| Departamentos. Uno con gente, agentes, responsabilidades o documentos no se borra, y dice qué queda | `modules/org/departments.ts`, `cards.ts`                                                | `departments`                   |
| Responsabilidades                                                                                   | `modules/people/responsibilities.ts`                                                    | `responsibilities`              |
| Fichas: permisos, `basedOn`, texto delicado, y salir de la planta al borrarla                       | `modules/people/{records,fields,manage,sensitive}.ts`                                   | `records`                       |
| `directory.find` y las consultas de los agentes                                                     | `modules/people/directory.ts`, migración 0009 (`person_lookup`)                         | `directory`                     |
| «Mi ficha»                                                                                          | `modules/people/my-record.ts`                                                           | `my-record`                     |
| La lista cerrada de columnas de lo que se guarda de una persona                                     | —                                                                                       | `person-columns`                |
| El recorte de eventos, en directo, en el historial y en la foto                                     | `events/read.ts`, `http/event-stream.ts`, `modules/office/{departments-of,snapshot}.ts` | `event-cut`                     |

### Para quien siga

- **203, la herramienta.** `findInDirectory(tx, { agent, taskId, departments }, { query })`, de `people/index.ts`, devuelve `{ output, dataUsed }`. Escribe la consulta en esa transacción, así que no vale una de solo lectura. `departments` es `listDepartmentCards(tx)`.
- **203, dos huecos en `http/server.ts`.** `departmentsOfEvents(ofTasks)` espera los departamentos por los que ha pasado cada tarea, y `taskTitles(tx, session, ids)`, los títulos de las tareas que esa persona puede leer. Hoy los dos devuelven un mapa vacío.
- **203, las pruebas.** `readEvents` ya no da eventos sin decir para quién. En las pruebas, `readUncut(tx, filtro)`, de `test/db/events.ts`. Lo necesita `test/db/work.ts`.
- **La repetición (`getReplayStart`)** devuelve `AgentLive`, como la foto. Quien la haga tiene que recortarla con `agentWithoutDetails`.
- **Una tabla nueva que apunte a `person` o a `responsibility`** tiene que decir qué pasa al borrar la ficha. Si no, el borrado falla sin un mensaje para la persona.

### Decidido por el camino

Generales:

- `people` no puede importar `org` ni `knowledge` (habría un ciclo): los nombres de los departamentos, las cuentas y los sitios de la planta le llegan desde `http/server.ts`. A `org` le llegan igual los agentes y la función que libera las salas.
- Un cerrojo por empresa (`pg_advisory_xact_lock`, como `lockHalts`) para los cambios de fichas, responsabilidades y departamentos. Sin él, borrar una responsabilidad y guardar una ficha que la tiene se bloquean la una a la otra. Va antes que el de la planta, nunca después.

Departamentos:

- Crear y borrar pide `departments.edit` en toda la empresa; cambiar, en ese departamento.
- Al borrar, `conflict` dice qué personas, agentes y responsabilidades quedan. Lo de los documentos sale de la clave foránea (error 23503, tabla `document`).
- Al borrar hay que dejar sin dueño sus salas de la planta actual en la misma transacción. Si no, `refuseStrangers` impediría guardar la planta desde entonces. `withoutDepartments`, en `office/plan.ts`, ya lo hace al recuperar una versión.

Responsabilidades y fichas:

- Permiso `people.edit` sobre el departamento que tiene y sobre el que va a tener. Sin departamento, solo quien lo tiene en toda la empresa.
- `basedOn` se compara en milisegundos con la fila bloqueada. Guardar lo mismo no es un cambio. Borrar una responsabilidad mueve la `updated_at` de quienes la tenían.
- El texto delicado se mira solo en los campos que cambian: quien se apellida Casado no tiene que confirmarlo cada vez que cambia su horario.
- En la auditoría va qué campos han cambiado, nunca lo que ponía ni lo que pone, tampoco en `data`. Si se aceptó un aviso, dice en qué campo. El nombre va con `labelOf`, también en la nota de la planta.
- La zona horaria se comprueba con `Intl`: es el único texto libre que `checkProfileText` no mira.
- Las fichas las ve toda la empresa, pero `account` (correo y tipo de cuenta) solo quien tiene `members.manage`, quien puede cambiar esa ficha y su dueño. A los demás les llega `null`.

«Mi ficha»:

- Una función compone lo que recibe un agente de una persona, y de ella salen la herramienta y `seenByAgents`, con todos los valores, también el identificador. Lo que el agente recibe como `null` va como texto vacío.
- Las consultas las guarda la propia búsqueda, en la misma transacción: agente, tarea, cuándo y por qué la encontró (su puesto, una responsabilidad…). Nunca lo que se buscaba ni quién preguntó: una conversación con un agente es de quien la tiene. Solo las ve su dueño, sin contarlas.
- `taskTitle` solo cuando quien mira puede leer esa tarea. Lo dirá una función que pone la 203.

Eventos:

- La lectura de `events` no da eventos sin decir para quién. En el canal en directo se recorta con la sesión que devuelve `api.enter` justo antes de enviar, no con la del principio: un cambio de papel vale al momento.
- `agent.state` se decide solo por el agente del evento, para que el recorte de la foto y el de los eventos coincidan. Los demás, por los departamentos de los agentes que salen en él. El orquestador y los agentes borrados, solo quien lee toda la empresa.
- `since` ya no va en `waiting_person`, para nadie: lo hace el contrato. No hay que recortarlo aquí.

### Contratos: hecho, en `main` y ya juntado aquí

1. **`AgentLive.since` es `null` cuando el estado es `waiting_person`, y solo entonces**, para todo el mundo. Sale de `sinceOf`, en `contracts/src/live.ts`; `listAgentsLive` ya lo usa, y el contrato rechaza lo contrario.
2. **El `at` de los eventos se queda.** Está escrito en «Quién ve qué», en `docs/arquitectura.md`: ninguna pantalla, consulta ni herramienta calcula cuánto tarda alguien en contestar.
3. **`ResponsibilityInput` lleva `acknowledgedFindings`**, la misma constante que `PersonInput`.
4. **`Person.hasAccount`** lo ve todo el mundo. `account` es `null` si no la hay o si quien mira no puede verla. El contrato rechaza una `account` con `hasAccount: false`.
5. **`office-event/1` rechaza `slow: true` con `waiting_person`.**

De testkit, nada.

### Decidido sobre las responsabilidades

**En «mi ficha», cada persona puede quitarse una responsabilidad, pero no ponérsela.** Añadirla pide `people.edit`: por ella llegan los traspasos, con datos de clientes, y los permisos se recortan, no se amplían. Si alguien lo intenta, `forbidden`, y lo demás de la ficha no se guarda. No cambia el contrato.

Lo mismo vale para la ficha de otra persona: **añadirle una responsabilidad pide `people.edit` también en el departamento de esa responsabilidad**, y si no es de ninguno, en toda la empresa. Conservarla o quitarla, no. Sin esto, un responsable le daría a alguien de los suyos los trabajos de otro departamento.

### Dudas

- Un agente que cambia de departamento se lleva la lectura de sus eventos antiguos, porque se decide al leer.
- `docs/arquitectura.md` dice que una tarea la leen también quien la pidió y quien la recibe. La función que decide cada evento solo sabe de departamentos, como pedía el encargo: a esas dos personas, si son de otro departamento, los eventos les llegan sin detalles.
- «Mi ficha» enseña las 200 consultas más recientes. Se guardan todas mientras exista la ficha: falta decidir cuánto tiempo.
- `listDuties`, compartida con la 203, ordena por bytes y no en español. `listResponsibilities` las ordena después.
- `agents/limits.ts` tiene los mismos nombres de autonomía que `agents/audit-words.ts`. No se ha tocado `limits.ts` para no salir de las líneas acordadas.
