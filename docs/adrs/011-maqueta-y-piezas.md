# 011 · Aspecto de maqueta de arquitectura, con piezas CC0 en el repo

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 9

## Decisión

- La oficina parece la maqueta de un estudio de arquitectura: PBR, sol suave, sombras difusas, oclusión ambiental y materiales que se distinguen. Ni dibujo animado ni pixel-art.
- Cámara ortográfica a 45° con 30–35° de elevación, y paso continuo a la vista desde arriba.
- Las personas son figuras estilizadas. Nunca retratos, ni caras sacadas de fotos.
- Las piezas son CC0 (Poly Haven, Kenney, Quaternius) o hechas en código. Viven en `assets/`, y `assets/manifest.json` guarda origen, licencia y huella.
- Cada estado lleva color, icono y texto. Nunca solo color.

## Consecuencias

- `pnpm licenses:check` falla si hay un fichero en `assets/` sin declarar.
- No se usan los entornos predefinidos de drei: se descargan de un CDN.
- La primera carga de la escena se queda por debajo de 8 MB, así que las texturas van pequeñas y las piezas se instancian.
