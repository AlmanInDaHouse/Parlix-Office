# 301 · Puerta de acciones y aprobaciones

Carril: agentes · Cubre R24 y R25 · ADR 003 y 008 · Necesita 203

## Qué

El módulo `approvals`: la puerta por la que pasa toda herramienta, las aprobaciones y la ejecución de lo aprobado.

## Criterios

- [x] La puerta comprueba, en este orden: prohibidas, permiso, regla de 2, presupuesto, autonomía y aprobación. Una tabla de casos cubre cada combinación y comprueba también **qué regla** contesta.
- [x] Ante un error (base de datos caída, herramienta desconocida, argumentos que no cuadran) se bloquea. Una herramienta sin entrada en `TOOLS` no existe.
- [x] Todas las herramientas pasan por la puerta en el único sitio donde se usan (`useTool`, 203), también las de lectura. Contesta «sí» o «no, porque…» y nunca espera a nadie: una herramienta con efecto fuera solo propone. El AI SDK no ejecuta ninguna, así que no se usa su `toolApproval`. No hay otro camino para ejecutar una, y una prueba lo busca en el código.
- [x] **Regla de 2** con `breaksRuleOfTwo`, sobre los datos usados de verdad, también los que llegan de pasos anteriores. Pide permiso aunque el agente sea autónomo.
- [x] Una acción con efecto externo, de borrado o de gasto no se ejecuta mientras el modelo contesta. Se guarda, pasa la puerta y la ejecuta un paso sin modelo.
- [x] Se aprueba una huella (`canonicalActionContent`) que cubre también lo que añade el código: desde qué dirección, a quién, asunto, aviso y firma. Lo que se enseña sale de `previewOf`. Decidir con otra huella responde `conflict`. **Cambiar una coma abre otra aprobación** y la anterior queda `superseded`. Antes de ejecutar se vuelve a calcular.
- [ ] El motivo es del agente y va aparte: no entra en la huella y la tarjeta dice que lo escribe él. _Hecho en el servidor: no entra en la huella. Falta la tarjeta, que es de la interfaz._
- [ ] Cancelar la tarea o aceptar su traspaso retira lo que estuviera pendiente (`withdrawn`), en la misma transacción. Una prueba aprueba y retira a la vez: o se ejecuta, o queda retirada, nunca las dos. Con ella se retira también lo que ya estuviera en la bandeja de salida, con `discardOutgoing` (102), y lo de las tareas que salieron de ella, aunque ya estén cerradas. Lo que ya había salido o estaba saliendo no se puede retirar, y lo dice el último paso de la tarea. _Hecho al cancelar. Aceptar el traspaso llega con la 303, con `withdrawActions` en su misma transacción._
- [x] Lo aprobado y sin enviar de un agente parado no sale. `main.ts` da al worker la función que retiene (`Hold`, 102): busca de qué agente es la acción y pregunta con `isHalted`. Quitar una parada llama a `wakeOutgoing` en su misma transacción. La prueba para al agente, a su departamento y a la empresa, entre la aprobación y el envío. La función se pregunta al empezar cada intento: y otra vez justo antes de la última palabra, para el que ya se está enviando. Tampoco sale lo que diga que viene de una acción que nadie ha dejado pasar.
- [x] El asunto que se aprueba es el que lee el cliente. `composeMail` separa `=?`, con lo que un correo dice que lo siguiente va escrito de otra manera, y el puerto rechaza un asunto que lo lleve: la huella se calcula sobre el asunto ya compuesto.
- [x] Decide quien tiene `approvals.decide` en el departamento del agente. Nunca un agente: lo impide una restricción en la base de datos. Lo decidido no cambia de decisión: lo impide un disparador.
- [x] Rechazar pide un motivo y vuelve al agente, que puede proponer otra cosa una vez.
- [x] En una parte, un correo por destinatario, aunque el agente lo redacte dos veces o el turno se repita entero porque se borró una ficha. Lo que nadie ha decidido y no ha salido queda `superseded`, y vale lo último. Si ya salió, está saliendo o no se sabe, no sale otro, y se le dice al agente que ya le ha escrito. Lo que una persona aprobó o cambió no lo toca.
- [x] Si la revisión manda rehacer una parte, lo que había propuesto y no ha salido se retira en la misma transacción. Si ya salió, esa parte no puede proponer otra con la misma herramienta: se le dice que ya está hecho. Nunca salen dos.
- [x] Una aprobación dice si lo aprobado llegó a hacerse o por qué no (`Approval.outcome`). «Aprobada» a secas se leería como hecha.
- [x] Lo que hay en la bandeja de salida apunta a su acción con una clave foránea: sin ella, lo retirado o parado podría salir porque nadie encuentra de quién es.
- [x] Una aprobación caduca a los siete días. Lo caducado no se ejecuta nunca. Una decidida no dice cuándo se pidió ni cuándo caducaba: con la hora a la que se decidió, diría cuánto tardó alguien. La que tiene otra en su lugar tampoco dice cuándo fue, que es cuando se pidió la otra. Y un agente no dice desde cuándo espera una aprobación.
- [x] Una aprobación no es un paso de la tarea: la tarea da las suyas en `approvalIds`, y quién decidió está en cada una.
- [x] Aprobar dos veces, o dos personas a la vez, ejecuta una.
- [x] Matar el proceso esperando, justo tras aprobar y mientras ejecuta: se ejecuta una vez.
- [x] Auditoría de cada acción: quién, qué, con qué datos, qué costó, qué regla contestó y quién la aprobó. Solo se añade.
- [x] `listWaiting` da a cada uno lo que puede resolver, lo urgente primero.

## Fuera de alcance

Enviar correo (302). Herramientas de borrar y de gastar: no hay ninguna, y la puerta ya sabe qué hacer con ellas.
