# Avisos de la revisión de la 203

Dos rondas. La primera encontró cuatro bloqueantes y la segunda uno: al borrar una ficha, un trabajo a medias perdía también su encargo. Los cinco están arreglados, cada uno con su prueba. El último lo arregló el orquestador después de la segunda ronda, así que ningún revisor lo ha mirado.

## Sin arreglar

Por importancia:

1. **Una madre sigue «trabajando» con todas sus hijas paradas.** Si lo que un agente pidió a otro departamento se atasca, se queda sin dinero o espera a una persona, la tarea de la que salió no lo dice. Se arregla con «te esperan» (301).
2. **Una respuesta puede pagarse dos veces** si el flujo de su turno se rompe justo después de llamar al modelo. Es raro, y lo contrario sería perder la tarea.
3. **Una vez, el worker salió cinco veces seguidas con «Falla Postgres»**, en la prueba de matarlo muchas veces. No se ha repetido y no se sabe la causa. No se perdió ni se duplicó ninguna tarea.
4. **Lo que un agente repite de una ficha con sus palabras** se queda al borrarla: en un resultado, en un encargo o en un documento.

Sin comprobar:

- Un modelo de verdad: nunca se ha llamado a ninguno.
- El tope de gasto del día con muchas tareas a la vez, y matar el proceso justo mientras se borra una ficha.
- Que la limpieza lea primero los ficheros y después los documentos. Ese orden importa, y ninguna prueba lo nota.

## Cómo está montado

Para quien siga con las tareas:

- **Un flujo no recuerda nada.** Mira las tablas, hace lo que toca y se duerme. Uno roto se sustituye por otro con otro identificador.
- **Qué toca después** se decide en un solo sitio, `next.ts`, sin mirar la base de datos.
- **Un turno va en cinco ficheros**: `turn.ts` es el flujo, y `turn-ask.ts`, `turn-answer.ts` y `turn-use.ts` hacen cada cosa. Todos pasan por `turn-step.ts`.
- **`holdTask` va siempre lo primero** al cambiar una tarea: la bloquea con todos sus agentes, en el mismo orden. **`show` va siempre lo último**: recalcula cómo quedan la tarea y cada agente.
- **Lo que se aparca** (`stuck`, `budget_stopped`) deja libre la fila. Está en los pasos con `stopped`.
- **El vigilante avisa; no hace ni reinicia nada.** Nunca pone lento a quien espera a una persona.
- **A un agente parado lo miran tres sitios**, y hacen falta los tres: al empezar, entre dos cosas y justo antes de usar una herramienta.
- **Quien guarde ficheros que no sean documentos** tiene que añadirse en `sweep.ts`, o se le borrarían.

## Para las que siguen

- **302.** En `knew.ts`, las piezas `mail` y `reading` van tapadas para quien no lee toda la empresa, hasta que se decida quién puede leer un correo.
- **303.** Al cerrar una tarea, `assignee` queda a null. Quien la recibió tiene que constar en otro sitio, o dejará de poder leerla. Hasta entonces, un plan con `handoffTo` termina la tarea y dice a quién le tocaría.
