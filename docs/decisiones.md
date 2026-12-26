# Decisiones pequeñas

Lo que decide el orquestador sin preguntar, porque se puede deshacer. Lo caro de deshacer va en `docs/adrs`.

## Fase 0 · 26/12/2026

**Infraestructura sin Docker.** En este equipo no hay Docker, y pide permisos de administrador y buena parte de la memoria. `pnpm infra:up` usa `infra/compose.yaml` si Docker está en marcha y, si no, arranca Postgres 17 y Mailpit nativos en `.infra/`. Los binarios nativos no traen pgvector; no hace falta mientras la búsqueda sea la de texto.

**Los programas que faltaban, en la carpeta del usuario.** Node 24, pnpm, uv y ffmpeg están en `~/.local`, con su huella comprobada, sin administrador y sin tocar el PATH. Para quitarlos basta con borrar esos ficheros.

**Paquetes con el nombre `@office/*`.** Para que nadie piense que comparten código con Parlix, el chat.

**Migraciones en SQL escrito a mano.** RLS, papeles y funciones no salen bien de un generador. Drizzle se usa solo para consultar, y una prueba compara sus tablas con las de verdad.

**El servidor no se compila.** Node 24 ejecuta TypeScript directamente.

**Papel `all`.** Además de `api` y `worker`, un modo que hace los dos en un proceso, para desarrollar con menos memoria.

**«Va lento» y «parado» acompañan al estado, no lo sustituyen.** R4 pide siete estados. Un agente parado con el botón (R26) puede estar en cualquiera de ellos, y al reanudarlo hay que saber en cuál.

**Nadie puede estar en la planta sin existir en la empresa.** Se comprueba al guardar. Al recuperar una versión antigua, quien ya no está se queda fuera y la nota lo dice. Al borrar una ficha, sale de la planta en la misma transacción.

**Un envío dudoso no se repite solo.** Si el proceso muere entre enviar y apuntarlo, lo resuelve una persona (ADR 003). Es la lectura prudente de «un reinicio no envía dos veces».

**El correo real no se activa con una variable.** El puerto de correo solo conecta con este ordenador. Quitar ese límite es un cambio de código, con permiso.

**Turnos para lo pesado.** `pnpm verify` y `pnpm e2e` hacen cola entre todos los worktrees. Con 8 GB, dos navegadores a la vez tiran el equipo.

**Tres carriles escribiendo, como dice el encargo.** El máximo de 15 agentes se entiende como techo contando revisores. Con esta memoria, más de tres irían más lentos, no más rápidos.

**Los carriles no tienen acceso a los conectores de la cuenta.** Solo a ficheros, terminal y web. No necesitan ni correo ni otros servicios.

**Sin PR por ahora.** `gh` no está instalado y abrir PR necesita una sesión de GitHub. Las ramas se revisan en local con el revisor, entran en `main` con squash y se suben. Con `gh auth login` pasarían a ser PR.

**Autor de los commits.** `AlmanInDaHouse` con la dirección anónima de GitHub, solo en este repositorio.

**Una sola tipografía, Archivo.** Variable y con licencia abierta, alojada con la web. Se usa la 5.3.1: la 6.0.0 salió un día antes de elegirla.
