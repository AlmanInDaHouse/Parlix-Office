# 204 · Chat con un agente

Carril: agentes · Cubre R13 · Necesita 201, 202 y 203

## Qué

Hablar con cualquier agente desde su mesa. La respuesta llega palabra a palabra por `CHAT_STREAM_PATH`.

## Criterios

- [ ] La primera palabra sale en cuanto el modelo la da. El chat no hace cola detrás de las tareas del agente.
- [ ] El agente usa sus herramientas de lectura con sus permisos, no con los de quien pregunta, y no enseña a nadie lo que esa persona no podría abrir: los documentos y tareas pasan los dos filtros.
- [ ] Un encargo se convierte en tarea con `work.request`, y el mensaje la enlaza. El chat no hace por su cuenta nada que salga de la empresa.
- [ ] La conversación es de quien la tiene. Ni un responsable ni un administrador la leen, y hay una prueba. Borrarla la borra.
- [ ] Un empleado solo habla con los agentes de su departamento. Con el orquestador, quien tiene `tasks.request`.
- [ ] Si se corta la conexión, al volver está la respuesta entera. Si se reinicia el worker, el navegador recibe `restarted` y la respuesta empieza otra vez.
- [ ] Pasa por el presupuesto y por el botón de parada, y en los dos casos lo explica con palabras normales.
- [ ] El agente no dice ser una persona, aunque se lo pidan. La interfaz lo recuerda siempre, sin depender del modelo.
- [ ] La conversación que se manda al modelo tiene un tope de tamaño: lo más antiguo se queda fuera y se dice. Lo que escribe la persona pasa por `renderChatText`: pegar una pieza de contexto falsa no hace nada.

## Fuera de alcance

Adjuntar ficheros, voz y conversaciones entre varias personas.
