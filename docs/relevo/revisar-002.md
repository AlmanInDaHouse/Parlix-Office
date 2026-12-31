# Encargo del revisor · 002

Revisa la spec 002, el catálogo (`docs/specs/002-catalogo.md`), en la rama local `spec/002-catalogo`, en la punta de `spec/002-catalogo`. Lo tuyo es `git diff main...spec/002-catalogo`. Colócate ahí con `git switch --detach spec/002-catalogo`, `pnpm install --prefer-offline` y `pnpm worktree:env`. Primera ronda de dos como mucho.

Lee antes `docs/ENCARGO.md` (sección 9), la ADR 011. El carril no dejó informe: la sesión se cortó.

La vara la pone Manuel: «que al abrirla parezca la maqueta de un estudio de arquitectura con vida dentro», y «las capturas parecen una maqueta, no un juego». Por orden:

1. **Míralo.** Todas las piezas en `/lab`, y la oficina de ejemplo, en 390 × 844 y en escritorio, claro y oscuro, de día y de noche, desde arriba y en isométrica. Di qué canta: escala, material, proporciones, piezas que flotan, que atraviesan otra o que no se reconocen, y qué se ve de juguete. Con capturas.
2. **Lo que dicen los datos.** Medidas, hacia dónde mira cada pieza, dónde apoya y dónde se sienta la gente. Mide tú unas cuantas: el editor y el vídeo dependen de ello.
3. **Rendimiento.** 30 agentes y 300 objetos: llamadas de dibujo, triángulos, memoria y tiempo por fotograma, y que en reposo no dibuje nada. Peso de la primera carga de la escena: por debajo de 8 MB.
4. **Licencias.** Cada fichero de `assets`, en el manifiesto, con su origen y su huella. Comprueba tú tres en la ficha oficial: que son CC0 y que son esos. Que no se descargue nada de fuera al abrir la escena.
5. **Lo que se puede romper.** Una pieza desconocida, un color raro, 300 veces la misma, cambiar de tema y de hora muchas veces (¿crece la memoria?), «reducir movimiento», sin aceleración gráfica.
6. **La vista previa de cada pieza** para la paleta del editor: que se reconozca a 64 píxeles, en los dos temas, y cuánto cuesta sacarlas todas.
7. **Las pruebas.** Rompe a propósito diez cosas que importen y di de cuáles no se entera nadie.

`pnpm verify` y las pruebas de navegador del carril están en verde según él: no las repitas enteras. Mira además que no toca lo que no es suyo.

Guarda tus guiones y capturas en tu carpeta temporal.

El equipo tiene 8 GB para todos y va muy justo: lo pesado (un navegador lo es), siempre con `pnpm exec node scripts/turn.ts --corta <orden>`, que espera turno, en tandas de ocho minutos como mucho. Cierra solo los procesos que hayas arrancado tú, por su PID.

Informe corto: veredicto, bloqueantes con fichero, línea y cómo se reproducen, avisos en una línea por orden de importancia, y qué no has comprobado.
