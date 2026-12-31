# 002 · Catálogo

Carril: escena · Cubre las piezas de R2 · ADR 011

## Qué

Dibuja las piezas de `packages/scene/src/catalog/pieces.ts` con el aspecto de una maqueta cuidada. Los identificadores y las medidas ya están fijados: el editor y el escaneo dependen de ellos. Se pueden añadir piezas; no se renombra ninguna.

## Criterios

- [x] Todas las piezas tienen dibujo propio. Una prueba recorre `PIECES` y falla si alguna sale como caja, también con los cantos redondeados. **Prueba:** `pieces.test.ts`, «exists, and it is not a box».
- [x] La caja que ocupa cada dibujo coincide con `size` con menos de 2 cm de error, y la pieza mira hacia +z con giro 0. **Prueba:** `pieces.test.ts`: «takes the room that the catalogue says» en cada pieza, y puertas, cajones, pantallas, respaldos, el flexo y la mesa en L, hacia su lado.
- [x] `surface` y `seat` son verdad: un monitor queda apoyado en la mesa y una persona, sentada en la silla. **Prueba:** `pieces.test.ts` (tablero y asiento de cada pieza), `resting.test.ts` (nada en el aire en las oficinas de ejemplo) y `crowd.test.ts` (un agente y una persona en cada asiento).
- [x] Lo que va en la pared (`wall`) se dibuja pegado a su cara. Las posiciones caen cada 12,5 cm y dejan unos centímetros de aire: los quita el dibujo, no el dato. **Prueba:** `mounting.test.ts` y `resting.test.ts`, «against it, and not inside».
- [x] `tintable`: cambiar el color cambia la parte principal y no las patas ni los tiradores. **Prueba:** `pieces.test.ts`, «another colour», y `escena-catalogo.spec.ts`, que mira los píxeles: con otro color se ve de ese color.
- [x] Una pieza desconocida se dibuja como una caja neutra con sus datos intactos. **Prueba:** `unknown.test.ts` y `pieces.test.ts`, «is a plain box for a piece from another version». También si se llama `constructor`, que antes tiraba la pantalla.
- [x] Instancias por pieza y material: 300 objetos en menos de 120 llamadas de dibujo. **Prueba:** `escena-peso.spec.ts`: 84 llamadas con 300 objetos y 30 agentes andando.
- [x] Hechas en código, o con modelos y texturas CC0 de Poly Haven, Kenney o Quaternius, unificados de escala y material. Cada fichero, en `assets/manifest.json` con origen, licencia y huella. **Prueba:** `pnpm licenses:check`, y `escena-catalogo.spec.ts` comprueba que no se pide nada fuera. Las piezas son código; de Poly Haven, seis texturas.
- [x] Pantallas, flexos y lámparas se encienden de noche. **Prueba:** `pieces.test.ts` y `lamps.test.ts`, «at night»; captura `escena-cerca-luz-y-figuras-noche.png`.
- [x] Vista previa pequeña de cada pieza para la paleta del editor. **Prueba:** `escena-catalogo.spec.ts` y `preview.test.ts`; capturas `escena-lista-claro.png` y `-oscuro.png`.
- [x] Capturas de `/lab` de día, de noche y en los dos temas, miradas y corregidas antes de entregar. **Prueba:** `CAPTURAS=1 pnpm e2e escena-capturas`, miradas el 31/12/2026. Corregido: el flexo alumbraba el suelo a través de su mesa, y en oscuro las patas negras no se veían en la lista.

## Medido

El 31/12/2026 en este equipo (i5-13420H, Intel UHD), con otros trabajos en marcha. `MEDIR=1 pnpm e2e escena-medidas`.

- 300 objetos y 30 agentes andando, a 1440 × 900: **59,8 fps**, y `main` sin estas piezas, 59,6. A 1920 × 1080, 54,8 frente a 57,0. Es la mediana de cuatro veces cada una, por turnos y con los dos servidores abiertos a la vez. Una página vacía da 59.
- **El objetivo del encargo, 60 fps, se cumple a 1440 × 900 y no a 1920 × 1080.** Queda para la 702. Al doble de densidad no se ha repetido la medida.
- Una medida anterior daba 27 fps, con otros trabajos en marcha y quizá con el portátil en reposo. Midiendo por turnos no se repite.
- En reposo, 0 fotogramas en 10 s.
- Brisa Norte gasta 193 llamadas con menos objetos: tiene más piezas distintas, y cada una cuesta las suyas. El tope de 120 se cumple en la escena de carga, no en cualquier oficina.
- Primera carga de la escena: 2,35 MB; comprimida, 1,24 MB.

## Fuera de alcance

Editor. Piezas de escaleras, ascensores y baños.

## Riesgos

- Mezclar modelos de varias fuentes se nota. Si un modelo no encaja, se hace en código.
- El peso total de la escena no puede pasar de 8 MB: texturas compartidas entre piezas. Las maderas son de 1024 px; las demás, de 512.
