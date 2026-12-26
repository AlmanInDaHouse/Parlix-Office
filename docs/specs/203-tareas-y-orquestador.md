# 203 · Tareas y orquestador

Carril: agentes · Cubre R4, R5, R12 y R14 · ADR 003 y 008 · Necesita 102, 201 y 202

## Qué

El módulo `work`: una petición se convierte en tarea, el orquestador la reparte, los agentes la hacen y se ve en la oficina. El diseño está en `docs/arquitectura.md`, «Cómo trabaja un agente».

## Criterios

- [ ] `createTask` guarda y responde al momento. El trabajo empieza en menos de dos segundos.
- [ ] El plan sale con `turnOutputs.plan`. Un agente o una responsabilidad que no estaban en la lista que se le dio invalida el plan: se repite una vez y, si vuelve a pasar, pregunta a una persona.
- [ ] Los agentes no se hablan entre sí. Lo que uno necesita de otro pasa por `work.request` o por el orquestador.
- [ ] Un turno acaba con `work.finish`, con un tope de 12 pasos o por presupuesto. Si se acaba sin terminar, el paso falla y lo dice.
- [ ] Dos tareas del mismo agente van una detrás de otra; las de agentes distintos, a la vez.
- [ ] Sin responsable claro, el orquestador pregunta con opciones y espera. `answerQuestion` lo desbloquea, y la respuesta vale solo para esa tarea.
- [ ] La revisión la hace otro agente con el modelo de revisor. Lo garantiza una restricción en la base de datos. Si no la pasa, una segunda vuelta; si tampoco, sigue y los problemas quedan a la vista.
- [ ] Se ve en la oficina: el orquestador va a la mesa de quien recibe el trabajo, el agente trabaja, termina y se queda libre. Cada movimiento sale de un evento.
- [ ] **Lento no es atascado.** Con latido y fuera de plazo, lento. Sin latido, atascado y en «te esperan». Las pruebas usan un reloj falso.
- [ ] `cancelTask` corta en dos segundos. `resumeTask` sigue desde el último paso terminado, sin repetir llamadas ya pagadas.
- [ ] **Matar el proceso a mitad** de un turno, entre dos pasos y mientras espera: al volver termina la tarea, sin repetir la llamada al modelo ni duplicar pasos o eventos.
- [ ] `getStepContext` enseña palabra por palabra lo que se le dio.
- [ ] Aplicar todos los eventos da el mismo estado que la base de datos.
- [ ] Los textos solo llegan a quien tiene `work.read` en el departamento.

## Fuera de alcance

Correo (302), aprobaciones (301) y traspasos a personas (303). Hasta entonces, una herramienta con efecto fuera de la empresa se rechaza.

## Riesgos

- DBOS guarda en memoria los flujos que esperan. Con cientos de aprobaciones pendientes habría que medirlo.
- Cambiar el código de un flujo con tareas a medias puede impedir retomarlas. Se fija `applicationVersion` y los cambios incompatibles van en un flujo con otro nombre.
