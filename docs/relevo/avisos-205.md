# Avisos de la revisión de la 205

Primera entrega: pedir, seguir una tarea, contestar, ver qué sabía un agente y leer un documento. Dos rondas. La primera encontró tres bloqueantes: un texto de fuera tumbaba la página, lo escrito se perdía si otro contestaba antes, y dos horas juntas decían cuánto tardó una persona. Los tres están arreglados, y la segunda ronda la dio por buena.

## Sin arreglar

Por importancia:

1. **Lo delicado puede salir por lo que el agente escribe al terminar.** Quien pide una tarea lee su resultado y el resumen de cada paso. Si el agente tuvo delante los márgenes y los copia ahí, los lee, aunque la oferta se le cierre (`work/read.ts`). Con el modelo simulado no pasa; con uno real, puede. Hay que cerrarlo antes de trabajar con datos reales, y medirlo en la 306.
2. **Una tarea que acaba mientras se está dentro de ella** sale al volver en «Abiertas» con su estado final (`work/useTasks.ts`). El comentario promete lo contrario.
3. **Cuatro cosas que ninguna prueba unitaria nota si se rompen**: dar por mía la respuesta de otro, dar por mía una que no es la que mandé, decir «no ha llegado» sin haber podido mirar, y robar el foco a quien está en otra parte. Las tres primeras se comprobaron a mano y van bien.
4. **Al recargar la página se pierde lo que se estaba escribiendo**, y nada avisa. Al salir y volver, no.
5. **Una lista de 25.000 puntos tarda unos dos segundos en pintarse.** Trocearla la estropearía para un lector de pantalla.

Aceptado: la tarea dice el día en que se pidió, y la oferta, el día en que se hizo. Si en medio solo hubo una respuesta, se sabe en cuántos días llegó. Una oferta sin fecha no sirve.

Sin comprobar: un lector de pantalla y un móvil de verdad; cerrar sesión y cambiar de empresa, que no tienen botón hasta la 104; y seguir con más dinero después de un corte, en el navegador.

## Lo que faltaba en los contratos

Entró después, con su propia revisión: qué tope paró una tarea, los títulos de lo que sale de ella, y que quien pide algo pueda abrirlo. Sin bloqueantes. Queda esto:

- **Pedir una tarea para leer algo que no te toca es algo más fácil que antes**: un agente puede copiar en las condiciones de una oferta lo que leyó, si no es delicado. Antes cabía menos, en el resumen.
- **Si la tarifa pasa a ser delicada después**, la oferta que ya salió de ella sigue abierta para quien la pidió, con el precio y la fila de donde sale. Si pasa a serlo mientras se prepara, no.
- **La oferta dice cómo se llama el documento de sus precios** también a quien no puede abrirlo.

## Cómo está montado

Para quien siga con las pantallas:

- **Lo que se está escribiendo vive fuera de la pantalla** (`work/draft.ts`), por cuenta, empresa y pregunta. Úsalo en todo lo que se escriba a medias.
- **Un corte no es un «no»**: `work/Unsent.tsx` dice que no se sabe si llegó y ofrece mirarlo. Todo lo que cambia algo pasa por ahí.
- **Un texto de fuera se pinta con `reading/`**, que tiene topes y, si no puede, lo deja en texto plano. Nunca otra biblioteca ni HTML.
- **Qué puede hacer quien mira** está en `work/say.ts`, y qué está pasando, dicho en una frase, en `work/words.ts`.
- **Ninguna pantalla pone dos horas de una misma tarea.** Una que sale de otra no dice la suya. Las pruebas lo miran con `hoursIn`.
