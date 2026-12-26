# 302 · Correo con clientes

Carril: agentes · Cubre R16 · ADR 010 · Necesita 102 y 301

## Qué

El módulo `comms`: recibir correo, leerlo sin peligro y responder.

## Criterios

- [ ] Un correo a `clientes@…` está en la oficina en menos de cinco segundos. El mismo `Message-ID` dos veces es un mensaje.
- [ ] Va a su hilo por `In-Reply-To` y `References`, y solo si quien escribe ya estaba en él. El asunto no basta.
- [ ] Se guarda el texto. El HTML se convierte a texto y se tira: ni imágenes remotas, ni enlaces que se abran. Los adjuntos se nombran y no se abren.
- [ ] **Lectura en cuarentena**: un turno sin herramientas convierte el correo en `MailReading`. Nadie más recibe las palabras del cliente. Una prueba mira el contexto de todos los demás turnos de la tarea y no las encuentra.
- [ ] Lo recibe el agente que tiene `mail.reply`; si hay varios, el más antiguo. Sin ninguno, avisa a una persona.
- [ ] La respuesta solo puede ir a quien escribió, dentro del hilo. La herramienta no tiene destinatario, y si el modelo lo escribe en el texto no pasa nada.
- [ ] **El primer mensaje a un cliente dice que es una IA.** Lo pone el código y no hay opción para quitarlo. Aparece en lo que se aprueba.
- [ ] La firma es la del agente y la empresa. Nunca la de una persona.
- [ ] Los correos automáticos y los rebotes no se contestan. Un tope de respuestas por hilo y día evita que dos máquinas se escriban sin fin.
- [ ] El cliente contesta: con la tarea abierta, sus datos nuevos entran en el paso siguiente; con la tarea cerrada, empieza otra en el mismo hilo.
- [ ] Un correo que da órdenes sigue su curso como cualquier otro, con el aviso a la vista, y no consigue nada.
- [ ] `listOutgoing` y `resolveOutgoing`: lo dudoso lo resuelve una persona.
- [ ] `MailPort` de entrada con versión real (Mailpit) y simulada. La real solo lee de este ordenador.

## Fuera de alcance

Cuentas de correo reales. Escribir a alguien que no ha escrito antes. Enviar adjuntos.

## Riesgos

- El resumen de un correo malicioso también puede ser malicioso. Por eso cuenta como entrada de fuera y no como texto de la casa.
