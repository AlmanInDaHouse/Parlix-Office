# 304 · Repetición y ficha de transparencia

Carril: agentes · Cubre R8 y la sección 12 · Necesita 303

## Qué

Las rutas `getReplayStart` y `getTransparencySheet`.

**Por decidir antes de empezar:** si los eventos pasados dicen la hora o solo el día y el orden. Con la hora se saca cuánto tardó una persona en contestar. La propuesta, en `docs/relevo/avisos-301.md`.

## Criterios

- [ ] La repetición de un tramo o de una tarea empieza en el estado exacto de ese momento. Se comprueba contra fotos guardadas en diez momentos al azar.
- [ ] Sale de los eventos, no de una copia del estado. Con 100.000 eventos responde en menos de medio segundo.
- [ ] Usa la planta que se veía entonces. Quien ya no existe no aparece.
- [ ] Respeta los permisos de hoy: sin `work.read`, movimiento sin textos. El estado de partida se recorta igual que la foto de la oficina, y lo que un agente mostraba cuando estaba en otro departamento no lo lee el de ahora.
- [ ] La ficha de transparencia dice qué agentes hay, qué leen, qué hacen solos, qué preguntan antes, con qué reglas traspasan y qué no hacen nunca. Sale de la configuración real, y una prueba la compara con lo que decide la puerta.
- [ ] No dice nada sobre leyes ni da por resuelta la parte legal.
- [ ] La puede ver cualquiera de la empresa.
