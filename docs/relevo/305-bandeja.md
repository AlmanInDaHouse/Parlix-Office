# Encargo · 305, bandeja y control

Haces la spec 305 (`docs/specs/305-bandeja-y-control.md`): lo que una persona necesita para mandar sobre los agentes. Lee antes `docs/ENCARGO.md` (secciones 3, 8, 9 y 12), `docs/direccion-visual.md`, «Cómo trabaja un agente» en `docs/arquitectura.md` y los avisos de la 205, la 301 y la 302 en `docs/relevo/`.

Sale de `spec/205-contratos`, que lleva dentro la 301 y la 205 mientras acaban de entrar; te aviso para juntar `main`. Colócate: `git switch -c spec/305-bandeja spec/205-contratos`, `pnpm install --prefer-offline`, `pnpm worktree:env`, `pnpm db:reset --si`. En Git Bash, `export PATH="$HOME/.local/bin:$PATH"` y `pnpm exec`, no `npx`.

## Dos entregas

**Primera.** Va antes que la segunda de la 205: sin aprobar no hay caso guía. Empieza por los avisos 2 y 3 de la 205, que son de estas mismas pantallas, y léete «Cómo está montado» en ese fichero.

1. **«Te esperan N cosas»**, siempre a la vista, con `listWaiting`. Cada una lleva a la mesa que la pide, y desde ahí se resuelve. En la vista de lista, a su fila.
2. **Aprobación**, en la mesa y en `/aprobaciones/<id>`: qué se va a hacer, por qué, con qué datos y qué regla lo pide. Aprobar, rechazar con motivo y cambiar el texto.
3. **Parada** por agente, por departamento y de toda la empresa, a un paso desde cualquier pantalla y con teclado.
4. Desde una tarea, sus aprobaciones y su auditoría, que ahora solo llevan el número.

**Segunda**, con la 302, la 303 y la 304: traspasos, correo, repetición, ficha de transparencia y el caso guía entero en el navegador. Te digo cuándo.

## Contratos

`decisionEndpoints` (`api/decisions.ts`), las paradas de `agentEndpoints`, `commsEndpoints` y `previewOf`, que convierte una acción en algo que se lee. Con `read` y `write` de `apps/web/src/api`. Si te falta algo, pídelo en el informe y sigue con otra cosa.

## Ya decidido

- **`listWaiting` ya trae solo lo que quien mira puede resolver.** La pantalla no vuelve a filtrar. Si no queda nada, lo dice sin celebrarlo.
- **El motivo es lo que dice el agente**: «Dice el agente: …». La regla que lo pide la escribe el código y se lee como un hecho.
- **Se aprueba lo que se tiene delante.** Va su huella (`contentHash`). Si al decidir llega un `conflict`, se enseña lo nuevo, se dice qué ha cambiado y hay que decidir otra vez. Nunca se aprueba solo.
- **Cambiar el texto retira esa petición y abre otra**: se dice antes de guardar.
- **Aprobado no es hecho.** `outcome` dice si llegó a hacerse. Mientras es null, «aprobado, aún sin hacer»; si ha fallado, por qué. De un correo, «hecho» es que ha salido hacia la bandeja, no que lo hayan recibido.
- **Una aprobación decidida no dice cuándo se pidió**, y la pantalla no lo saca de otro sitio: ni del paso, ni de la tarea, ni de la auditoría.
- **«Algo que no puedes abrir»** se ve como tal entre los datos usados: quien aprueba tiene que saber que había algo más.
- **Parar no pregunta dos veces**; reanudar sí, y dice qué va a seguir. Si quien mira no puede reanudarlo, dice a quién pedírselo.
- **En lápiz rojo, solo lo que le espera a quien mira.**

## Lo que es fácil hacer mal

- **Lo que se está escribiendo** (un motivo, un cambio en el correo) no se pierde si llega otro cambio, si otro decide antes o si se corta la conexión. Es lo que tumbó la primera entrega de la 205.
- **El correo que se aprueba lo ha escrito un modelo con texto de un cliente dentro.** Ni HTML ni enlaces que se abran solos.
- **Dos ventanas abiertas**, o dos personas a la vez: la segunda se entera de quién decidió y qué.
- **El número de cosas que esperan** es de quien mira. El de otra persona no se ve en ninguna parte, tampoco sobre su mesa.
- **Con lector de pantalla** se oye que ha llegado algo que te espera, una vez.

## Cómo se comprueba

- Pruebas en rojo primero. De navegador, contra el servidor de verdad y sin esperas a ojo: apruebo un correo y sale; lo cambio y se vuelve a pedir; paro a un agente a medias y lo reanudo. Van en `tests/e2e/interfaz-bandeja.spec.ts`. La base de datos es la misma para todas: no dejes nada a medias.
- Entra con las cuatro cuentas de ejemplo en cada dirección.
- Teclado, axe sin errores y capturas en 390 × 844 y 1440 × 900, claro y oscuro, abiertas y corregidas por ti.
- Mientras trabajas, solo tus pruebas de navegador. `pnpm verify` antes de cada informe. Lo que pase de un minuto, en segundo plano.
- Sabotea lo que más importa y di qué no se detectó.

## Ficheros

Tuyos: `apps/web`, salvo `office3d`, `api` y `live`, y tus pruebas. El servidor es del carril agentes: no lo toques.

Commit cada media hora, ni push ni merge. Temporales, en una subcarpeta tuya. Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.
