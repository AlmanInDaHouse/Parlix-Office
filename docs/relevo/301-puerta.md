# Encargo · 301, puerta y aprobaciones

Haces la spec 301 (`docs/specs/301-puerta-y-aprobaciones.md`). Lee antes `docs/ENCARGO.md` (secciones 8 y 12), `docs/carriles.md`, «Tres flujos», «Decisiones de personas» y «Qué sale y qué no» en `docs/arquitectura.md`, y las ADRs 003 y 008, y «Cómo está montado» en `docs/relevo/avisos-203.md`. La 103 y la 203 ya están en `main`.

Colócate: `git switch -c spec/301-puerta main`, `pnpm install --prefer-offline`, `pnpm worktree:env`, `pnpm db:reset --si`. En Git Bash, `export PATH="$HOME/.local/bin:$PATH"` y `pnpm exec`, no `npx`.

## Contratos

Bastan los que hay: `action.ts` (`canonicalActionContent`, `breaksRuleOfTwo`), `autonomy.ts`, `preview.ts`, `api/decisions.ts` y los eventos `approval.requested` y `approval.resolved`. Si te falta algo, pídelo en el informe y sigue con otra cosa.

## Cómo encaja

- **La puerta es una, y está donde se usan las herramientas**: `useTool`, en `modules/work/tools.ts`, que hoy pregunta a `mayUse` (`modules/agents/gate.ts`) y la llama `turn-use.ts`. El AI SDK no ejecuta ninguna: cada respuesta del modelo se guarda antes de hacer nada con ella, y por eso sobrevive a que maten el proceso. Que siga así. La prueba que busca otro camino mira que ninguna herramienta se le dé al SDK con `execute`, y que nadie más que `useTool` y el flujo de acción ejecute una.
- **`approvals` no conoce `work`.** `work` usa `approvals`: propone, espera y retira. Lo que `approvals` necesita de una tarea (título, quién puede leerla, sus departamentos, despertarla) le llega desde fuera, como hace `http/server.ts` con los demás. Sin ciclos: `pnpm verify` los rechaza.
- **Qué añade el código y cómo se ejecuta cada herramienta** también le llega: por cada una con efecto fuera, una función que da `resolved`, a quién va y si es la primera vez, y otra que la ejecuta dentro de la transacción del flujo. `mail.reply` la trae la 302. Tú pruebas con una de mentira, solo en las pruebas; hasta la 302, `mail.reply` dice que todavía no está hecho.
- **Proponer no espera.** La acción se guarda en la transacción que usa la herramienta, y el agente recibe `queued` o `waiting_approval` y termina su parte. Quien espera es la tarea: `nextMove`, en `modules/work/next.ts`, no la cierra con una acción abierta.
- La ejecución deja el correo en la bandeja con `enqueueOutgoing(tx, clave, mensaje, { actionId })`, en la misma transacción que marca la acción como ejecutada. De ahí salen «una vez» y «aprobar dos veces».

## Ya decidido

- **Un «no» gana siempre a un «pregunta».** Se miran las reglas en su orden y, si alguna prohíbe, contesta la primera que prohíbe. Si ninguna, la primera que pide permiso. Si no, un agente bloqueado que rompe la regla de 2 acabaría pidiendo permiso en vez de quedarse quieto.
- **Presupuesto**, en la puerta: una acción que gasta y no dice cuánto se rechaza. Las demás no cuestan nada por sí mismas; lo que cuesta pensar ya lo cobra cada llamada al modelo.
- **Rechazar**: el motivo vuelve al agente en un turno nuevo de esa misma parte, y a ninguno más. Si se le rechaza también la segunda, no propone otra vez: la parte se cierra como no hecha, el resultado lo dice y la tarea sigue.
- **Caducar** es lo mismo que un segundo rechazo, sin motivo: no se vuelve a pedir solo.
- **Cambiar el contenido** (`reviseApproval`) solo toca los argumentos que escribe el agente y lee el cliente; en `mail.reply`, el texto. El código recalcula `resolved`, abre otra aprobación con la misma regla y los mismos datos usados, y la anterior queda `superseded`. Quien la cambia puede aprobar la nueva.
- **La parada se mira dos veces**: al empezar el intento y en `confirm`, justo antes de la última palabra, junto a `isUnwanted` (`outbox/attempt.ts`). Lo que se retiene ahí vuelve a `pending` con su motivo, sin gastar intento. Lo mismo vale si el agente ya no existe: no sale, y lo decide una persona.
- **`listWaiting`** junta lo que da cada módulo: tú, las aprobaciones; de `work`, las preguntas, las tareas atascadas y las paradas por dinero (los pasos con `stopped`). También si es una tarea hija: la madre sigue saliendo como «trabajando», y quien puede resolverlo tiene que enterarse. Con esto se cierra el criterio que le falta a la 203, «Lento no es atascado». Los traspasos (303) y el correo dudoso (302) se suman luego sin tocar lo tuyo. Primero lo que tiene plazo, por plazo; después lo demás, por antigüedad. Cada uno ve solo lo que puede resolver.
- **Las horas se guardan y no se restan.** Una aprobación dice cuándo se pidió hasta que se decide, y desde entonces solo cuándo se decidió: lo exige el contrato. Ninguna ruta, texto ni auditoría dice cuánto se tardó, ni cuenta por persona, ni filtra por quién decidió.
- Una aprobación la ve quien puede decidirla o puede leer la tarea. Un documento usado que quien mira no podría abrir va sin nombre, como en `getStepContext`.

## Orden

1. La puerta sola, con la tabla de casos entera y qué regla contesta. Sin base de datos.
2. Tablas y proponer. Migración desde la 0025; las que ya están en `main` no se cambian.
3. El flujo de acción: esperar, decidir, caducar, ejecutar una vez. Matar el proceso en los tres sitios.
4. Rechazar, cambiar, retirar y parar, con sus carreras: aprobar y retirar a la vez, dos personas a la vez, parar mientras sale.
5. Las rutas de `decisionEndpoints` que son tuyas, y sus ataques en `two-companies.test.ts`.

Párate e infórmame al acabar el 3.

## Ficheros

Tuyos: `modules/approvals` y lo que haga falta en `modules/{agents,work}` para conectarla. En `outbox` y `worker`, solo lo de la parada, y sus pruebas siguen en verde. `http/server.ts` y `main.ts`, solo las líneas que la montan.

## Cómo se comprueba

- Pruebas en rojo primero, y vistas en rojo. `pnpm verify` en verde al final. Lo que pase de un minuto, en segundo plano.
- Ponte en el lugar de quien quiere que salga algo que nadie ha aprobado: otra huella, una coma cambiada, una aprobación caducada, retirada o de otra empresa, un agente parado, dos clics a la vez. Inténtalo en pruebas.
- Sabotea cada regla de la puerta, el bloqueo al decidir y la huella que se recalcula al ejecutar. Di qué no se detectó.

## Qué no hacer

- Herramientas de borrar o de gastar. La puerta ya sabe qué contestar; no hay ninguna.
- Un «aprobar todo», ni aprobar por adelantado.
- Que un agente decida, ni siquiera el orquestador: lo impide la base de datos.

Commit cada media hora, ni push ni merge. Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.
