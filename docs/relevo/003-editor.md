# Encargo · 003, el editor

Haces la spec 003, en dos entregas, cuando la 002 (catálogo) esté en `main`. Lee antes `docs/ENCARGO.md`, `docs/carriles.md`, `docs/direccion-visual.md` y las dos specs. Colócate con `git switch -c spec/003-editor main`, `pnpm install --prefer-offline` y `pnpm worktree:env`.

Piezas de la escena que tienes que conocer:

- `WorldBounds.areas`: dónde hay algo de la oficina (salas, paredes y lo que está puesto). La cámara no lo pierde de vista (`nearOffice`, en `camera/rig.ts`), y `reach` va en píxeles.
- `onReady` avisa cuando la oficina está dibujada, y `OfficeCanvas` pide siempre `loading`.
- `destinationOf` y `redirect`: cambiar de tamaño ya no corta un movimiento.
- `stage.life` son los segundos de la oficina y `stage.step` los de la cámara. `speed` ya no baja como propiedad; en pausa (`stage.isPaused`) nadie pide otro fotograma.
- `findFixed` para lo que no se mueve. Las figuras se buscan en cada fotograma.
- Una referencia de React que cambia en cada dibujo suelta el nodo y lo vuelve a coger: eso dejaba quietos los carteles. Usa `useHold`.
- `/lab?elegido=person:<id>` abre con algo elegido (al pulsar en la maqueta, la dirección lo dice), y hay un botón para quitarlo de la planta y otro de pausa.

## Lo que quizá siga pendiente de la 001

No está confirmado; compruébalo al revisar la 002:

- «Despacho del jefe» no tiene rótulo en la vista de maqueta.
- Medir cuánto cuesta N8AO en esta gráfica, en 1080p. Con ese número se propone a Manuel cambiar la ADR 004: la escena no usa `drei`, `postprocessing`, `n8ao` ni `zustand`.
- La 104 necesita que `packages/scene` exporte una figura suelta en un lienzo pequeño, para el editor de avatar.

## Primera entrega: la lógica

Solo funciones puras en `packages/scene/src/editor`, con sus pruebas: crear y unir salas, paredes compartidas, huecos que se deslizan, colocar con rejilla y pegado a la pared, apoyar en una mesa, deshacer y rehacer. Cada operación recibe una planta y devuelve otra. Sin pantalla todavía. Para aquí e informa.

- Unir y partir paredes compartidas es lo que más falla. Pruébalo con cientos de plantas al azar: tras cualquier serie de operaciones, `checkOfficePlan` no da errores nuevos, no hay dos paredes una encima de otra y ningún hueco se queda sin pared. `packages/scene/test/furniture.test.ts` tiene un ejemplo de este tipo de prueba, con semilla para poder repetir un fallo.
- `arrangeOffice` (en `@office/contracts`) ya hace una planta a partir de departamentos. Es la plantilla para empezar: úsala, no hagas otra.

## Segunda entrega: la pantalla

`/editor`, en `apps/web/src/office3d/editor`. Los componentes de `apps/web/src/ui` están ya en `main` y se ven en `/componentes`: úsalos.

- Datos: `useQuery(read('getPlan'))`, `useMutation(write('savePlan'))`, de `apps/web/src/api/queries.ts`. `savePlan` responde `conflict` si otra persona ha guardado antes.
- Un responsable solo puede cambiar salas de sus departamentos: el servidor lo comprueba y dice qué no puede tocar.

## Ficheros

Tuyos: `packages/scene`, `assets`, `apps/web/src/office3d` y `tests/e2e/escena-*.spec.ts`. Nada más. Contratos, `ui/`, `api/` y `live/` no: si te falta algo, pídelo en el informe.

## Cómo se comprueba

- `pnpm verify` y `pnpm e2e` en verde antes de cada entrega. Esperan turno solos.
- Capturas de `/lab` y del editor, de día y de noche, en los dos temas, abiertas y corregidas por ti. Dime qué cambiaste después de mirarlas.
- El rendimiento se mide en este equipo y se escribe el número que salga.

## Qué no hacer

- Renombrar piezas o cambiar sus medidas: la planta de ejemplo, el editor y el escaneo dependen de ellas. Se pueden añadir.
- Descargar nada de un CDN en marcha. Piezas de fuera, solo CC0 y en `assets/manifest.json`.
- Cambiar la luz o los materiales de 001 sin una captura que diga por qué.

El equipo tiene 8 GB para todos y va muy justo: un solo navegador, cierra el servidor cuando no lo mires, y nada pesado fuera de `node scripts/turn.ts`. Para cerrar un proceso, solo por el PID que tú arrancaste, nunca por nombre ni por patrón. Informe de 15 líneas como mucho por entrega.
