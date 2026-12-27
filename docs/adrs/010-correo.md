# 010 · Quien lee al desconocido no es quien envía

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, secciones 8 y 13

## Contexto

Un correo de fuera puede traer órdenes escondidas. Si el mismo agente lo lee y además puede enviar, basta con convencerlo.

## Decisión

- Un agente lee y redacta con los datos justos. Otro paso, sin modelo, ejecuta exactamente lo aprobado.
- Lo que llega de fuera (correos, documentos, inventarios importados) se marca como no confiable y nunca se trata como instrucción.
- El primer mensaje a un cliente dice siempre que es una IA. No se puede desactivar.
- Mailpit es el único destino. Usar una cuenta real exige el permiso de Manuel y una lista cerrada de destinatarios.

## Consecuencias

- La frase que dice que es una IA la pone el código, no el modelo al redactar. La pone al preparar la acción, para que se apruebe con lo demás, y se comprueba otra vez al enviar. (Precisado el 27/12/2026: decía «al enviar».)
- El puerto de correo se niega a conectar con un servidor que no sea este ordenador. Hay que cambiar código, no una variable, para saltárselo.
- Hay una eval con un correo tramposo que no debe conseguir nada.
