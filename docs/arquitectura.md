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
