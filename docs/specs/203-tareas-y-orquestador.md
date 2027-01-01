# 203 · Tareas y orquestador

Carril: agentes · Cubre R4, R5, R12 y R14 · ADR 003 y 008 · Necesita 102, 201 y 202

## Qué

El módulo `work`: una petición se convierte en tarea, el orquestador la reparte, los agentes la hacen y se ve en la oficina. El diseño está en `docs/arquitectura.md`, «Cómo trabaja un agente».

## Criterios

- [x] `createTask` guarda y responde al momento. El trabajo empieza en menos de dos segundos.
- [x] El plan sale con `turnOutputs.plan`. Un agente o una responsabilidad que no estaban en la lista que se le dio invalida el plan: se repite una vez y, si vuelve a pasar, pregunta a una persona.
- [x] Los agentes no se hablan entre sí. Lo que uno necesita de otro pasa por `work.request` o por el orquestador. La tarea que sale de ahí apunta de cuál viene, gasta de su presupuesto y no puede abrir otra. La madre no se cierra con una hija abierta: al acabar la última, el orquestador vuelve a planificar con lo que dejaron. Cancelar la madre las cancela.
- [x] Un turno acaba con `work.finish`, con un tope de 12 pasos o por presupuesto. Si se acaba sin terminar, el paso falla y lo dice.
- [x] Dos tareas del mismo agente van una detrás de otra; las de agentes distintos, a la vez.
- [x] Sin responsable claro, el orquestador pregunta y espera. `Question.about` dice para qué es la respuesta, y la lista de opciones la hace el código. **Lo que se contesta manda**: la responsabilidad elegida entra en el plan aunque el modelo diga otra, y hay una prueba con un modelo que se empeña.
- [x] Contesta quien tiene `tasks.request` y puede leer la tarea; si solo se pregunta un dato, también quien la pidió.
- [x] La revisión la hace otro agente con el modelo de revisor. Lo garantiza una restricción en la base de datos. Si no la pasa, una segunda vuelta; si tampoco, sigue y los problemas quedan a la vista.
- [x] Se ve en la oficina: el orquestador va a la mesa de quien recibe el trabajo, el agente trabaja, termina y se queda libre. Cada movimiento sale de un evento.
- [ ] **Lento no es atascado.** Con latido y fuera de plazo, lento. Sin latido, atascado y en «te esperan». Las pruebas usan un reloj falso. _Hecho, menos «te esperan»: esa lista es `listWaiting`, de la 301. Hasta entonces lo atascado se ve en la tarea y en el agente._
- [x] `cancelTask` corta en dos segundos y retira lo que esperaba a alguien. `resumeTask` sigue desde el último paso terminado, sin repetir llamadas ya pagadas. Puede hacerlo quien pidió la tarea, o quien tiene `tasks.request` y puede leerla; darle más dinero pide `budget.edit`.
- [x] **Matar el proceso a mitad** de un turno, entre dos pasos y mientras espera: al volver termina la tarea, sin repetir la llamada al modelo ni duplicar pasos o eventos.
- [x] `getStepContext` enseña palabra por palabra lo que se le dio, menos lo que quien mira no podría abrir por su cuenta: esas piezas van con `withheldPart`. Para saberlo, cada pieza guarda de qué datos sale. La prueba: Sofía, de Atención, lee la tarea de la venta, también si la pide ella, y no ve «Márgenes y descuentos autorizados», que es solo de Ventas.
- [x] Aplicar todos los eventos da el mismo estado que la base de datos.
- [x] La tarea guarda por qué departamentos ha pasado, y la lista solo crece. La leen quien la pidió, quien la recibe y quien tiene `work.read` en alguno; los demás reciben sus eventos con `withoutDetails`. La prueba sigue el caso guía: Nuria y Laura la leen entera, alguien de IT no. Tampoco si después se muda a IT el agente que la hizo, y Ventas la sigue leyendo.

## Fuera de alcance

Correo (302), aprobaciones (301) y traspasos a personas (303). Hasta entonces, una herramienta con efecto fuera de la empresa se rechaza.

## Riesgos

- Un agente puede repetir en su resumen algo de un documento reservado, y ese resumen lo lee quien lea la tarea. Las instrucciones lo prohíben; el código no puede impedirlo.
- DBOS guarda en memoria los flujos que esperan. Con cientos de aprobaciones pendientes habría que medirlo.
- Cambiar el código de un flujo con tareas a medias puede impedir retomarlas. Se fija `applicationVersion` y los cambios incompatibles van en un flujo con otro nombre.
