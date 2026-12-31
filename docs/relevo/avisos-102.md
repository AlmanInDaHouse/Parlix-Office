# Avisos de la revisión de la 102

Las dos rondas de la 102 y la de la rama que cerró sus tres primeros avisos la dieron por buena, sin bloqueantes. Esto quedó, por importancia:

1. **`hasArrived` no mira de quién es el Mailpit** (`ports/mailpit.ts`). Uno ajeno contesta «no llegó» y se le cree. Si un envío se quedó a medias, había llegado al nuestro y justo entonces hay otro en el puerto, al volver el nuestro saldría dos veces. Es deducido, no provocado. Se cierra devolviendo `null` si no es el nuestro.
2. **`infra:up` se puede quedar colgado** (`scripts/infra.ts`, `isOurMailpit`): pregunta sin límite de tiempo.
3. **Una fila dudosa que sí llegó.** Si otro worker la dejó dudosa y este sabe que llegó, solo lo dice la consola. Quien decide no lo ve: tenerlo en cuenta en la 305.
4. **El aviso de «no se ha podido apuntar» puede sobrar** si se guardó, no se oyó y a la vez se perdió el turno. No duplica nada.
5. **`infra:up` y `infra:status` solo miran la web de Mailpit**, no el saludo del correo. Y ninguna prueba cubre `scripts/infra.ts`.

Sin comprobar: Mailpit en Docker, el workflow de GitHub e IPv6.
