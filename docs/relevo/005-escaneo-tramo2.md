# Encargo · 005, segundo tramo

Segundo tramo de la spec 005: lo que falta para que un vídeo dé un borrador que ahorre trabajo. El primero está bien hecho y, sobre todo, bien contado. Sigue en `spec/005-escaneo`.

## Antes de empezar

1. **Arregla los dos bloqueantes del revisor**, en commits propios y con su prueba. El informe entero, en `docs/relevo/informe-revision-005.md`: léelo. Las paredes, los modelos, la red y los cortes aguantaron; falló la privacidad.
   - **Que alguna prueba note que se guardan los originales.** Hoy se puede quitar el difuminado (`gather(job, [])`), vaciar los detectores, subir un umbral a 0,99 o saltarse el repaso, y pasan las 258. Hace falta una prueba con los detectores de verdad sobre unos pocos fotogramas con cara, pantalla y papel legibles, y otra de que nada llega al disco sin pasar por el difuminado. Que la rápida corra en `verify`; si con los modelos no cabe, que en `verify` falle al menos quitar el paso, vaciar la lista o cambiar los umbrales.
   - **Que no quede nada legible en disco cuando el repaso no llega.** Si falla la cámara, o se abandona antes del paso 4, se borran los fotogramas. Los que no se pudieron situar no los usa nadie: se borran también. El aviso del resultado dice cuántos, no una frase fija.
   - De los no bloqueantes, ahora: que el veto no se salte escribiendo el id de otra forma (5), `office-scan modelos` con un fichero estropeado o sin red (6), los volcados de Python (8 y 9), `jsonschema[format-nongpl]` en lugar de `[format]` (10) y las pruebas que faltan (14). El 1 ya lo he arreglado yo en `main`. Los demás, apúntalos en la spec.
2. Junta `main`, una sola vez. Trae `ScanAccuracy` con `null` en cada campo: mesas y sillas son `null` mientras no se busquen, no 0. Y dos formatos nuevos, `scan-order/1` y `scan-report/1`, que usará el servicio (spec 501): añádelos a `contracts.py`.
3. La guía de grabación pide ya siempre la puerta y el techo, y cruzar todas las puertas. Que el vídeo sintético la siga: también las notas de colores en las mamparas y las hojas en las paredes lisas. Mide con ellas y sin ellas, y di cuánto cambian.

## Qué hacer, por este orden

**1. Que no quede nada sin tapar.** Es lo único que impide usar un vídeo de verdad. De las caras, pantallas y papeles que se pueden leer en el vídeo sintético, ni uno. Ideas: lo que se ve en un fotograma se tapa también en los de al lado; lo que varias cámaras sitúan en el mismo sitio se tapa en todas; en la duda, se tapa. Di cuánto se pierde en paredes y cámara por tapar de más. Si algo no llega a cero, di qué es y qué se propone.

**2. La oficina entera, de punta a punta**, con lo que ya tienes. Por turnos de diez minutos como mucho. Los números que salgan, buenos o malos.

**3. Una segunda oficina que no hayas usado para ajustar.** Con `arrangeOffice` de `packages/contracts` sale una planta amueblada para cualquier empresa: genera una con otros departamentos y otra forma, grábala y mídela sin tocar nada. Los números de verdad son los de esa. Ajusta con Brisa Norte; mide con las dos.

**4. Puertas y ventanas.** Una puerta cruzada se conoce por el recorrido; una que no, por el hueco. Con cámara y distancias perfectas salían 5 de 6: di por qué no la sexta.

**5. Muebles.** Primero mide lo que ya tienes: YOLOX conoce silla, sofá, mesa, planta, pantalla, portátil y nevera, y ya está en `models.lock.json`. Después, si hace falta, Grounding DINO, que pide el encargo. Su licencia es la que dan sus autores en la ficha oficial: léela y fíjala. Si la ficha dice que los pesos no son para uso comercial, no entra. No hace falta pasar todos los fotogramas: elige los que ven cada zona desde sitios distintos. De ahí, cruce con la nube, agrupación y pieza del catálogo más parecida en tipo y tamaño. La vara: 70 % de las mesas en su sitio.

## Lo que no puede pasar

- Que la respuesta exacta llegue al escaneo por ningún lado. Solo la lee la medición, al final.
- Un número que mejora porque se cuenta de otra manera. Si cambias cómo se mide, da los dos.
- El difuminado contado solo en píxeles. Da también cuántas caras, pantallas y papeles quedan legibles en algún fotograma, uno a uno: 5 de las 6 caras de la oficina entera salían con más de la mitad a la vista, con un 95,6 % de píxeles tapados.
- Subir algo a la nube, o un modelo sin su línea en `models.lock.json`.

## Cómo se comprueba

- `pnpm verify` en verde y las pesadas aparte, por turnos.
- Una tabla con Brisa Norte, la oficina corta y la segunda oficina: paredes por tipo, puertas, ventanas, mesas, sillas, cámara, tiempo y memoria.
- Abre tú los dibujos antes de darlos por buenos.

Para e informa al acabar el punto 3, y otra vez al final. Quince líneas como mucho cada vez.
