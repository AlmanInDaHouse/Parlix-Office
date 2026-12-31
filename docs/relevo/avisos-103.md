# Avisos de la revisión de la 103

La segunda ronda la dio por buena, sin bloqueantes. La primera había encontrado uno, ya arreglado con su prueba: un nombre con varias palabras delicadas de la misma clase dejaba la primera en la auditoría y en la nota de la planta. De paso, la auditoría ya no guarda la descripción de un departamento. Esto otro quedó sin arreglar. Cada cosa, cuando se toque su fichero.

Por importancia:

1. **Error 500 con dos cambios a la vez**: al invitar con una ficha que otro está borrando (`org/invitations.ts`) y al dar un departamento que otro está borrando (`org/membership.ts`). Los datos quedan bien; falta decir qué ha pasado.
2. **Quien cambia de departamento** (`people/manage.ts`, `saveRecord`): la entrada de auditoría va solo al nuevo, así que la responsable del anterior no ve que se ha ido. Tampoco dice de cuál a cuál.
3. **El nombre y la descripción de un departamento** no pasan por el filtro de datos delicados, y el nombre se copia entero en la auditoría. La spec no lo pide; decidirlo con la pantalla (104).
4. **«De baja y enferma»**: el filtro solo reconoce «de baja» al final, ante puntuación o con ciertas palabras detrás, y «de baja y» se queda. No vale con añadir «y»: «equipos de baja y media potencia» es corriente en una empresa de clima.
5. **La migración 0008** funciona, comprobada a mano sobre una base con 19 entradas antiguas, pero ninguna prueba nota si cambia su reparto por temas.
6. Sin prueba que lo note: la entrada de auditoría sin departamento cuando alguien se queda sin ninguno, y el bloqueo de la fila en `findToChange`. Al quitarlo no se ha encontrado daño.

De la 203: los eventos de una tarea van por la tarea, no por el departamento de hoy del agente. Está en su spec.

Sin comprobar: las migraciones con muchas filas o con el servidor en marcha.
