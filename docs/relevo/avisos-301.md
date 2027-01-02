# Avisos de la revisión de la 301

La puerta por la que pasa cada herramienta, las aprobaciones y la ejecución de lo aprobado. Dos rondas. La primera encontró tres bloqueantes: cancelar no retiraba el correo de una tarea hija ya cerrada, podían salir dos correos al mismo cliente, y se decía desde cuándo esperaba una aprobación. Los tres están arreglados, y la segunda ronda la dio por buena.

## Decidido, y por hacer en la 304

**Cuánto tardó alguien en aprobar se puede sacar de los eventos.** Ninguna pantalla ni consulta hace la cuenta, pero quien pida `GET /api/events` tiene la hora de «se pidió» y la de «se decidió», con el mismo `approvalId`, al milisegundo. Quien puede leer la tarea ve además quién decidió. Quien no, ve «Alguien», y si solo hay una persona que decide, sabe quién es. Desde el 31/12 está escrito que los eventos conservan su hora, porque la repetición la necesita. El revisor lo ha medido, y es más fino de lo que se suponía.

Manuel lo decidió el 2/1/2027: los eventos ya pasados dicen el día y el orden, no la hora. La repetición se ve igual, a ritmo fijo, y solo se sabe en cuántos días contestó alguien, como ya pasa con las tareas. A cambio, no se puede leer a qué hora pasó algo.

## Sin arreglar

Por importancia. Los tres primeros van en la 302, que es la que trae el correo:

1. **Dos hilos de la misma clienta en una misma parte: solo sale el último** (`approvals/again.ts`). Se compara a quién va, y no en qué hilo. Al agente se le avisa, pero la tarea acaba diciendo que ha contestado a todo.
2. **Aprobado, y luego rechazado por el servidor de correo**: si el agente lo reescribe, se le dice «ya le has escrito», y no es verdad.
3. **Una firma con un emoji como ☎️** se toma por texto invisible (`hasHidden`, `approvals/content.ts`), y ese agente no podría proponer correos.
4. **Cancelar a mitad de un envío y llegar a tiempo**: el correo no sale, pero la tarea y la auditoría siguen diciendo que no se pudo retirar.
5. **El cursor de la lista de aprobaciones** dice entre qué dos pendientes se pidió una ya decidida (`approvals/list.ts`).

Sin comprobar: dos workers a la vez y un correo de verdad por este camino, que llega con la 302.

## Cómo está montado

- **La puerta está en un solo sitio**, `useTool` (`work/tools.ts`), y `one-gate.test.ts` busca en el código cualquier otro camino. Contesta «sí» o «no, porque…» y nunca espera: lo que tiene efecto fuera solo se propone.
- **`approvals` no conoce `work`.** Lo que necesita de una tarea le llega de fuera, en `http/server.ts` (`TasksOfActions`).
- **No quites el `FOR UPDATE` de `makeRoom`** aunque ninguna prueba lo note. Hoy lo cubre el cerrojo de la tarea; sin los dos, salen dos correos. Lo comprobó el revisor.
- **Lo decidido no cambia**: lo impide un disparador de la migración 0025. Para retirar algo ya aprobado, se retira de la bandeja de salida, no se toca la decisión.
- **Quien envía comprueba que la acción está aprobada.** Lo que nadie ha dejado pasar se queda retenido.
- Para probar una acción con efecto fuera sin correo, hay una herramienta de mentira en el banco de pruebas (`test/db/actions.ts`).
