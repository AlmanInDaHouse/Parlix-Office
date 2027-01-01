# Encargo · 302, correo con clientes

Haces la spec 302 (`docs/specs/302-correo-con-clientes.md`): un cliente escribe, un agente lo lee sin peligro, se le contesta cuando alguien lo aprueba y el trabajo sigue. Es la entrada del caso guía. Lee antes `docs/ENCARGO.md` (secciones 3, 8 y 12), «Cómo trabaja un agente» en `docs/arquitectura.md` entero, las ADRs 003, 008 y 010, `docs/relevo/avisos-102.md`, `avisos-203.md` y lo que quede de la 301. La 301 está en revisión: sales de su rama, y cuando entre en `main` te aviso para que la juntes.

Colócate: `git switch -c spec/302-correo spec/301-puerta`, `pnpm install --prefer-offline`, `pnpm worktree:env`, `pnpm db:reset --si`. En Git Bash, `export PATH="$HOME/.local/bin:$PATH"` y `pnpm exec`, no `npx`.

## Contratos

Bastan los que hay: `api/comms.ts`, `MailReading` (`turns.ts`), `mail.reply` y su `MailEnvelope` (`tools.ts`), las piezas `mail` y `reading` (`context.ts`) y los eventos `mail.received` y `mail.sent`. Si te falta algo, pídelo en el informe y sigue con otra cosa.

## Cómo encaja

- **Un correo es una tarea.** Se guarda en la transacción que crea la tarea, con su evento, y arranca el flujo de siempre. Delante del plan van dos partes, las dos del agente que lee la dirección: **leer**, sin herramientas, que devuelve `MailReading`; y **contestar**, que propone con `mail.reply`. Qué toca después lo sigue decidiendo `next.ts`. La respuesta no para al resto: el orquestador reparte mientras alguien la mira.
- **`comms` no conoce `work`**, igual que `approvals`: lo que necesita de una tarea le llega desde fuera. `mail.reply` es un `OutsideTool` (`approvals/outside.ts`): `prepare` pone remitente, destinatario, asunto, aviso de IA y firma, y dice si es un desconocido y qué hilo contesta; `carryOut` deja en la bandeja, al pie de la letra, lo aprobado.
- **El puerto de entrada** es nuevo y se parece al de salida: uno de Mailpit y uno simulado. Solo mira este ordenador, y solo un Mailpit que sea el nuestro.

## Ya decidido

- **Cómo se entera**: el worker pregunta a Mailpit cada dos segundos. Está en este ordenador, y no toca la base de datos si no hay nada nuevo. No borra ni marca nada en Mailpit.
- **Solo entra lo que llegó después de poner la dirección** en la empresa. Si no, al rehacer la base de datos volverían a entrar todos los correos viejos.
- **El Mailpit es común a todas las copias de este equipo.** Un correo a la dirección de Brisa Norte lo lee cada servidor que esté en marcha. En las pruebas, una dirección distinta por prueba.
- **Si nadie puede leer la dirección** (no hay agente, está parado para siempre o ya no tiene `mail.reply`), el correo entra igual y su tarea queda atascada diciendo por qué: así sale en «te esperan» sin inventar otra cosa.
- **Lo automático no se contesta ni abre tarea**: `Auto-Submitted` que no sea `no`, `Precedence` de lista o masivo, sin remitente de vuelta, rebotes y lo que venga de nuestra propia dirección. Se guarda en su hilo y se dice por qué no se ha contestado. Lo nuestro sale con `Auto-Submitted: auto-replied`.
- **Tope**: cinco respuestas por hilo y día. Al llegar, la sexta no se propone y lo decide una persona.
- **Quién lee un hilo**: quien tiene `work.read` en alguno de sus departamentos, que son el del agente que lo lee y los de sus tareas. En «qué sabía cuando lo hizo», las piezas `mail` y `reading` las ve quien puede leer el hilo. Ahora van tapadas (`work/knew.ts`).
- **El asunto literal** no sale de ahí: ni en el título de la tarea, ni en la auditoría, ni en un evento que lea quien no puede leer el hilo.
- **El cliente escribe otra vez** con la tarea abierta: su correo se lee aparte y la lectura entra en el paso siguiente. Lo que hubiera propuesto y sin enviar en ese hilo se retira, porque contestaba a otra cosa. Con la tarea cerrada, otra tarea en el mismo hilo. Lo de la tarjeta sin contestar es de la 303: deja el sitio y dilo.
- **Una respuesta dudosa o fallida** sale en `listWaiting`. Arregla de paso los avisos 1 y 3 de la 102.
- **Un correo retenido porque su agente ya no existe** se queda en `pending` para siempre, y nadie puede hacer nada con él. Sale también en `listWaiting`, y quien decide puede descartarlo o enviarlo con `resolveOutgoing`, que ahora solo admite `failed` y `doubtful`. El retenido por una parada no: ese sale al quitarla.
- **El nombre de un correo usado**, en una aprobación, lo ve quien puede leer su hilo. Ahora solo quien lee toda la empresa.

