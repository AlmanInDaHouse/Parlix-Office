# 012 · Del vídeo salen dos capas con las mismas coordenadas

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 10

## Contexto

Una malla de fotogrametría o una nube de manchas no sabe qué es una mesa.

## Decisión

- Planta (`office-plan/1`): paredes, puertas y muebles como piezas del catálogo. Es con lo que se trabaja.
- Vista real: gaussian splatting, para ver el sitio tal cual. Solo la ve quien administra.
- Caras, pantallas y papeles se difuminan antes de nada, y solo se guarda lo difuminado.
- Todo se procesa en local. Si no cabe en la máquina, se dan opciones; no se sube nada.
- Solo modelos de uso comercial, fijados en `models.lock.json` con su licencia leída en la ficha oficial. Vetados: SpatialLM, `facebook/map-anything` sin apache, DA3 Large y Giant, YOLO con AGPL y el código original de gaussian splatting de Inria.
- Vara de medir con nuestra oficina: 80 % de las paredes a menos de 25 cm, 70 % de las mesas en su sitio y menos de 10 minutos de corrección.

## Consecuencias

- El resultado es siempre un borrador que se corrige en el editor, con lo dudoso marcado.
- Se mide primero con un vídeo sintético, del que se sabe la respuesta exacta.
- Este ordenador no tiene gráfica con CUDA. Qué cabe y qué no se mide, y se cuenta en `docs/ESTADO.md`.
