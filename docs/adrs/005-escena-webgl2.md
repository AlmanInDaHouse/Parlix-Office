# 005 · La escena usa WebGL2 y Three 0.187, y se carga por partes

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, secciones 5 y 9

## Contexto

La vista real la dibuja Spark, que trabaja sobre WebGL2. Y `postprocessing` todavía no admite Three 0.188.

## Decisión

- WebGL2, no WebGPU. Three se queda en 0.187.0.
- La escena se carga aparte del resto de la web, y Spark solo al encender la vista real.
- `packages/scene` recibe datos y devuelve dibujo. No conoce la red ni la base de datos.
- Solo dibuja cuando cambia algo.

## Consecuencias

- Las listas y los formularios abren sin esperar al 3D.
- La escena se puede probar sola en `/lab`, con datos inventados.
- Antes de subir Three hay que comprobar a la vez postprocessing, drei, fiber y Spark.
