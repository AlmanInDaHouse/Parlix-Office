# 101 · Cuentas, empresas y permisos

Carril: nucleo · Cubre los roles de la sección 2 · ADR 006 · Migraciones 0002–0019

## Qué

Cuentas de verdad con Better Auth y su plugin `organization`, en el esquema `auth` y con el papel `parlix_auth`. Desaparece `http/dev-session.ts`.

## Quién puede qué

| Permiso                                                                                                                         | Propietario | Administrador | Responsable                            | Empleado        | Auditor |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------- | -------------------------------------- | --------------- | ------- |
| `office.edit`, `people.edit`, `agents.edit`, `agents.halt`, `knowledge.edit`, `budget.edit`, `devices.edit`, `approvals.decide` | todo        | todo          | sus departamentos                      | —               | —       |
| `departments.edit`                                                                                                              | todo        | todo          | los suyos: cambiar, no crear ni borrar | —               | —       |
| `agents.chat`                                                                                                                   | todo        | todo          | sus departamentos                      | su departamento | —       |
| `members.manage`, `realview.see`                                                                                                | todo        | todo          | —                                      | —               | —       |
| `audit.read`                                                                                                                    | todo        | todo          | sus departamentos                      | —               | todo    |
| `tasks.request`                                                                                                                 | todo        | todo          | todo                                   | —               | —       |
| `work.read`                                                                                                                     | todo        | todo          | sus departamentos                      | su departamento | todo    |

`tasks.request` es pedir algo al orquestador, que no es de ningún departamento. `work.read` es leer tareas, documentos y correos; ver moverse la oficina puede cualquiera.

Los permisos de `Session.grants` los calcula el servidor con esta tabla. Un propietario no puede quedarse sin sucesor: la última cuenta propietaria no se degrada ni se quita. Un administrador no puede nombrar propietarios.

## Criterios

En `main` desde el 27/12/2026, después de dos rondas de revisión. Una casilla marcada tiene una prueba que falla si se rompe; en las otras dos se dice qué falta y dónde llega.

- [x] **La contraseña la elige quien abre el correo.** Se pide solo la dirección y llega un enlace a `/cuenta#<token>`, de un solo uso y con una hora de vida. Con él se crea la cuenta, o se elige otra contraseña, y se entra. Usar uno invalida los demás de esa dirección y, si la cuenta existía, cierra sus otras sesiones. Mirar el enlace no lo gasta.
- [ ] Nada de lo que escribe quien pide el enlace llega a la cuenta ni al correo. La respuesta es la misma tenga o no cuenta esa dirección, también con dos peticiones a la vez. El token se guarda resumido, y el texto del correo se borra al enviarlo. **Falta solo esto último: todavía no se envía nada (102).**
- [x] Entrar y salir. Sin entrar, toda ruta responde 401 menos las que `access` abre a cualquiera.
- [x] **Cada petición dice para qué empresa es** (`ORGANIZATION_HEADER`, o `inOrganization` en lo que no responde en JSON). Si no lo dice, `invalid`; si quien pide no está en ella, `not_member`, exista o no. Perder una empresa nunca lleva a otra en silencio.
- [x] El permiso se mira con la petición ya leída, justo antes de ejecutarla.
- [x] `getSession`, `createOrganization`, `switchOrganization`, `listMembers`, `updateMember`, `removeMember`, y las seis rutas de invitaciones.
- [x] Crear una empresa crea su orquestador en la misma operación, y la cuenta queda como propietaria.
- [x] Aceptar una invitación exige haber entrado con ese mismo correo. Caduca, se puede anular y no se usa dos veces.
- [x] Un responsable guarda la planta solo si lo que cambia está en salas de sus departamentos.
- [x] Quitar a alguien de la empresa corta su canal en directo en segundos.
- [x] Cookies `HttpOnly` y `SameSite`, comprobación de origen en las rutas que escriben y límite de intentos al entrar.
- [ ] El correo de invitación y el del enlace se escriben en la bandeja de salida (102). Hasta que exista, quedan en la tabla y la pantalla lo dice. **Quedan en la tabla; la pantalla es de la 104.**
- [x] `demo:seed` crea cuentas para Marta (propietaria), Laura (empleada), Nuria (responsable) y una auditora, con contraseña de ejemplo documentada en `docs/ESTADO.md`.
- [x] **Dos empresas**: una prueba recorre todas las rutas de `endpoints` y de Better Auth con la sesión de una y los identificadores de la otra. Ninguna devuelve ni cambia nada. Falla si aparece una ruta que no se ha atacado.

## Fuera de alcance

Entrar con Google o Microsoft, segundo factor, y borrar una empresa.

## Riesgos

- Better Auth trae sus propias rutas de organización, que no pasan por nuestros permisos. Las que no usemos se cierran.
- Sus tablas no llevan `org_id` con RLS: quedan fuera del alcance de `parlix_app`, y hay una prueba de que no puede leerlas.
