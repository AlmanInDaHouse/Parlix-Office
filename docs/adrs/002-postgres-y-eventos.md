# 002 · Postgres es la única verdad y los eventos llevan número

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 4

## Contexto

La oficina se ve en directo y se puede repetir después. Si el estado y los eventos se guardaran por separado, un fallo entre los dos dejaría una oficina que nunca existió.

## Decisión

- El estado viaja en un sentido: acción → API → base de datos + evento → SSE → store → escena.
- El cambio y su evento van en la misma transacción. La tabla `event` solo crece.
- El número de evento es por empresa, sin huecos. Lo asigna `app.append_event` bloqueando una fila contador, de modo que el orden de los números es el orden de los commits.
- El canal SSE lee siempre de la tabla a partir de un número. `NOTIFY` solo avisa de que mire otra vez.

## Consecuencias

- Reanudar con `Last-Event-ID` no pierde ni repite eventos, ni siquiera los que se confirmaron tarde. Hay pruebas con transacciones simultáneas, deshechas y lentas.
- Dentro de una empresa los eventos se escriben de uno en uno. Con el volumen de una oficina no se nota; una transacción larga no debe escribir su evento hasta el final.
- El directo y la repetición usan la misma función, `applyOfficeEvent`.
