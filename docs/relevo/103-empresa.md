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

Escrito el 31/12/2026 a las 04:40, al cerrar la sesión. Está hecha la auditoría. De departamentos, responsabilidades, fichas, «mi ficha» y el recorte de eventos no hay código: solo lo decidido, que está más abajo. Ningún criterio de la spec está marcado, porque ninguno está entero.

### Hecho, con su prueba

| Qué                                                                                                                                                            | Dónde                                                                                  | Prueba (`apps/server/test/db/`)                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit_log` guarda `topic`, `text`, `details` y `task_id`. Lo que ya había se queda con palabras                                                               | `migrations/0008_audit_in_words.sql`                                                   | `schema-drift`. El paso de las filas viejas solo se ha mirado a mano, en una base con una fila                                                                                                                                                              |
| `writeAudit` exige `topic`, `text` y `details`: sin ellos no compila. `taskId` es opcional                                                                     | `modules/audit/index.ts`, `words.ts`                                                   | `audit-words`: hace todo lo que hoy deja rastro en `agents`, `knowledge`, `office`, `org` y `people`, compara tema y frase uno por uno y busca identificadores y palabras de máquina. Falla si uno de esos módulos escribe una acción que la prueba no hace |
| Las palabras de cada módulo                                                                                                                                    | `agents/audit-words.ts`, `knowledge/audit-words.ts`, `org/words.ts` y `office/plan.ts` | `audit-words` y, para el nombre de una ficha, `test/unit/people-texts`                                                                                                                                                                                      |
| `listAudit`: cursor por microsegundos, filtros y permisos. Sin filtro por persona: `agentId` solo mira a agentes, y `subjectId` no encuentra fichas ni cuentas | `modules/audit/read.ts`, `routes.ts`                                                   | `audit`, y el ataque de `two-companies` (`listAudit` ya no está en `PENDING`)                                                                                                                                                                               |
| Orden alfabético español en departamentos, fichas, cuentas y el desempate de la búsqueda de documentos. Agentes y documentos ya lo tenían                      | `org/departments.ts`, `people/index.ts`, `org/members.ts`, `knowledge/search.ts`       | `alphabetical`                                                                                                                                                                                                                                              |

El commit `dccebe0` lleva solo lo de `agents` y `knowledge`, para que la 203 lo junte. El anterior, `d463f1c`, no compila sin él.

`people/texts.ts` tiene dos funciones con su prueba: `labelOf`, que ya se usa (el nombre de una ficha en la auditoría, cortado en la primera palabra que avisa `checkProfileText`), y `tidied`, que todavía no usa nadie y es para los textos de la ficha.

Comprobado al cerrar: tipos y límites entre módulos, 227 pruebas de base de datos en nueve ficheros (las de la auditoría, el orden, `two-companies`, `isolation`, `invitations`, `companies`, `flows` y `schema-drift`) y las 686 sin base de datos. Antes, también en verde, las demás de documentos, agentes, cuentas y planta. **Sin pasar**: `pnpm verify`, `pnpm e2e` y las pruebas de caídas de `flows-*` y `outgoing-*`, que usan `errand.ts`, donde solo han cambiado los campos nuevos de `writeAudit`.

Doce roturas a propósito, con una pasada sin romper nada para comparar. La primera vez no se notaron dos: la oferta sin su tarea y el nombre de una ficha sin cortar. Ya tienen prueba, y ahora se notan las doce. Sigue sin prueba lo que hace la 0008 con las filas que ya había.

### A medias

Nada en el código. En la spec, el criterio de la auditoría: falta que dejen su entrada los cambios de departamentos, responsabilidades y fichas.

### Qué viene después, en este orden

1. **Departamentos**, en `org/departments.ts` (hoy solo tiene `listDepartmentCards`), y **responsabilidades y fichas**, en `people`.
2. **`directory.find` y «mi ficha»**, en `people`, con la tabla de consultas de los agentes en la migración `0009`.
3. **Recorte de eventos** en `events/read.ts`, `http/event-stream.ts`, `office/routes.ts` y `office/snapshot.ts`.
4. La prueba de la lista cerrada de columnas de `person`.
5. Vaciar `PENDING['103']` en `two-companies.test.ts`. Esos ataques hay que arreglarlos antes de usarlos:
   - «granito nuevo» y «granito nueva» se crean o se ponen dos veces y chocan con los índices únicos `department_name` y `responsibility_name`.
   - `updateMyRecord` lee `person.updatedAt` aunque la respuesta sea un error: `person?.updatedAt`.
   - `mineForBoth.member` es la cuenta de las dos empresas, y no tiene ficha en la nuestra.
   - `deleteDepartment` con lo nuestro tiene que dar 200, y ese departamento tiene gente: hace falta uno vacío por empresa.
   - La tabla nueva necesita su fila en `fixtures.ts`.
6. Ampliar `audit-words.test.ts` con lo nuevo, `pnpm verify` y `pnpm e2e`, que no se han pasado.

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
- **Decidido por quien coordina, sin hacer**: quien no puede ver los detalles de un agente tampoco recibe `since` cuando el estado es `waiting_person`, porque con él se deduce cuánto tarda una persona en contestar. En los demás estados puede ir. Falta el cambio de contrato de abajo.

### Contratos: decidido, sin aplicar

Los cambia quien coordina, en `main`, **cuando la 004 haya entrado** (su inspector pinta `since`) y antes de seguir con esta spec. Los cinco cambian el código que los usa.

1. **`AgentLive.since` puede ser `null`**, y lo es para todo el mundo cuando el estado es `waiting_person`: en `listAgentsLive`, en `applyOfficeEvent` y en `agentWithoutDetails`. Así aplicar eventos recortados a la foto recortada sigue dando la foto recortada. El inspector, en ese estado, no dice desde cuándo.
2. **El `at` de los eventos se queda**, también en el historial: sin él no hay repetición (R8). El evento recortado no dice a qué persona se espera, y un agente nunca espera en su mesa (`waitsAtAPersonsDesk`). A cambio, ninguna pantalla, consulta ni herramienta calcula ni enseña cuánto tarda alguien en contestar. Va a «Quién ve qué», en `docs/arquitectura.md`.
3. **`ResponsibilityInput` lleva `acknowledgedFindings`**, la misma constante que `PersonInput`, y su tipo pasa a `z.input`.
4. **`Person.hasAccount: z.boolean()`**, lo ve todo el mundo. `account` es `null` si no la hay o si quien mira no puede verla.

5. **Un agente que espera a una persona no puede ir «lento».** `office-event/1` rechaza `slow: true` con `waiting_person`, igual que ya rechaza que espere en su mesa. Hoy la pantalla diría «Tarda más de lo normal», y eso mide a la persona. Lo encontró el revisor de la 004. Con su ejemplo inválido, y `packages/scene/src/status.ts` deja de tener ese texto.

De testkit, nada.

### Decidido sobre las responsabilidades

**En «mi ficha», cada persona puede quitarse una responsabilidad, pero no ponérsela.** Añadirla pide `people.edit`: por ella llegan los traspasos, con datos de clientes, y los permisos se recortan, no se amplían. Si alguien lo intenta, `forbidden`, y lo demás de la ficha no se guarda. No cambia el contrato. Hace falta su prueba, y añadirlo al criterio de la spec.

### Dudas

- Un agente que cambia de departamento se lleva la lectura de sus eventos antiguos, porque se decide al leer.
- `agents/limits.ts` tiene los mismos nombres de autonomía que `agents/audit-words.ts`. No se ha tocado `limits.ts` para no salir de las líneas acordadas.
