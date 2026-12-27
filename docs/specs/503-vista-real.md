# 503 · Vista real

Carriles: escaneo (hacerla) y escena (enseñarla) · Cubre R23 · ADR 005, 012 y 014 · Necesita 005 y 501

## Qué

Del mismo vídeo, una reproducción del sitio con gaussian splatting, alineada con la planta, que se enciende con un botón.

## Criterios

- [ ] **Se entrena en este ordenador** con Brush (Apache 2.0, sin CUDA), a partir de los fotogramas ya difuminados y de las cámaras de la 005. Se escribe cuánto tarda, cuánta memoria pide y cuántas manchas salen. Si no cabe, opciones con datos; nada sube a la nube.
- [ ] Sale en `.spz` o `.sog`, con el tamaño que se pueda descargar en una red normal. Se elige midiendo los dos.
- [ ] **Encaja con la planta.** Con el vídeo sintético, las esquinas de las paredes caen a menos de 25 cm de las de la planta. Si no encaja, una persona la mueve y la gira, y se guarda.
- [ ] Se comprueba primero, con una prueba aparte, si Spark dibuja bien con cámara ortográfica. Si no, perspectiva muy cerrada y lejana, y se dice qué se nota.
- [ ] Un botón la enciende sobre la misma cámara, y se puede ver la planta encima. Al apagarla se libera la memoria. Spark no se descarga hasta que alguien pulsa.
- [ ] **Solo la ve quien tiene `realview.see`.** El fichero pasa por la API en cada descarga, no se queda en la caché del navegador y no hay dirección que valga sin permiso. Ningún agente llega a ella.
- [ ] Una prueba busca en la vista real las caras, pantallas y papeles del vídeo sintético, y no los encuentra.
- [ ] Borrar el escaneo la borra. Quien mira la oficina sin permiso no sabe si existe.
- [ ] Fotogramas por segundo en este equipo, medidos y escritos.

## Fuera de alcance

Andar por dentro en primera persona. Mezclar varias grabaciones.

## Riesgos

- Es lo más incierto del proyecto: una gráfica integrada puede tardar horas, o no poder. Se prueba con una sala antes que con la oficina.
- Las manchas emborronan lo que se grabó deprisa. La guía de grabación pesa más que cualquier ajuste.
