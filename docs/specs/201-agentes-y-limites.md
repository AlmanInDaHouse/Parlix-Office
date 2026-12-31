# 201 · Agentes, límites y modelos

Carril: agentes · Cubre R11, R12 y R26 · ADR 008 y 009 · Necesita 101 y 102

## Qué

El módulo `agents`: configurar agentes, limitar hasta dónde llegan, pararlos, llamar a un modelo y saber lo que cuesta. Son las rutas de `agentEndpoints`, menos la ficha de transparencia.

## Criterios

- [x] Crear, cambiar y borrar agentes. El orquestador se cambia, pero no se borra ni se duplica, y sus herramientas son `ORCHESTRATOR_TOOLS`. Con trabajo a medias, borrar responde `conflict`.
- [x] Un agente que alguien dejó abierto no deshace lo que otra persona ha cambiado después: responde `conflict` (`basedOn`).
- [x] Un agente no puede llamarse como alguien de la empresa, sin mirar tildes ni mayúsculas. Tampoco «Agente Laura» ni «Laura de ventas», si hay una Laura.
- [x] Los límites bajan y solo recortan. Autonomía con `effectiveAutonomy`; herramientas, las del agente menos las prohibidas arriba; topes, el menor. Pedir más de lo que da el nivel de arriba se rechaza y dice cuál es el máximo. Si arriba bajan después, manda el de arriba.
- [x] **Parar** por agente, departamento o empresa. Cada parada es una fila: quitar la general no despierta a quien alguien paró a propósito, y lo que para quien lleva la empresa no lo reanuda quien lleva un departamento. En dos segundos no empieza ninguna llamada y se corta la que está en curso. `listHalts` dice qué está parado, quién lo paró y por qué.
- [x] **Una parada de quien lleva la empresa no se esquiva.** Un responsable no puede cambiar de departamento a un agente si con eso deja atrás la parada de su departamento, ni borrarlo si está parado él o su departamento. Se le dice quién lo paró. Con la parada general puede hacer las dos cosas: alcanza a todos, vayan donde vayan (`agent-halts.test.ts`, «getting round what the owner has stopped»).
- [ ] Parado, tampoco empieza ningún paso de una tarea ni sale lo aprobado que no haya salido, y al reanudar sigue donde estaba. Se comprueba con las tareas (203) y con la bandeja de salida (102).
- [x] `ModelPort` da un modelo por papel (orquestador, trabajador, revisor) según `apps/server/models.json`. Dos versiones: OpenRouter y la simulada de `@office/testkit/model`. Sin clave, la simulada, y `session.models` lo dice. Con `pnpm dev`, la simulada tarda un par de segundos en contestar (`thinkMs`, `wordMs`): así se ve trabajar a la oficina. En las pruebas, nada.
- [x] Toda petición a OpenRouter lleva `zdr: true` y `data_collection: "deny"`. Una prueba mira el cuerpo que sale; otra comprueba que sin ellos el puerto se niega. Todavía no ha salido ninguna de verdad: falta la clave. La clave no aparece en ningún error ni en la consola, tampoco si está mal pegada.
- [x] Presupuesto: reservar antes, ajustar después. Topes por tarea, agente, departamento y día. La prueba lanza diez llamadas a la vez con dinero para tres y salen tres.
- [x] Al llegar a un tope: evento `budget.stopped` y estado propio.
- [ ] Y la tarea espera a una persona, sin perder lo hecho (203).
- [x] `getUsage` por día, departamento, agente y modelo. **Nunca por persona**, ni siquiera quién pidió la tarea; hay una prueba. Lo gastado hoy en toda la empresa lo ve también quien lleva un departamento: el tope del día para lo suyo.
- [x] Compilador de contexto: monta `ContextPart[]`, lo guarda por paso y lo devuelve igual. Las piezas se hacen con las funciones de `contracts` (`mailPart`, `readingPart`, `previousPart`…), que ya marcan lo que viene de fuera. Lo que devuelve una herramienta llega al modelo con `renderToolOutput`. El compilador apunta en los datos usados lo que mete él: la lectura de un correo y cada documento.
- [x] Exporta `createOrchestrator`, que 101 usa al crear una empresa.
- [x] Todo cambio deja auditoría. Las rutas entran en el ataque entre empresas.

## Fuera de alcance

Tareas y colas (203). Elegir los modelos buenos (206).

## Riesgos

- El coste real llega al final de la respuesta. Hasta entonces cuenta la reserva, que es mayor.
- El día se cuenta en hora de Madrid para todas las empresas. Una zona por empresa necesita un cambio de contrato.
