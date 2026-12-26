# 014 · La privacidad es un límite del diseño, no un aviso

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 12

## Decisión

- Los agentes no evalúan, puntúan ni vigilan a empleados, no reparten según su comportamiento y no deducen emociones. No existe ninguna métrica por persona.
- Un traspaso se decide por responsabilidad declarada. El contrato `handoff/1` no admite otro motivo.
- La ficha no admite salud, bajas, valoraciones ni vida personal: texto corto y un filtro que avisa antes de guardar.
- Ningún agente habla ni firma como una persona real.
- Los agentes leen la planta, nunca el vídeo ni la vista real.
- El vídeo original se borra al aceptar la planta o a los 7 días.
- Se puede exportar una ficha de transparencia: qué agentes hay, qué leen, qué pueden hacer y con qué reglas traspasan.
- Los datos reales no van nunca a git.

## Consecuencias

- La tabla `person` no tiene columnas de rendimiento, actividad ni ánimo, y no las tendrá.
- El inventario no guarda qué hace cada persona con su equipo.
- El filtro de la ficha es una ayuda, no una garantía: busca palabras y se le escapan cosas.
- La parte legal con clientes no está resuelta y ningún texto debe darla por hecha.
