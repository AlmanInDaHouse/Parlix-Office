# Encargo del revisor · 004, segunda entrega

Revisa la segunda entrega de la spec 004 (`docs/specs/004-interfaz.md`): el inspector, la lista y el organigrama. Está en la rama local `spec/004-lista`, en la punta de `spec/004-lista`. Lo tuyo es `git diff main...spec/004-lista`. Colócate ahí con `git switch --detach spec/004-lista`, `pnpm install --prefer-offline`, `pnpm worktree:env` y `pnpm db:reset --si`. Primera ronda de dos como mucho.

Lee antes `docs/ENCARGO.md` (secciones 3, 9 y 12), `docs/direccion-visual.md`, «Quién ve qué» en `docs/arquitectura.md`. El carril no dejó informe: la sesión se cortó.

R9 es obligatoria: quien no puede usar el 3D tiene que poder trabajar igual. Por orden:

1. **Sin ratón y sin ver la escena.** Haz tú el recorrido entero con el teclado: lista, filtros, abrir a un agente, «Ver en la oficina», cerrar, organigrama. ¿Se pierde el teclado en algún sitio? ¿Lo que se anuncia dice lo que pide a alguien, y calla lo demás? Con 30 agentes que cambian a la vez, ¿se puede seguir?
2. **La lista, la escena y el inspector dicen siempre lo mismo.** Cambia cosas en la base de datos con las tres a la vista, corta la conexión, recupérala, deja la ventana dormida.
3. **La sección 12.** De una persona se dice dónde está su mesa, nunca si está. Busca cualquier cosa que la mida, la ordene o deje deducirlo: órdenes, contadores, tiempos, textos, lo que llega por la red aunque no se pinte.
4. **Las direcciones.** `?ver=` con algo que no existe, que se borra mientras se mira, de otra empresa, con caracteres raros; filtros imposibles; atrás, adelante y recargar; dos ventanas a la vez.
5. **Cada papel.** Propietaria, responsable, empleada y auditora. ¿Alguien ve lo que no le toca, o un botón que no puede usar?
6. **Lo que se ve.** 390 × 844, 390 × 500 y escritorio, claro y oscuro, letra al 200 %, nombres larguísimos, cero agentes, 30 agentes y 60 personas. Con capturas. ¿Parece de este producto o una plantilla?
7. **Lo fingido.** Datos de relleno, botones que no hacen nada, y `Pending` que prometen una fase que no es.
8. **Las pruebas.** Rompe a propósito diez cosas que importen y di de cuáles no se entera nadie.

`pnpm verify` y las pruebas de navegador del carril están en verde según él: no las repitas enteras. Mira además que no toca lo que no es suyo.

Guarda tus guiones y capturas en tu carpeta temporal.

El equipo tiene 8 GB para todos y va muy justo: lo pesado (un navegador lo es), siempre con `pnpm exec node scripts/turn.ts --corta <orden>`, que espera turno, en tandas de ocho minutos como mucho. Cierra solo los procesos que hayas arrancado tú, por su PID.

Informe corto: veredicto, bloqueantes con fichero, línea y cómo se reproducen, avisos en una línea por orden de importancia, y qué no has comprobado.
