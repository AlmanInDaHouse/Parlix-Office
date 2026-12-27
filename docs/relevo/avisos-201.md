# Avisos de la revisión de la 201

La segunda ronda la dio por buena, sin bloqueantes. Esto quedó sin arreglar. El primero va antes que la 203; los demás, cuando se toque cada fichero.

**1. Un responsable puede esquivar una parada de la propietaria sin quitarla.** Reproducido por la API. Rutas de `apps/server/src/modules/agents`.

- Mover: ella para Ventas; quien lleva Ventas y Soporte mueve al agente a Soporte y deja de estar parado (`manage.ts`, `save`).
- Borrar: ella para a un agente; el responsable lo borra y crea otro igual, que no está parado.
- Arreglo posible: con una parada de nivel `organization` encima, mover o borrar exige poder pararlo todo.

Los demás, por importancia:

2. Dos formas de estar sin red siguen contando como gasto (`model/call.ts`): un certificado que no vale, y varias direcciones donde la primera no contesta y la última rechaza.
3. `agents.resumed` se apunta en la auditoría aunque el agente siga parado por otra parada.
4. Una segunda parada del mismo nivel responde bien, pero su motivo se pierde y no se apunta.
5. En los errores, la clave se tapa por longitud. Bastaría con borrar también su valor exacto.
6. Si el modelo inventa una herramienta con marcas en el nombre, el nombre vuelve sin tapar en la petición siguiente.
7. Nombres de agente que pasan y no deberían, con una Laura Benítez: «Soy Laura de ventas», «Doña Laura, de ventas», «Sra. Benítez».
8. Nombres corrientes que se rechazan sin motivo: «Avisos para Laura», «Envíos por mar» si hay una Mar.
9. `two-companies.test.ts`, `updateAgent`: el ataque a un agente ajeno manda la fecha del propio. Debe mandar la del ajeno.
10. `model-port.test.ts`, «takes its time»: exige menos de 300 ms y puede fallar con el equipo lento.

Sin comprobar: ninguna petición real a OpenRouter.
