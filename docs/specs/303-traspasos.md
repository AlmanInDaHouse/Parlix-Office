# 303 · Traspasos a personas

Carril: agentes · Cubre R5, R18 y R19 · ADR 008 y 014 · Necesita 103, 203 y 301

## Qué

La tarjeta que recibe una persona cuando el trabajo de los agentes termina donde empieza el suyo.

## Criterios

- [ ] El plan nombra una responsabilidad. **La persona la busca el código**: quien la tiene declarada. La explicación también la escribe el código, y es siempre esa.
- [ ] Con varias personas: quien tenga declarado que trabaja ahora; si sigue habiendo varias, pregunta. Sin nadie, pregunta. Una prueba comprueba que nada más influye: ni carga, ni rapidez, ni traspasos anteriores.
- [ ] La tarjeta lleva resumen, qué falta, cliente, adjuntos y plazo. El cliente y los adjuntos salen de la base de datos, no del modelo.
- [ ] El plazo es el final del siguiente día laborable según el horario declarado, o 24 horas.
- [ ] Aceptar, corregir o devolver con un motivo. Lo que se entregó no se cambia nunca; la corrección va al lado.
- [ ] Al aceptar o corregir, la tarea se cierra para los agentes y consta quién la lleva. **Ningún agente cierra la venta ni escribe al cliente después.**
- [ ] Al devolver, el orquestador vuelve a planificar con el motivo, dos veces como mucho; después pregunta.
- [ ] Fuera de plazo se avisa a quien puede decidir. No se guarda ni se enseña cuánto tarda nadie.
- [ ] Una persona sin cuenta también recibe traspasos: los resuelve por ella quien tiene `approvals.decide` en su departamento, y consta quién fue.
- [ ] Se ve en la oficina: el orquestador va a la mesa de la persona, espera y vuelve.
- [ ] Mi ficha enseña los traspasos recibidos y por qué me tocaron.

## Fuera de alcance

Repartir por carga. No se hará (ADR 014).
