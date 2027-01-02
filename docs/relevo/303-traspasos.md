# Encargo · 303, traspasos a personas

Haces la spec 303 (`docs/specs/303-traspasos.md`): el trabajo de los agentes acaba donde empieza el de una persona, y esa persona recibe una tarjeta. Es el final del caso guía. Lee antes `docs/ENCARGO.md` (secciones 3 y 12), «Cómo trabaja un agente» en `docs/arquitectura.md` entero, las ADRs 008 y 014, y los avisos de la 103, la 203, la 301 y la 302 en `docs/relevo/`.

Sale de `main` cuando la 302 esté dentro. Colócate: `git switch -c spec/303-traspasos main`, `pnpm install --prefer-offline`, `pnpm worktree:env`, `pnpm db:reset --si`. En Git Bash, `export PATH="$HOME/.local/bin:$PATH"` y `pnpm exec`, no `npx`. Migraciones desde la 0035.

## Contratos

Bastan los que hay: `handoff/1`, `HandoffCard`, `HandoffAnswer` y `HandoffCorrection` (`api/decisions.ts`), `HandoffBrief` (`turns.ts`), la pregunta `about: 'person'` (`api/work.ts`) y los eventos `handoff.requested` y `handoff.resolved`. El modelo simulado ya contesta a `handoff_brief`. Si te falta algo, pídelo en el informe y sigue con otra cosa.

## Cómo encaja

- **Un traspaso es un paso** de la tarea, de tipo `handoff`, y lo decide `next.ts` cuando las partes del plan están hechas y revisadas y el plan trae `handoffTo`. Tiene dos tiempos: un turno del orquestador que devuelve `HandoffBrief`, y la tarjeta, que espera a una persona como espera una pregunta.
- **El modelo escribe dos cosas**: el resumen y qué falta. La persona, la responsabilidad, la explicación, el cliente, los adjuntos y el plazo los pone el código. El cliente sale del hilo del correo; los adjuntos, de los documentos de la tarea y de las que han salido de ella.
- **Módulo nuevo, `handoffs`**, que como `approvals` no conoce `work`: lo que necesita de una tarea le llega desde fuera. Quién tiene cada responsabilidad se le pregunta a `people`.
- **Lo que dice hoy `result.ts`** («Parlix todavía no sabe dejarle la tarjeta») desaparece con esta spec.

## Ya decidido

- **A quién**: quien la tenga declarada. Si son varias, las que según su horario declarado trabajan en ese momento; si queda una, esa. Si quedan varias o ninguna, se pregunta. Quien no tiene horario no cuenta como que trabaja ahora, salvo que nadie lo tenga.
- **La pregunta** la escribe el código y dice de qué responsabilidad se trata y por qué pregunta: nadie la tiene, la tienen varias o se acabó el plazo. Cada opción lleva en `detail` si esa persona ya la tiene declarada o si va a quedar apuntada en su ficha. Solo se ofrecen las personas a las que quien mira puede apuntársela.
- **Espera a las tareas hijas, y no a las aprobaciones.** Con un correo sin aprobar, la tarjeta sale igual. Al aceptarla o corregirla se retira ese correo con `withdrawActions`. El que ya esté saliendo no se puede retirar: la tarjeta lo dice.
- **Quién contesta**: la persona, si tiene cuenta; o quien tiene `approvals.decide` en su departamento, y consta quién fue. Nadie más, tampoco quien pidió la tarea.
- **Quién la ve**: quien puede contestarla y quien puede leer la tarea. Los demás ven en la oficina que hubo un traspaso, y nada de qué pasó con él.
- **Al aceptar o corregir, la tarea queda en `done`** y `assignee` sigue siendo esa persona. Ahora se vacía al cerrar: cámbialo, o dejaría de poder leerla.
- **El adjunto que la persona no puede abrir** por su departamento se abre por la tarjeta, salvo los documentos `sensitive`. Es la misma regla que ya tiene quien pide la tarea (`AskedFor`, en `knowledge`): amplíala desde fuera, no hagas otra.
- **Quien recibe la tarjeta lee el hilo del cliente** aunque no tenga `work.read` en ese departamento: sin él no puede seguir. Solo ese hilo, y solo mientras la tarjeta o la tarea sean suyas. El evento `mail.received` lleva el asunto al pie de la letra: mira que quien no puede leer el hilo no lo reciba.
- **Devolver** lleva el motivo al plan siguiente, y solo a ese. A la tercera vez, pregunta.
- **Caducar** lo hace el vigilante, con la tarea en la mano y mirando otra vez antes de hacerlo.
- **Borrar una ficha** con una tarjeta sin contestar retira la tarjeta y pregunta quién sigue. En las contestadas pierde el nombre, como el resto (`0024_forget_person.sql`).

## Orden

1. **Quién, en rojo**: una prueba por cada caso de la lista de arriba, y una que cambia carga, rapidez y traspasos anteriores y comprueba que el resultado es el mismo. Una función que no reciba nada de eso es la mejor prueba.
2. Tabla, paso, turno y tarjeta. Matar el proceso al escribir el resumen y al entregar: una tarjeta, ni dos ni ninguna.
3. Aceptar, corregir y devolver, con sus carreras: dos a la vez, alguien aprueba el correo mientras otro acepta, se cancela la tarea.
4. El cliente escribe antes de que se conteste, y el plazo.
5. Las rutas, `listWaiting`, mi ficha, y sus ataques en `two-companies.test.ts`.

Párate e infórmame al acabar el 2.

## Lo que es fácil hacer mal

- **Que se sepa cuánto tardó.** La hora de entrega no sale en la tarjeta contestada, ni en el paso, ni en un evento, ni en la auditoría, ni en el texto. El plazo tampoco puede decirla: acaba un día, no a las 24 horas.
- **El plazo**: cambio de hora, fin de semana, quien trabaja de noche y quien solo trabaja los martes.
- **Lo que dice el cliente** viaja en el resumen y es de fuera: no puede dar órdenes al turno siguiente, y la pantalla tiene que poder saberlo.
- **Dos personas con el mismo nombre.**
- **Después de aceptar, nada**: ni un paso nuevo, ni un correo, ni una propuesta. Inténtalo con un turno a medias.

## Ficheros

Tuyos: `modules/handoffs` y lo que haga falta en `modules/{work,approvals,people,knowledge}`. En `http/server.ts`, `worker` y `seed/demo.ts`, solo las líneas que lo montan. Contratos y `testkit` son míos.

## Cómo se comprueba

- Pruebas en rojo primero, y vistas en rojo. `pnpm verify` antes de cada informe. Lo que pase de un minuto, en segundo plano.
- Al final, a mano: `pnpm dev` y `pnpm demo:mail` con el correo del caso guía, hasta que alguien acepta la tarjeta. Di cuánto tarda en llegar. Dos capturas de la oficina en `.capturas/`, y míralas.
- Sabotea lo que más importa y di qué no se detectó.

Commit cada media hora, ni push ni merge. Temporales, en una subcarpeta tuya. Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.
