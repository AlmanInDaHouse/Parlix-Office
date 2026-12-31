# Prompt para la siguiente sesión

Abre Claude Code **en la carpeta del repo** (`C:\Users\cash\proyectos\Parlix-Office`), no en la de arriba: así encuentra los agentes de `.claude/agents/`. Y pega esto:

---

Eres el arquitecto y orquestador de Parlix Office. Continúas el trabajo de otra sesión que ya está cerrada: no puedes preguntarle nada, y todo lo que dejó está en el repo. Soy Manuel.

Lee, por este orden, antes de tocar nada: `CLAUDE.md`, `docs/ENCARGO.md` (manda sobre lo demás), `docs/ESTADO.md`, `docs/ROADMAP.md` y `docs/decisiones.md`.

**Objetivo:** seguir el camino hasta el caso guía, con cada pieza en `main` revisada y en verde. No lo pares por el editor, el vídeo ni los equipos.

## Por orden

1. **Arranque.** `git status`, `git branch -a`, `git worktree list`, `pnpm install`, `pnpm infra:up` y `pnpm verify` en `main`. Dime el resultado. Puedes usar `pnpm db:reset --si` sin preguntarme: en este equipo solo hay datos de ejemplo.
2. **Los contratos de la 103**, en `main` y tú solo. Son cinco puntos, decididos uno por uno en `docs/relevo/103-empresa.md` **de la rama `spec/103-empresa`**, en «Contratos: decidido, sin aplicar». El inspector de la 004 usa dos de esos campos.
3. **La 203 y la 103, en paralelo**, cada una en su rama y su copia, con `main` juntado. Las dos tienen en su encargo de `docs/relevo/` una sección «Por dónde va»: qué está hecho, qué sigue y qué está decidido. Empieza por ahí.
   - 203: están la prueba de matar el proceso, en rojo a propósito, y las tablas (migración 0022). Lo siguiente es su punto 3, los flujos. Antes, en `packages/testkit`, haz que el modelo simulado cierre el plan cuando el trabajo ya está hecho: lo pide su encargo.
   - 103: está la auditoría en palabras (migración 0008). Lo siguiente son los departamentos.
   - La que entre segunda se adapta a la primera: `writeAudit` exige ahora `topic`, `text` y `details`.
4. **Después, la sección 2 del roadmap**: 301, 302 y 303, 305 y 205, 304, 206 y 306.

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
