# 001 · Escena

Carril: escena · Cubre R1, R4, R5 y la selección de R6 · ADR 005 y 011

## Qué

La oficina como maqueta viva: cámara, luz, materiales, paredes, personas, agentes, movimiento y estados. Implementa entero `OfficeSceneProps` (`packages/scene/src/types.ts`) y monta el laboratorio `/lab`.

## Criterios

**Cámara (R1)**

- [ ] Ortográfica a 45° con 30–35° de elevación. El paso a la vista desde arriba es continuo, de unos 600 ms, y se puede interrumpir.
- [ ] Desplazar arrastrando, zoom hacia el cursor con la rueda, pellizco con dos dedos, y flechas y +/− con el teclado. Tiene límites: no se puede perder la oficina de vista.
- [ ] `focus` lleva la cámara hasta lo que se pide.

**Aspecto**

- [ ] Apoyada en el tapete de `docs/direccion-visual.md`, en claro y en oscuro.
- [ ] PBR con sol suave, sombras difusas, oclusión ambiental y luz de entorno alojada en el repo. Madera, cristal, metal y tela se distinguen sin leer el nombre.
- [ ] `hour` cambia sol y color; de noche se encienden lámparas y pantallas.
- [ ] Paredes a media altura; las que quedan delante, más bajas o transparentes, según hacia dónde mire la cámara. Puertas y ventanas se reconocen.

**Personas y agentes (R4)**

- [ ] Las personas usan `Avatar` y tienen proporciones humanas. Los agentes se distinguen de ellas a primera vista, sin leer.
- [ ] Se sientan, teclean, andan y se quedan de pie hablando. En reposo casi no se mueven.
- [ ] Los siete estados, «va lento» y «parado por una persona» se leen con color, icono y bocadillo, con la cámara en su posición inicial.

**Movimiento (R5)**

- [ ] `place` decide dónde está cada agente. Camina por pasillos y puertas; nunca atraviesa paredes ni muebles. `findPath` es una función pura con pruebas, incluida la de «no hay camino».
- [ ] `signals` dibuja una señal de una mesa a otra, una sola vez por `id`.
- [ ] Con `reducedMotion` nada se desplaza.

**Selección (R6)**

- [ ] Pulsar un agente, persona, equipo, sala u objeto llama a `onSelect`; lo seleccionado se ve marcado en los dos temas. Arrastrar no cuenta como pulsar.

**Rendimiento**

- [ ] Sin cambios no se dibuja ningún fotograma: una prueba lo cuenta.
- [ ] Medido en este equipo con 30 agentes y 300 objetos, en movimiento. Se escribe el número que salga; el objetivo es 60 fps.
- [ ] La primera carga de la escena, con sus texturas, pesa menos de 8 MB. Lo comprueba un test sobre el build.

**Laboratorio**

- [ ] `/lab`: Brisa Norte, todas las piezas del catálogo, todos los estados, hora, tema, reducir movimiento y contador de fps.

## Fuera de alcance

Dibujo fino de los muebles (002): aquí basta una caja con sus medidas y su material. Editor (003). Vista real. Controles de repetición.

## Riesgos

- La gráfica es una Intel UHD 630. Si la oclusión ambiental o las sombras no caben, hay niveles de calidad y se dice.
- `frameloop="demand"` con animaciones: el reposo no puede dejar el bucle encendido para siempre.