## Orden

1. **La lectura en cuarentena, en rojo**: una prueba que recorre el contexto de todos los turnos de un correo tramposo y no encuentra ni la pieza `mail` ni ninguna de sus órdenes fuera del turno que lee. Es la que manda.
2. Tablas de dirección, hilos y mensajes, desde la migración 0030. Entrada: puerto, hilo, repetidos, automáticos, recortes.
3. Leer, contestar y seguir, en el flujo. Matar el proceso al recibir, al leer y al contestar: un correo, una tarea, una respuesta.
4. El cliente que vuelve a escribir, con sus carreras: escribe mientras alguien aprueba la respuesta anterior.
5. Las rutas de `commsEndpoints`, y sus ataques en `two-companies.test.ts`.

Párate e infórmame al acabar el 3.

## Lo que es fácil hacer mal

- **El hilo**: `References` las escribe cualquiera. Solo vale si quien escribe ya estaba en ese hilo; si no, hilo nuevo, sin decir que el otro existe.
- **El nombre de quien escribe** también es texto de fuera: puede traer órdenes, medir mil letras o imitar a alguien de la empresa.
- **Dos correos a la vez** del mismo cliente: un hilo y los dos dentro.
- **Un correo enorme o roto** no puede parar al worker ni a los que vienen detrás.
- **Lo que dice la lectura** cuenta como de fuera (`trusted: false`) para todo lo que salga de ella, también para la regla de 2.
- **Sin aviso de IA no sale**: lo mira quien envía, además de quien prepara. La prueba quita el aviso por el camino.

## Ficheros

Tuyos: `modules/comms` y lo que haga falta en `modules/{work,approvals,agents}`. También `ports/{mail,mailpit,simulated-mail}.ts` y `outbox`, que son de la 102: cambia lo justo, y sus pruebas siguen en verde sin tocarlas. En `main.ts`, `http/server.ts`, `worker` y `seed/demo.ts`, solo las líneas que lo montan: Brisa Norte sale con su dirección puesta. Contratos y `testkit` son míos.

## Cómo se comprueba

- Pruebas en rojo primero, y vistas en rojo. `pnpm verify` antes de cada informe. Lo que pase de un minuto, en segundo plano.
- Al final, a mano: `pnpm dev` y `pnpm demo:mail` con los cuatro correos, y `pnpm demo:mail consulta respuesta`. Di en cuánto tiempo entra cada uno y qué pasa con el tramposo. Dos capturas de la oficina en `.capturas/`, y míralas.
- Ponte en el lugar de quien escribe para hacer daño: que otro reciba la respuesta, que se sepa algo de otro cliente, que salga sin aprobar, que dos máquinas se contesten sin fin. Inténtalo en pruebas.
- Sabotea lo que más importa y di qué no se detectó.

## Qué no hacer

- Conectar con un servidor de correo que no sea el Mailpit de este ordenador, ni dejar una variable que lo permita.
- Abrir un adjunto, pedir una imagen o seguir un enlace de un correo.
- Escribir a alguien que no ha escrito antes.

Commit cada media hora, ni push ni merge. Temporales, en una subcarpeta tuya. Para cerrar un proceso, solo por el PID que tú arrancaste. Informe de 15 líneas como mucho.
