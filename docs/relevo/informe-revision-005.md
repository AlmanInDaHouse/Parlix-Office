# Revisión de la spec 005, primer tramo (`3faa6af`) · primera ronda · 27/12/2026

**No entra.** Falla la privacidad. La planta, los modelos, la red y los cortes aguantan. Las rutas son de `services/scan/src/office_scan/`.

## Bloqueantes

1. **El escaneo puede guardar los originales sin que falle ninguna prueba** (`pipeline.py:21`). Con `gather(job, [])` pasan las 258. También con `all_detectors()` vacía, con el umbral de caras o de letras a 0,99, o sin el repaso (`pipeline.py:39`). La prueba del criterio usa detectores inventados sobre tres imágenes; ni las pesadas ejecutan los de verdad.
2. **Queda contenido legible en disco cuando el repaso no llega, y nadie lo dice.** El difuminado son dos pasadas y la segunda (paso 4) necesita la cámara.
   - Si falla la cámara (`cli.py:124`): `uv run office-scan "<rev005>/videos/falla-la-camara.mp4" --salida work/dif/falla-la-camara` responde «No se ha podido seguir la cámara» y deja los fotogramas; en `fotogramas/000000.jpg` se lee «oferta de factura». Abandonar antes del paso 4 deja lo mismo (leído en el código).
   - Aunque acabe bien (`everywhere.py:126`): el repaso se salta los fotogramas sin situar, 29 de 639 en el corto. El aviso solo salta por encima del 10 % (`result.py:62`). En 4 de los 29 se ve más de media pizarra; en `003375.jpg`, entera.
   - Salida posible: ningún paso posterior usa esos 29, se pueden borrar. Si el escaneo falla, borrar los fotogramas o decir dónde están.

El 99,3 % suma píxeles. En la oficina entera, tras la primera pasada, está tapado el 95,6 % de los píxeles de cara, pero 5 de las 6 caras salen con más de la mitad a la vista en algún fotograma. Donde llega, el repaso funciona.

## `pycolmap` 4.2.1

LSD, CGAL y SiftGPU no están dentro. Lo GPL es SuiteSparse, y se ejecuta en el procesador al colocar las cámaras; no se apaga sin recompilar. La GPL permite el uso comercial y obliga si se distribuye. Sin confirmar de dónde sale el SIFT de procesador.

## No bloqueantes

1. `turbo.json:20` (de `main`): la caché de `scan:check` no mira `models.lock.json`. → LO ARREGLA EL ORQUESTADOR.
2. Git no ignora los fotogramas si `--salida` apunta fuera de `services/scan/work` o `data`.
3. `colmap/base.db` conserva puntos de zonas que solo tapó el repaso (4,8 % en la cocina).
4. El aviso del resultado (`result.py:67`) es una frase fija, sin cifra ni ubicación. Nada borra la carpeta al acabar.
5. El veto se salta escribiendo el id de otra forma en el lock (`depth-anything/DA3_LARGE`, `facebook//map-anything`).
6. `office-scan modelos` dice «Modelos listos» con un fichero estropeado (`models.py:103`), acaba en un volcado sin red y baja DA3-BASE, que no se usa.
7. Con acentos en la ruta del proyecto, el modelo de caras no abre (`detectors.py:28`). Se para, no sigue sin él.
8. Volcado de Python con un vídeo solo con sonido (`frames.py:73`) y con uno de 4 s sin profundidad fiable (`survey.py:109`).
9. Con una sola pared, error de numpy en inglés (`plan.py:220`). Vídeo vacío o cortado: el de ffprobe, sin decir qué hacer (`frames.py:71`).
10. `rfc3987` (GPLv3+) entra por `jsonschema[format]`; `jsonschema[format-nongpl]` lo evita.
11. De 11,5 m de huecos verdaderos, 6,2 salen tapiados. Lo refleja `doorsFound` (0,17), pero no `wallsWithin25cm`.
12. El vídeo sintético es más fácil que uno real: paredes justo en la rejilla, sin personas, focal casi igual a la de partida y constantes ajustadas sobre el mismo vídeo que se puntúa.
13. El vídeo corto tarda unos 28 min con otros carriles trabajando.
14. Ninguna prueba nota que falte el aviso del difuminado, otro vídeo con el mismo nombre, un proceso hijo que sigue vivo, la precisión publicada como acierto o COLMAP sin máscara.

## Comprobado

258 pruebas pasan, 5 pesadas apartadas. Paredes: 78,6 % a menos de 25 cm con su regla, 77,5 % con la del revisor; de lo que la cámara tuvo delante al menos 1 s, 89,6 %. La respuesta exacta no se cuela. Cero conexiones en 27 min. Modelos: rechaza vetados y cambiados; las cinco fichas oficiales coinciden. 36 muertes a propósito sin restos. Vídeos de 2 s, sin sonido, girado, HEVC HDR, VP9 y 4K, bien.

## No comprobado

Un vídeo real, la oficina entera, un vídeo mayor que la memoria (pico 1,16 GB), el porcentaje final del corto completo, la red cortada de verdad, dos escaneos en la misma carpeta y cuánto varía el 78,6 %.
