# 004 · Interfaz, lista y organigrama

Carril: interfaz · Cubre R6 (paneles) y R9 · Sigue `docs/direccion-visual.md`

## Qué

El armazón de la aplicación, sus componentes propios, el inspector y la vista de lista. R9 es obligatoria: quien no pueda usar el 3D tiene que poder trabajar igual.

## Criterios

- [x] Armazón con navegación, claro y oscuro (del sistema, o elegido y recordado), en escritorio y en 390 × 844.
- [x] Componentes propios: botón, campo, lista desplegable, tabla, diálogo, panel lateral, aviso, pestañas, estado de agente y menú. Sin librería de componentes. Todos con teclado y foco visible.
- [x] **Cartela** con datos de verdad: empresa, planta, versión y quién la guardó, conexión y «Modelo simulado» cuando `session.models` lo diga.
- [x] **Inspector**: agente (estado, qué dice, dónde está), persona (puesto, departamento), sala (tipo, departamento, superficie, quién está) y objeto. Se abre desde la escena y desde la lista, y el enlace se puede compartir. _De qué se encarga cada persona pasa a la 104: el servidor no lo da hasta la 103, y la ficha lo dice. `test/inspector/inspector.test.tsx`, `interfaz-inspector.spec.ts` y las capturas `interfaz-abierto-*`. Decía también desde cuándo: se quitó en la 205, porque junto a la hora de su tarea contaba cuánto tardó alguien en contestar._
- [x] **Lista** (`/lista`): agentes, personas y salas con los mismos datos en directo que la escena. Filtros por departamento y por estado, en la dirección de la página. _`test/pages/list.test.tsx`; en directo, `interfaz-inspector` «un cambio en la base de datos se nota a la vez…»; capturas `interfaz-dia-lista-*`._
- [x] **Organigrama** (`/organigrama`): empresa → departamentos → personas y agentes, como un árbol accesible (`role="tree"` o listas anidadas), no como un dibujo. _Quién lleva cada departamento pasa a la 104, por lo mismo, y la página lo dice. `test/pages/chart.test.tsx` y las capturas `interfaz-dia-organigrama-*`._
- [x] Los cambios de estado se anuncian al lector de pantalla sin saturarlo. _`test/frame/news.test.tsx`, y de verdad en `interfaz-inspector` «un cambio en la base de datos…». Con un lector de pantalla real, sin probar._
- [x] Al pulsar en la lista «Ver en la oficina», la escena enfoca y selecciona. _`interfaz-inspector` «todo con el teclado…»: queda marcado y la cámara va hasta él._
- [x] Sin conexión se ve, y lo que hay en pantalla se marca como no actualizado.
- [x] Axe sin errores en cada pantalla. Todo el recorrido se hace con teclado en una prueba de Playwright. _`interfaz-accesibilidad` «… no tiene faltas de accesibilidad», también con los agentes en todos los estados; el recorrido, `interfaz-inspector` «todo con el teclado…»._
- [x] Cargar, vacío y error están diseñados, no son un texto suelto.
- [x] Lo que falta se dice («Pendiente: llega en la fase 3»); no hay botones que no hagan nada.

## Fuera de alcance

Todo lo 3D (`apps/web/src/office3d`). Cuentas y formularios de empresa (104). Tareas, aprobaciones y chat (fases 3 y 4).

## Riesgos

- Caer en la plantilla de siempre. Las capturas se miran con la lista de «lo que no queremos ver» delante.
- La lista y la escena no pueden discrepar: las dos leen del mismo store.
