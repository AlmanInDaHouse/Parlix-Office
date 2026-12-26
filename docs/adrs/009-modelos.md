# 009 · Modelos por OpenRouter, sin retención y con topes

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 8

## Decisión

- Los modelos se eligen por papel (orquestador, trabajador, revisor) en un fichero de configuración.
- Todas las llamadas van por OpenRouter con `zdr` y `data_collection: "deny"`.
- La elección sale de una eval pequeña, con herramientas y en español, y se enseña con su precio.
- Topes por defecto: 0,25 $ por tarea y 2 $ al día en total. Al llegar, la tarea se aparca y avisa.
- Sin clave se usa el modelo simulado, y la pantalla lo dice.

## Consecuencias

- Al modelo solo van datos de ejemplo. Usar datos reales necesita el permiso de Manuel.
- `pnpm verify` nunca llama a un modelo real; `pnpm evals` sí, y gasta.
- Exigir retención cero deja fuera a algunos proveedores: el catálogo se filtra antes de comparar.
