# 302 · Correo con clientes

Carril: agentes · Cubre R16 · ADR 010 · Necesita 102 y 301

## Qué

El módulo `comms`: recibir correo, leerlo sin peligro y responder.

## Criterios

- [ ] La empresa tiene una dirección y un agente que la lee (`setMailbox`). Una dirección es de una sola empresa. Sin agente que pueda leerla, se avisa a una persona.
- [ ] Un correo a esa dirección está en la oficina en menos de cinco segundos. El mismo `Message-ID` dos veces es un mensaje.
- [ ] Va a su hilo por `In-Reply-To` y `References`, y solo si quien escribe ya estaba en él. El asunto no basta.
- [ ] Se guarda el texto. El HTML se convierte a texto y se tira: ni imágenes remotas, ni enlaces que se abran. Los adjuntos se nombran y no se abren.
- [ ] **Lectura en cuarentena**: un turno sin herramientas convierte el correo en `MailReading`. Una prueba recorre el contexto de todos los demás turnos: ninguno recibe una pieza `mail`, y ninguna de las órdenes del correo tramposo aparece en ellos. Los datos sueltos (un nombre, unos metros) sí pasan: para eso está la lectura.
- [ ] El asunto literal solo lo ven las personas y el turno que lee. La tarea se llama según la lectura.
- [ ] Un nombre o un asunto larguísimos no impiden que el correo entre: el evento se recorta a lo que admite su formato y el original se guarda entero.
- [ ] La publicidad se cierra y no se contesta.
- [ ] La respuesta solo puede ir a quien escribió, dentro del hilo. La herramienta no tiene destinatario, y si el modelo lo escribe en el texto no pasa nada.
- [ ] **El primer mensaje de cada hilo dice que es una IA.** Lo pone el código al preparar la acción, no hay opción para quitarlo y se aprueba con lo demás. Quien envía lo comprueba otra vez: sin aviso, no sale.
- [ ] La firma, que es también el nombre de quien envía, es la del agente y la empresa. Nunca la de una persona. Sale de la dirección de la empresa, y se aprueba con lo demás.
- [ ] Los correos automáticos y los rebotes no se contestan. Un tope de respuestas por hilo y día evita que dos máquinas se escriban sin fin.
- [ ] El cliente contesta: con la tarea abierta, sus datos nuevos entran en el paso siguiente; si la tarjeta ya estaba entregada y sin contestar, sale otra (303); con la tarea cerrada, empieza otra en el mismo hilo.
- [ ] Un correo que da órdenes sigue su curso como cualquier otro, con el aviso a la vista, y no consigue nada.
- [ ] `listOutgoing` y `resolveOutgoing`: lo dudoso lo resuelve quien tiene `approvals.decide` en su departamento, y los correos de cuentas, quien tiene `members.manage`.
- [ ] `MailPort` de entrada con versión real (Mailpit) y simulada. La real solo lee de este ordenador.

## Fuera de alcance

Cuentas de correo reales. Escribir a alguien que no ha escrito antes. Enviar adjuntos.

## Riesgos

- El resumen de un correo malicioso también puede ser malicioso. Por eso cuenta como entrada de fuera y no como texto de la casa.
