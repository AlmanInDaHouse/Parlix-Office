# 003 · Flujos durables con DBOS y bandeja de salida

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, secciones 4 y 5

## Contexto

Una tarea puede esperar horas a que alguien apruebe. Si el proceso se reinicia, no puede volver a pagar la llamada al modelo ni enviar dos veces el mismo correo.

## Decisión

- El trabajo largo es un flujo durable de DBOS sobre Postgres. Sin Redis, colas aparte ni Temporal.
- DBOS usa su propia base de datos, junto a la nuestra.
- Los workers también entran por `withOrg` y trabajan bajo RLS.
- Lo que sale fuera se escribe primero en la tabla `outbox`, con clave de idempotencia, y lo envía un paso aparte.

## Consecuencias

- Un paso terminado no se repite. Un paso a medias sí puede repetirse, así que todo paso con efecto tiene que soportarlo.
- Un servidor de correo no sabe si ya recibió un mensaje. Si el proceso muere justo entre enviar y apuntarlo, el envío queda «dudoso» y lo resuelve una persona: preferimos preguntar a escribir dos veces.
