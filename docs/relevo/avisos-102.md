# Avisos de la revisión de la 102

La segunda ronda la dio por buena, sin bloqueantes. Esto quedó sin arreglar, por importancia:

1. **Un Mailpit de otro que reenvía** (`ports/mailpit.ts`). Con `MP_SMTP_FORWARD_*` el correo sale entero, y con `MP_WEBHOOK_URL`, su resumen; `/webui` no lo cuenta y el puerto dice que ha llegado. Al nuestro no le llegan esas variables: solo pasa si alguien arranca otro en ese puerto. Arreglo: arrancarlo con `--label=parlix-office` y exigir esa etiqueta, que sale en el saludo y en `/webui`. Hay que reiniciar el que esté en marcha, y corregir el comentario de `createMailpit`, que promete de más.
2. **Un correo doble que no se dice** (`outbox/attempt.ts`). Si el worker ya sabe que ha perdido el turno, `insist` se corta antes de `close` y nadie avisa. Hace falta un Mailpit que guarde el correo después de que el otro lo dé por perdido.
3. **Ninguna prueba nota un aviso falso.** Si `close` avisara también de lo que guardó sin llegar a oírlo, pasarían todas.
4. **Una fila dudosa que sí llegó.** Si otro worker la dejó dudosa y este sabe que llegó, solo lo dice la consola. Quien decide no lo ve: tenerlo en cuenta en la 305.

Sin comprobar: Mailpit en Docker, e IPv6.
