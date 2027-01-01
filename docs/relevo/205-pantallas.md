# Encargo · 205, pantallas de trabajo

Haces la spec 205 (`docs/specs/205-pantallas-de-trabajo.md`): pedir algo al orquestador, seguirlo y llevar a los agentes. Las tareas ya funcionan (203) y no se ven en ninguna pantalla: hoy se piden con `pnpm demo:task`. Lee antes `docs/ENCARGO.md` (secciones 2, 3, 9 y 12), `docs/direccion-visual.md`, «Cómo trabaja un agente» en `docs/arquitectura.md` y `docs/relevo/avisos-004.md`.

Colócate: `git switch -c spec/205-trabajo main`, `pnpm install --prefer-offline`, `pnpm worktree:env`, `pnpm db:reset --si`. En Git Bash, `export PATH="$HOME/.local/bin:$PATH"` y `pnpm exec`, no `npx`.

## Contratos

`workEndpoints`, `agentEndpoints` y `knowledgeEndpoints` (`packages/contracts/src/api`), con `read` y `write` de `apps/web/src/api`. Cada pantalla se entera sola de lo que ha cambiado (`api/topics.ts`). Lo que se enseña u oculta sale de `can(session, permiso, departamento)`; el servidor lo vuelve a mirar. Si te falta algo, pídelo en el informe y sigue con otra cosa.

## Direcciones

| Dirección           | Qué                                                                     |
| ------------------- | ----------------------------------------------------------------------- |
| `/tareas`           | La lista, con los filtros del contrato en la dirección                  |
| `/tareas/<id>`      | Una tarea. Con `?paso=<id>`, qué sabía el agente cuando hizo ese paso   |
| `/documentos`       | Los documentos, y probar qué encontraría un agente                      |
| `/documentos/<id>`  | Uno, para leerlo                                                        |
| `/agentes`, `/<id>` | Los agentes y cómo está configurado cada uno; `/agentes/nuevo`, crearlo |
| `/limites`          | Topes y gasto de hoy, de la empresa y de cada departamento              |

## Por este orden

**La primera entrega está en `main`** desde el 1/1/2027, con sus avisos en `relevo/avisos-205.md`. Era lo que hace falta para el caso guía:

1. **Pedir**, desde la oficina y desde `/tareas`, para quien tiene `tasks.request`. Al enviarlo se ve la tarea, y la oficina se mueve detrás.
2. **La lista y la tarea**: lo que se pidió, los pasos según pasan, quién hizo cada uno, qué costó, el resultado, los documentos que salieron y las tareas hijas. Cancelar y seguir, con más dinero si se paró por eso y se tiene `budget.edit`.
3. **Preguntas** del orquestador, en la tarea. En su ficha de la oficina, las tareas que esperan a una persona, con su enlace.
4. **Qué sabía cuando lo hizo.**
5. **Leer un documento**: la oferta que sale de una tarea se abre y se lee, con de dónde sale cada precio.
6. Desde la ficha de un agente, en la oficina y en la lista, lo que está haciendo lleva a su tarea, si quien mira puede leerla.

**Queda la segunda**: agentes, límites y documentos (subir, clasificar, probar). Va detrás de la primera mitad de la 305.

El chat no: es la 204. Donde iría, se dice que está pendiente, como ahora.

## Lo que es fácil hacer mal

- **Quien no puede leer una tarea** sabe que no puede, no que no existe. Y no se entera de cómo se llama.
- **Nada por persona**: ni cuántas pidió cada una, ni filtrar por quién pidió, ni cuánto tardó en contestar. Una pregunta contestada no dice desde cuándo esperaba, y la pantalla no lo calcula por otro lado. El coste va en la tarea, nunca en la lista.
- **Los estados** de una tarea se entienden sin el color y sin saber de IA. «Atascada» y «parada por dinero» dicen qué ha pasado y qué puede hacer quien mira. En lápiz rojo, solo lo que le espera a quien mira.
- **Un texto de fuera** (`trusted: false`) se distingue, y nunca se pinta como HTML.
- **Una pieza que no se puede abrir** se ve como tal. Lo que se borró con la ficha de una persona, también.
- **Al elegir a una persona** que no tenía la responsabilidad se dice, antes de confirmar, que va a quedar en su ficha.
- **Mientras se hace una tarea** llegan muchos cambios. Ni saltos, ni perder el foco ni lo que se estaba escribiendo. Un lector de pantalla oye lo importante, no cada paso.
- **Mientras conteste el modelo simulado** (`session.models`), se dice en estas pantallas.
- Al pasar por esos ficheros, arregla los avisos 2, 3, 5 y 6 de la 004.

## Cómo se comprueba

- **La prueba de punta a punta**, contra el servidor de verdad y sin esperas a ojo: pido una oferta, la veo repartirse, abro el resultado y miro qué sabía el agente. Otra: pido algo que no es de nadie, el orquestador pregunta, contesto y termina. Van en `tests/e2e/interfaz-tareas.spec.ts`. La base de datos es la misma para todas las pruebas de navegador: no dejes ninguna tarea abierta.
- Entra con las cuatro cuentas de ejemplo en cada dirección: lo que no pueden ver lo explica.
- Teclado, axe sin errores y capturas en 390 × 844 y 1440 × 900, claro y oscuro, abiertas y corregidas por ti.
- Mientras trabajas, solo tus pruebas de navegador. Las enteras las paso yo antes de juntar. `pnpm verify` antes de cada informe. Lo que pase de un minuto, en segundo plano.
- Sabotea lo que más importa y di qué no se detectó.

## Ficheros

Tuyos: `apps/web`, salvo `office3d`, `api` y `live`, y tus pruebas. El carril agentes hace la 301 a la vez en `apps/server`: no lo toques.

Commit cada media hora, ni push ni merge. Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.

## Contratos para la segunda entrega

Los pone el orquestador, con su parte del servidor, cuando la 301 y la primera entrega estén en `main`:

1. **Por qué se paró por dinero**: de quién era el tope (la tarea, el agente, el departamento o el día), cuánto era y cuánto se llevaba. Sin eso, la pantalla dice «ha llegado a su tope» junto a «gastado 0,00 $», y no sabe si basta con añadir dinero.
2. **Abrir lo que sale de lo que uno pide** (`docs/decisiones.md`), y los títulos de documentos y tareas hijas en `TaskDetail`, para no pedirlos uno a uno.
3. **El documento de cada precio** de una oferta, con su nombre.

Con la 303: en la pregunta sobre una persona, de qué responsabilidad se trata y quién la tiene ya declarada.
