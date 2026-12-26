# 102 · Worker y correo saliente

Carril: nucleo · ADR 003 y 010 · Lo usan las invitaciones ahora, y los agentes en las fases 3 y 4

## Qué

DBOS en marcha en el papel `worker`, la tabla `outbox`, el puerto de correo y el paso que envía. Vive en `apps/server/src/worker`, `src/outbox` y `src/ports`.

## Criterios

- [ ] DBOS usa su propia base de datos, con un papel que no entra en la nuestra. Los flujos trabajan con `withOrg`.
- [ ] `enqueueOutgoing(tx, …)` escribe en `outbox` en la misma transacción que la acción, con clave de idempotencia única por empresa. Repetirla no añade nada.
- [ ] El worker envía lo pendiente en segundos tras el commit, sin preguntar a la base de datos en bucle corto.
- [ ] Estados: pendiente, enviando, enviado, fallido y dudoso. Un fallo temporal se reintenta con espera creciente y tope; uno definitivo se queda a la vista con su motivo.
- [ ] **Un reinicio no envía dos veces.** La prueba mata el proceso de verdad antes de enviar, durante el envío y justo después, y cuenta los mensajes que hay en Mailpit.
- [ ] Un envío que se quedó a medias pasa a dudoso salvo que se pueda demostrar qué ocurrió (Mailpit se deja preguntar por el `Message-ID`).
- [ ] `MailPort` tiene versión real (Nodemailer) y simulada. La real se niega a conectar con nada que no sea este ordenador, y hay una prueba.
- [ ] Las invitaciones y verificaciones de 101 llegan a Mailpit, en español, en texto y HTML, con el enlace bueno.
- [ ] `PARLIX_ROLE=api` y `PARLIX_ROLE=worker` funcionan en procesos separados, y `all` en uno.
- [ ] Al parar el proceso, lo que está en curso termina o se retoma.

## Fuera de alcance

Leer correo entrante (fase 4). Flujos de tareas (fase 3).

## Riesgos

- DBOS 5 cambia respecto a versiones anteriores: leer su documentación instalada antes de empezar.
- Las pruebas que matan procesos tardan y fallan a veces por tiempos: esperar a condiciones, no a segundos.
