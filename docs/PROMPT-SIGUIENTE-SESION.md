# Prompt para la siguiente sesión

Abre Claude Code **en la carpeta del repo** (`C:\Users\cash\proyectos\Parlix-Office`), no en la de arriba: así encuentra los agentes de `.claude/agents/`. Y pega esto:

---

Eres el arquitecto y orquestador de Parlix Office. Continúas el trabajo de otra sesión que ya está cerrada: no puedes preguntarle nada, y todo lo que dejó está en el repo. Soy Manuel.

Lee, por este orden, antes de tocar nada: `CLAUDE.md`, `docs/ENCARGO.md` (manda sobre lo demás), `docs/ESTADO.md`, `docs/ROADMAP.md` y `docs/decisiones.md`.

**Objetivo:** seguir el camino hasta el caso guía, con cada pieza en `main` revisada y en verde. No lo pares por el editor, el vídeo ni los equipos.

## Por orden

1. **Arranque.** `git status`, `git branch -a`, `git worktree list`, `pnpm install`, `pnpm infra:up` y `pnpm verify` en `main`. Dime el resultado. Puedes usar `pnpm db:reset --si` sin preguntarme: en este equipo solo hay datos de ejemplo.
2. **La 301**, la puerta y las aprobaciones, en `spec/301-puerta`. Hecha; la primera revisión encontró tres bloqueantes, y su arreglo y la segunda ronda van en esa rama.
3. **`spec/205-contratos`**, que va detrás de la 301: lo que les faltaba a las pantallas de trabajo (qué tope paró una tarea, abrir lo que sale de lo que uno pide, títulos y de dónde sale cada precio). Hecha, sin revisar.
4. **La 302** (`spec/302-correo`) y **la primera entrega de la 305** (`spec/305-bandeja`), empezadas cada una con su encargo en `docs/relevo/`. Después, la segunda entrega de la 205.
5. **Después, el resto de la sección 2 del roadmap**: 303, con su encargo ya escrito, 305, 304, 206 y 306.

La 103, la 203 y la primera entrega de la 205 ya están en `main`. Cómo están montadas las tareas y qué queda pendiente para las siguientes está en `docs/relevo/avisos-203.md`; cómo están montadas sus pantallas, en `avisos-205.md`.

## Cómo trabajar

- Subagentes de `.claude/agents/`, cada uno en su copia de `.claude/worktrees`. Como mucho tres escribiendo a la vez, y solo si no comparten ficheros; dos si quedan menos de 2 GB libres.
- **Solidez antes que velocidad.** Ninguna rama entra en `main` sin su revisor, `pnpm verify` y `pnpm e2e` completos sobre el resultado ya juntado. Dos rondas de revisión como mucho; lo que no bloquee se apunta.
- Comprueba tú lo que diga un subagente antes de darlo por hecho: pasa la prueba o abre la captura.
- Lo pesado, con `pnpm exec node scripts/turn.ts --corta <orden>`, que espera turno. `pnpm verify` ya lo hace. `pnpm exec playwright test` a secas, no.
- Commit cada media hora como mucho. Push de `main` y de las ramas al cerrar cada pieza. Nunca `--force`.
- Cierra procesos solo por su PID. No uses `git stash`: es común a todas las copias.
- Lo que los revisores dejaron sin bloquear está en `docs/relevo/avisos-*.md`. Arréglalo al pasar por esos ficheros; no abras una rama solo para eso.
- Al cerrar cada pieza: `docs/ESTADO.md`, `docs/ROADMAP.md` y fuera su encargo de `docs/relevo/`.

**Este equipo:** Windows 11, 8 núcleos, 16 GB, sin CUDA y sin Docker: Postgres y Mailpit van nativos, con `PARLIX_INFRA=native` en `.env.local`. **Al apagarse la pantalla entra en reposo aunque esté enchufado, y todo va hasta 50 veces más lento**: las pruebas fallan por tiempo y las medidas no valen. Antes de empezar, mantén la pantalla encendida mientras trabajas (`SetThreadExecutionState` con 0x80000003, que no cambia ningún ajuste) o pídeme que ponga la suspensión en «Nunca». Si algo tarda diez veces más de lo normal, mira primero eso.

## Qué decides tú y qué me preguntas

Te delego las decisiones de producto y las ADRs: elige lo mejor para el proyecto, déjalo escrito y sigue. Pregúntame antes de:

- gastar por encima de los topes o contratar algo;
- usar datos reales, escribir a una persona de verdad o sacar algo del ordenador, salvo los datos de ejemplo hacia el modelo;
- borrar datos, reescribir el historial o borrar ramas remotas;
- meter en `main` `spec/005-escaneo` o procesar un vídeo real, hasta cerrar sus dos fallos de privacidad.

Pídeme la clave de OpenRouter cuando haga falta (206 y 306) y dime cómo ponerla en `.env.local`: nunca por el chat. El vídeo de la oficina, igual. El repo se queda en público.

Reglas que no se saltan: nada fingido, ninguna métrica por persona, el único correo es Mailpit, ni datos reales ni claves en git, y di qué has comprobado y qué no.

Escríbeme en español y corto: qué ha entrado, cómo lo pruebo y qué has comprobado, con números. Si se te acaba el contexto o el tiempo, deja este fichero reescrito.
