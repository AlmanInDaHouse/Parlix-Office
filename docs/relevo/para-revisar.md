# Lo que espera al revisor

Dos ramas hechas y subidas que no han entrado en `main`. La sesión del 2/1/2027 se cerró por consumo, no porque fallaran. Las dos salen de `635743f`, donde ya están la 301 y la 205, y no chocan entre sí (comprobado con `git merge-tree`). El orden da igual; juntas se pueden probar a mano, por separado casi no.

Al juntar la segunda habrá que pasar otra vez `pnpm verify` y `pnpm e2e`. Las dos piden `pnpm db:reset --si`.

## `spec/305-bandeja` (`0d8b1f9`): te esperan, aprobar y parar

Primera entrega de la 305. Mira `git diff 635743f spec/305-bandeja`.

- **Pasado:** `pnpm verify` en verde en `9635729`, el commit anterior al último. Del navegador, 118 bien y 1 mal, ya corregida; luego, bandeja, tareas y accesibilidad, 37 bien y 1 mal.
- **Esa última era un fallo de verdad**, que también está en `main`: lo que cambiaba mientras se abría una página no se veía hasta el siguiente evento. Lo arregla el último commit (`live/connect.ts`), con su prueba. **Falta comprobarlo en el navegador**: repite ocho veces «se para a un agente a medias» de `interfaz-bandeja`.
- **Falta:** arreglar lo de abajo, acabar la revisión, y `pnpm verify` y `pnpm e2e` completos en el último commit.

**La revisión se quedó a medias.** Ningún bloqueante demostrado. Arréglalo antes de juntar, con su prueba:

1. **Parar puede fallar en silencio** (`halts/useHalts.tsx:50`, `ui/Flyout.tsx:66`): si se pulsa «Parar a todos los agentes», se cierra la hoja mientras pone «Parando…» y se corta la petición, nadie avisa, ni al reabrirla. Es el que más importa.
2. **Si falla `GET /api/halts` no se puede parar desde la hoja** (`halts/Halts.tsx:38`): se queda en «Mirando quién está parado…», sin botones ni error.
3. **Sección 12** (`approvals/ApprovalView.tsx:142`): quien no decide lee cuándo caduca. Restando siete días sabe desde cuándo espera, y luego lee cuándo se decidió. Enséñalo solo a quien decide.
4. **Pruebas que no notan un cambio grave** en `test/approvals`: «Para» y «De» cambiados, el destinatario recortado, el aviso de IA oculto en el móvil y un cambio de firma que no se dice. No se probó si las del navegador lo notan.
5. Menores: por debajo de 1280 px «Parar» no dice cuántos hay parados (`Halts.tsx:24`); traspasos y correo dicen «fase 3» y son de la 4 (`Waiting.tsx:105`); si un correo va sin aviso de IA, no se dice.

**Ya mirado y bien:** aprobar y rechazar en Chrome solo con teclado, de principio a fin; una vez decidida, una sola hora en cada pantalla. El arreglo de `connect.ts`, solo leído, parece bastar.

**Sin mirar:** en Chrome, un correo con HTML, muy largo, con caracteres invisibles o con un destinatario que imita a otro; dos personas a la vez, doble pulsación y respuesta perdida; quién ve y reanuda cada parada; si al abrir una página se pierde lo escrito, salta el foco o parpadea; si se dice que hoy ningún agente propone correos; y las capturas.

Sus guiones están en este equipo, en `data/revisor-305/`; `dos.log` y `tres.log` no los ha leído nadie. Antes de usarlos, `pnpm db:reset --si`. Para sabotear sin tocar ficheros, pon `fsModuleCache: false`: con la caché de Vitest salen verdes falsos.

- **Para después:** un dato oculto se reconoce por el texto «Algo que no puedes abrir», y haría falta una marca `withheld` en la respuesta; `WaitingItem` no dice qué tope paró una tarea; la burbuja de «Esperando aprobación» sale en rojo para cualquiera, no solo para quien puede aprobar; una vez, al cambiar el tamaño de la ventana, el encuadre se quedó a medias.

## `spec/302-correo` (`0bafcd6`): el correo con clientes

Completa. Mira `git diff 635743f spec/302-correo`. Encargo: `302-correo.md`.

- **Pasado:** `pnpm verify` en verde, con 1503 pruebas de base de datos y 797 unitarias, y el navegador: 111 bien, 34 omitidas. Matar el proceso en siete momentos deja siempre un correo, una tarea y una respuesta.
- **Falta:** el revisor. No llegó a empezar.
- **Dónde atacar, por importancia:** un correo de fuera que mande, también por el asunto, el nombre, los adjuntos, el `Reply-To` o repartido en varios correos; que salga algo a quien no toca, colándose en el hilo de otro con cabeceras inventadas; cualquier camino a algo que no sea Mailpit; que un correo se pierda en silencio o se conteste dos veces; bucles entre máquinas; un correo hecho para romper que pare la entrada de los demás; `holdEvents` (`src/events/record.ts`), que frena los eventos de la empresa; y los cambios en la puerta (mismo correo si coinciden destinatario e hilo; emojis en la firma).
- **El carril reconoce que no ha probado:** los dos hilos contra el tope diario, los modelos reales, ni dos hilos en una tarea con el correo de verdad.

## `spec/303-traspasos`

Sin empezar: la rama existe en este equipo y es igual que la 302. Encargo: `303-traspasos.md`. Además de lo que dice: las migraciones van desde la 0035; en `work/arrivals.ts` está marcado dónde encaja una tarjeta sin contestar cuando el cliente vuelve a escribir; y quien recibe la tarjeta abre los documentos con la misma regla que quien pide la tarea (`AskedFor`).
