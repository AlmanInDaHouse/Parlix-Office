# 102 · Worker y correo saliente

Carril: nucleo · ADR 003 y 010 · Lo usan las invitaciones ahora, y los agentes en las fases 3 y 4

## Qué

DBOS en marcha en el papel `worker`, la tabla `outbox`, el puerto de correo y el paso que envía. Vive en `apps/server/src/worker`, `src/outbox` y `src/ports`.

## Criterios

- [x] DBOS usa su propia base de datos, con un papel que no entra en la nuestra. Los flujos trabajan con `withOrg`.
- [x] `enqueueOutgoing(tx, …)` escribe en `outbox` en la misma transacción que la acción, con clave de idempotencia única por empresa. Repetirla no añade nada.
- [x] El worker envía lo pendiente en segundos tras el commit, sin preguntar a la base de datos en bucle corto.
- [x] Estados: los de `OutgoingStatus` (pendiente, enviando, enviado, fallido, dudoso y descartado). Un fallo temporal se reintenta con espera creciente y tope; uno definitivo se queda a la vista con su motivo.
- [x] **Un reinicio no envía dos veces.** La prueba mata el proceso de verdad antes de enviar, durante el envío y justo después, y cuenta los mensajes que hay en Mailpit.
- [x] Un envío que se quedó a medias pasa a dudoso salvo que se pueda demostrar qué ocurrió (Mailpit se deja preguntar por el `Message-ID`).
- [x] `MailPort` tiene versión real (Nodemailer) y simulada. La real se niega a conectar con nada que no sea este ordenador, y hay una prueba.
- [x] Un envío se puede retener. Quien envía pregunta antes a una función que recibe de fuera, y si dice que no, sigue pendiente. La usará la parada de agentes (201): lo aprobado y sin enviar de un agente parado no sale.
- [x] Lo que se cancela no sale. `discardOutgoing` retira lo que unas acciones tenían sin enviar, en la transacción que las cancela. Lo que espera o ha fallado se descarta en el momento; lo que se está enviando se para antes de la última palabra o, si ya era tarde, dice que salió; lo dudoso sigue dudoso y nadie lo puede volver a enviar.
- [x] El identificador de un flujo es un uuid, y lo obliga la tabla. Acaba en la consola y en la base de datos de DBOS, que no separa empresas: ahí no puede haber una dirección ni un nombre.
- [x] Un fallo que no se arregla solo se dice en la consola con su código y su flujo: pronto la primera vez, y luego cada cinco minutos.
- [x] Las invitaciones y verificaciones de 101 llegan a Mailpit, en español, en texto y HTML, con el enlace bueno.
- [x] `PARLIX_ROLE=api` y `PARLIX_ROLE=worker` funcionan en procesos separados, y `all` en uno.
- [x] Al parar el proceso, lo que está en curso termina o se retoma.

## Fuera de alcance

Leer correo entrante (fase 4). Flujos de tareas (fase 3). Quién llama a `discardOutgoing` y quién da la función que retiene: las acciones nacen en la 301, y va en sus criterios.

## Riesgos

- DBOS 5 cambia respecto a versiones anteriores: leer su documentación instalada antes de empezar.
- Las pruebas que matan procesos tardan y fallan a veces por tiempos: esperar a condiciones, no a segundos.
- **Un flujo que no acaba nunca no avisa a nadie.** Guarda un paso más cada vez que da una vuelta y, tras un reinicio, los repasa todos: va cada vez más lento, sin fallar. Quien escribe un flujo le pone fin; lo que se repite para siempre es un temporizador que arranca flujos. El que decide sus pasos por la hora o por el azar sí se nota: al retomarlo no cuadran, se rompe y la consola dice qué paso ha cambiado.
- **Los flujos que duermen ocupan memoria.** DBOS guarda cada uno en el proceso mientras espera. Medido el 31/12/2026 con el worker de verdad y esperas de un día: 1.500 dormidos ocupan 34 MB más que ninguno, unos 23 KB cada uno, y gastan un 4 % de un núcleo. Un flujo de verdad guardará algo más. Con decenas de miles habría que sacarlos de memoria mientras esperan.
- **Una restricción `DEFERRABLE` haría reintentar para siempre.** Se comprueba al confirmar, cuando el paso ya ha terminado bien: parecería un fallo nuestro y se volvería a intentar sin fin, aunque la consola lo diga. No hay ninguna, y una prueba falla si aparece.
