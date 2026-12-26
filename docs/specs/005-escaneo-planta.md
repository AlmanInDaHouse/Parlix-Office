# 005 · Del vídeo a la planta

Carril: escaneo · Cubre R22 · ADR 012

## Qué

El primer tramo de `services/scan`: de un vídeo a un borrador `scan-result/1` con paredes, puertas, ventanas y muebles, medido contra una respuesta exacta. Se usa desde la línea de órdenes: `uv run office-scan <vídeo> --medida puerta=0.90 --salida <carpeta>`.

## Este ordenador

Intel UHD 630 sin CUDA, 4 núcleos y 8 GB de RAM con unos 2,5 libres. Lo primero es medir qué cabe: tiempo y memoria de cada paso con cada modelo. Los modelos grandes seguramente no caben. Eso no se esconde: se propone con datos.

## Criterios

- [ ] **Vídeo sintético** de Brisa Norte, generado desde su planta, con paredes y muebles con textura, movimiento de una persona que graba con el móvil, y la respuesta exacta al lado. Se regenera con una orden; el vídeo no va a git.
- [ ] **Fotogramas**: ffmpeg y descarte por nitidez y por repetición. Se cuenta cuántos se usan y cuántos no.
- [ ] **Difuminado** de caras, pantallas y papeles antes de guardar nada. Se guarda solo lo difuminado, y una prueba comprueba que no queda el original en la carpeta de trabajo.
- [ ] **Cámara y puntos en metros**, con el método que quepa. `pycolmap` en CPU es la referencia mínima. La escala se corrige con la medida real que da la persona.
- [ ] **Planta**: suelo, paredes en ángulo recto, huecos y paso a la rejilla de 0,5 m. Sale un `office-plan/1` que valida, con `source: "scan"` y `confidence` en cada elemento.
- [ ] **Muebles**: detección en los fotogramas, cruce con la nube, agrupación y pieza más parecida de `packages/scene/catalog.json` en tipo y tamaño.
- [ ] **Métricas** de `scan-result/1` contra la respuesta exacta: paredes a menos de 25 cm, puertas, mesas y sillas. Se publica el número que salga.
- [ ] `models.lock.json` con id, revisión y licencia leída en la ficha oficial. El código se niega a cargar otro modelo, y hay una prueba con uno vetado.
- [ ] Los pasos se reanudan: si se corta, no empieza de cero.
- [ ] `pnpm scan:check` sigue tardando segundos y no necesita modelos: lo pesado va con una marca aparte.

## Fuera de alcance

Vista real (R23), servicio HTTP y pantalla de subida: van en la fase 5. Vídeos reales, hasta que Manuel grabe.

## Riesgos

- Paredes lisas y sin textura: COLMAP pierde el hilo. El vídeo sintético tiene que tener también tramos así, o mediría de más.
- La memoria. Se procesa por trozos y con imágenes pequeñas, y se dice cuánto se pierde.
