# Arquitectura

Monolito modular en un monorepo, más un servicio de Python para el vídeo. El porqué está en `docs/adrs`.

## El camino de un cambio

```
acción de una persona o de un agente
  → API o worker
  → withOrg: UPDATE + app.append_event(), en una sola transacción
  → COMMIT, que suelta NOTIFY office_event
  → el centro de eventos despierta a los canales SSE de esa empresa
  → cada canal lee de la tabla los eventos posteriores al último que envió
  → el navegador los aplica con applyOfficeEvent()
  → la escena y las listas se redibujan
```

- El aviso de Postgres solo dice «mira otra vez». Lo que se envía sale siempre de la tabla, por número, así que un aviso perdido o repetido no pierde ni repite eventos.
- El número de evento es por empresa y sin huecos. Se asigna bloqueando una fila contador: hasta que una transacción no termina, la siguiente no recibe número. Por eso el orden de los números es el orden de los commits.
- El navegador pide primero una foto (`/api/office/snapshot`) y luego el canal desde ese número exacto. Si le falta uno, pide otra foto.
- La repetición usa la misma función que el directo. Una prueba comprueba que aplicar todos los eventos da el mismo estado que la base de datos.

## Cómo trabaja un agente

El modelo propone y el código decide. Un modelo nunca envía, borra, gasta ni elige a una persona: devuelve datos o pide una herramienta, y lo que pase después está en código y se puede leer.

```
correo o petición
  → tarea en la base de datos + evento + NOTIFY
  → el worker arranca su flujo (el identificador del flujo es el de la tarea: arrancarlo dos veces da uno)
     1. lectura         solo si viene de fuera. Sin herramientas. Devuelve MailReading
     2. respuesta       solo si viene de un correo. Atención redacta; queda como acción aparte
     3. plan            el orquestador reparte: pasos, responsabilidad que lo recoge, o pregunta
     4. pasos           cada uno en la cola de su agente, de uno en uno
     5. revisión        otro agente, otro modelo
     6. traspaso        el código busca quién tiene declarada esa responsabilidad
     7. cierre
```

### Tres flujos, para que nadie espere de más

| Flujo     | Qué hace                                                   | Dónde espera                                                         |
| --------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| de tarea  | Los siete puntos de arriba                                 | A que terminen sus pasos o a que conteste una persona                |
| de turno  | Una intervención de un agente: contexto → modelo → guardar | En la cola de ese agente. Uno a la vez por agente, cuatro por worker |
| de acción | Puerta → aprobación → ejecutar lo aprobado                 | A la decisión. No ocupa la cola: el agente sigue con otra cosa       |

### Decisiones de personas

La API guarda la decisión y su evento en una transacción y avisa con `pg_notify`. El worker despierta al flujo que esperaba. El aviso solo significa «mira otra vez»: el flujo lee la decisión de la base de datos. Si el aviso se pierde, la relee al arrancar y cada pocos minutos. La API no necesita DBOS.

### Estado en la oficina

Sale siempre de la base de datos, por prioridad: trabajando › esperando aprobación › esperando a una persona › terminado › libre. «Atascado» y «parado por presupuesto» los pone el código cuando pasan y se van cuando alguien los resuelve.

Mientras dura un turno, el worker late cada diez segundos. Pasado el plazo y con latido, va lento. Sin latido, está atascado. El vigilante corre en los dos papeles, con un cerrojo de Postgres, para que también se note cuando lo que ha caído es el worker.

### Qué sale y qué no

- Quien lee el correo de un desconocido no tiene herramientas. Los demás reciben su lectura en datos, nunca sus palabras.
- Los datos usados en un turno los apuntan las herramientas al devolverlos, no el modelo. De ahí salen la tarjeta de aprobación y la regla de 2.
- El destinatario de una respuesta es siempre quien escribió: la herramienta no tiene ese argumento.
- El aviso de que es una IA y la firma los pone el código, y forman parte de lo que se aprueba.
- Cada precio de una oferta lleva el documento del que sale. El código comprueba que está ahí, y hace las sumas.

### Presupuesto

Antes de cada llamada se reserva lo máximo que puede costar, bloqueando la fila; al volver se ajusta a lo que costó. Si la reserva no cabe en la tarea, el agente, el departamento o el día, no se llama: la tarea se aparca y avisa. Una llamada que se quedó a medias cuenta entera, porque no se sabe si se cobró.

### Quién ve qué

Todo el mundo ve moverse la oficina. Los textos (títulos, clientes, notas) solo los ve quien tiene `work.read` en ese departamento; a los demás les llega el mismo evento con `withoutDetails`. Una conversación con un agente es de quien la tiene: ni su responsable la lee.

## Quién entra a la base de datos

| Papel          | Para qué                       | Qué puede                                                          |
| -------------- | ------------------------------ | ------------------------------------------------------------------ |
| `parlix_owner` | Migraciones                    | Dueño de las tablas. También sometido a RLS                        |
| `parlix_app`   | El servidor y el worker        | Solo filas de la empresa fijada con `withOrg`. No es dueño de nada |
| `parlix_auth`  | Cuentas (Better Auth)          | Solo el esquema `auth`                                             |
| `postgres`     | Crear papeles y bases en local | Solo lo usa `ensureDatabase`                                       |

Las claves foráneas entre tablas de negocio incluyen `org_id`. Es necesario: Postgres comprueba las claves foráneas saltándose RLS, y sin eso una empresa podría apuntar a filas de otra con solo saber su identificador.

## Dependencias permitidas

```
contracts ← scene ← web
contracts ← testkit
contracts ← server (db, events, http ← modules)
contracts (JSON Schema) ← scan
```

Las vigila `pnpm boundaries` (`.dependency-cruiser.mjs`). Web y servidor no se importan: hablan por HTTP con los formatos de `contracts`.

## La API

Cada ruta está descrita una vez en `packages/contracts/src/api`: método, dirección, entrada y salida. El servidor construye la ruta a partir de ahí y valida también lo que responde; la web llama por nombre con `call('savePlan', …)`. La documentación OpenAPI sale sola en `/api/openapi.json`.

## Infraestructura local

`pnpm infra:up` usa `infra/compose.yaml` si Docker está en marcha. Si no, arranca Postgres 17 y Mailpit nativos sin permisos de administrador. Los binarios nativos no traen pgvector; mientras la búsqueda sea la de texto de Postgres, no hace falta.
