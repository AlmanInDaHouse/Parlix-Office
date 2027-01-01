# 303 · Traspasos a personas

Carril: agentes · Cubre R5, R18 y R19 · ADR 008 y 014 · Necesita 103, 203 y 301

## Qué

La tarjeta que recibe una persona cuando el trabajo de los agentes termina donde empieza el suyo.

## Criterios

- [ ] El plan nombra una responsabilidad. **La persona la busca el código**: quien la tiene declarada. La explicación también la escribe el código, y es siempre esa.
- [ ] Con varias personas: quien tenga declarado que trabaja ahora; si sigue habiendo varias, pregunta quién. Sin nadie, pregunta quién. Una prueba comprueba que nada más influye: ni carga, ni rapidez, ni traspasos anteriores.
- [ ] Elegir a alguien que no tenía esa responsabilidad se la apunta en su ficha, en la misma transacción, con auditoría. Pide `people.edit` sobre esa persona. No hay traspaso que no salga de algo declarado.
- [ ] La tarjeta lleva resumen, qué falta, cliente, adjuntos y plazo. El cliente y los adjuntos salen de la base de datos, no del modelo.
- [ ] El plazo es el final del siguiente día laborable según el horario declarado o, sin horario, el final del día siguiente. Nunca 24 horas justas: la tarjeta guarda su plazo para siempre, y diría a qué hora se entregó.
- [ ] Aceptar, corregir o devolver con un motivo. Lo que se entregó no se cambia nunca; la corrección va al lado.
- [ ] Al aceptar o corregir, la tarea se cierra para los agentes y consta quién la lleva. **Ningún agente cierra la venta ni escribe al cliente después.**
- [ ] Al devolver, el orquestador vuelve a planificar con el motivo, dos veces como mucho; después pregunta.
- [ ] Si el cliente escribe antes de que se conteste, sale otra tarjeta con los datos nuevos y la anterior queda `superseded`.
- [ ] Fuera de plazo caduca, y el orquestador pregunta quién lo lleva. Puede volver a ser la misma persona.
- [ ] **No se calcula ni se enseña cuánto tarda nadie**: ni duraciones, ni filtro por persona, ni recuento. Una tarjeta contestada no dice cuándo se entregó (`requestedAt`). Quien no puede leer la tarea ve que hubo un traspaso, y no qué pasó con él.
- [ ] Una persona sin cuenta también recibe traspasos: los resuelve por ella quien tiene `approvals.decide` en su departamento, y consta quién fue.
- [ ] Se ve en la oficina: el orquestador va a la mesa de la persona, deja la tarjeta y a los pocos segundos vuelve a la suya. Espera ahí, no de pie junto a nadie.
- [ ] Mi ficha enseña los traspasos recibidos y por qué me tocaron.

## Fuera de alcance

Repartir por carga. No se hará (ADR 014).
