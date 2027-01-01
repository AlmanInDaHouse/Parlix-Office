# 103 · Departamentos, fichas y «mi ficha»

Carril: nucleo · Cubre R17, R18 (datos), R19 y R25 (consulta) · ADR 006 y 014

## Qué

Las rutas de `peopleEndpoints` que faltan (departamentos, responsabilidades y fichas) y `listAudit`, con sus permisos.

## Criterios

- [x] Departamentos y responsabilidades: crear, cambiar y borrar. Un departamento con gente o agentes no se borra: responde `conflict` y dice quién queda.
- [x] Fichas: crear, cambiar y borrar, con cuenta o sin ella. Un responsable solo toca las de su departamento, y no puede llevarse una a otro.
- [x] Al borrar una ficha, la persona sale de la planta en la misma transacción (`removeFromPlan`). `people` no importa `office`: lo recibe desde `http/server.ts`.
- [x] `checkProfileText` se aplica en el servidor a todos los textos libres de la ficha y de las responsabilidades. Con hallazgos responde `sensitive_text` y dice en qué campo. Se puede seguir con `acknowledgedFindings`, y queda en la auditoría **sin copiar el texto**.
- [x] «Mi ficha» devuelve palabra por palabra lo que recibe un agente al consultar a esa persona. Sale de la misma función que usará la herramienta de los agentes, no de una copia.
- [x] Cada consulta de un agente a una ficha se guarda (quién, cuándo, para qué tarea) y se enseña a su dueño. Es un registro de lo que hacen los agentes, no de lo que hace la persona.
- [x] La persona corrige su ficha y el cambio vale al momento. No puede cambiarse de departamento. Puede quitarse una responsabilidad, pero no ponérsela: por ella llegan trabajos con datos de clientes. Si lo intenta, `forbidden`, y no se guarda nada de lo que mandó.
- [x] Una ficha que alguien dejó abierta no deshace lo que otra persona ha corregido después: responde `conflict` (`basedOn`).
- [x] Todo cambio deja una entrada en la auditoría con su departamento y, si la hay, su tarea (columna nueva, `task_id`). Lo que se lee va en palabras, y se escribe cuando pasa, con los nombres de entonces: «ha quitado el acceso a Nuria Campos». Ni identificadores ni palabras para máquinas. `listAudit` pagina con cursor, filtra y respeta permisos: un responsable ve las de los suyos.
- [x] Una prueba falla si `person` gana una columna que no esté en una lista cerrada (ADR 014).
- [x] Las rutas nuevas entran en el ataque entre empresas de 101.
- [x] Quien no puede leer un trabajo recibe el mismo evento con `withoutDetails`, en directo y en el historial, y la foto de la oficina con `agentWithoutDetails`. De quién es cada evento **se decide al leer**, con una función que `events` recibe desde `http/server.ts`: aquí, el departamento del agente; 203 añadirá los de la tarea. No se guarda en la tabla. Hay una prueba con dos empleados de departamentos distintos.

## Fuera de alcance

Pantallas (104). Crear y configurar agentes (fase 3). Exportar la ficha de transparencia (fase 4).

## Riesgos

- El filtro de texto da falsos avisos. Se puede seguir adelante, pero hay que leerlo.
