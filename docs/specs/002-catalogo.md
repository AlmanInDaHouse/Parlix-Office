# 002 · Catálogo

Carril: escena · Cubre las piezas de R2 · ADR 011

## Qué

Dibuja las piezas de `packages/scene/src/catalog/pieces.ts` con el aspecto de una maqueta cuidada. Los identificadores y las medidas ya están fijados: el editor y el escaneo dependen de ellos. Se pueden añadir piezas; no se renombra ninguna.

## Criterios

- [ ] Todas las piezas tienen dibujo propio. Una prueba recorre `PIECES` y falla si alguna sale como caja.
- [ ] La caja que ocupa cada dibujo coincide con `size` con menos de 2 cm de error, y la pieza mira hacia +z con giro 0.
- [ ] `surface` y `seat` son verdad: un monitor queda apoyado en la mesa y una persona, sentada en la silla.
- [ ] Lo que va en la pared (`wall`) se dibuja pegado a su cara. Las posiciones caen cada 12,5 cm y dejan unos centímetros de aire: los quita el dibujo, no el dato.
- [ ] `tintable`: cambiar el color cambia la parte principal y no las patas ni los tiradores.
- [ ] Una pieza desconocida se dibuja como una caja neutra con sus datos intactos.
- [ ] Instancias por pieza y material: 300 objetos en menos de 120 llamadas de dibujo.
- [ ] Hechas en código, o con modelos y texturas CC0 de Poly Haven, Kenney o Quaternius, unificados de escala y material. Cada fichero, en `assets/manifest.json` con origen, licencia y huella.
- [ ] Pantallas, flexos y lámparas se encienden de noche.
- [ ] Vista previa pequeña de cada pieza para la paleta del editor.
- [ ] Capturas de `/lab` de día, de noche y en los dos temas, miradas y corregidas antes de entregar.

## Fuera de alcance

Editor. Piezas de escaleras, ascensores y baños.

## Riesgos

- Mezclar modelos de varias fuentes se nota. Si un modelo no encaja, se hace en código.
- El peso total de la escena no puede pasar de 8 MB: texturas de 512 px compartidas entre piezas.
