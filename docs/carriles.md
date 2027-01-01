# Cómo trabajan los carriles

Cada carril es un subagente con su propio worktree. Lo que está aquí vale para todos; lo propio de cada uno, en `.claude/agents/`.

## Quién toca qué

| Carril      | Puede tocar                                                                                                 | Migraciones |
| ----------- | ----------------------------------------------------------------------------------------------------------- | ----------- |
| orquestador | `packages/contracts`, `packages/testkit`, `docs`, `scripts`, raíz, `apps/web/src/api` y `apps/web/src/live` | —           |
| escena      | `packages/scene`, `assets`, `apps/web/src/office3d`                                                         | —           |
| nucleo      | `apps/server`, salvo los cinco módulos de agentes                                                           | 0002–0019   |
| agentes     | `apps/server/src/modules/{agents,work,approvals,comms,knowledge}`, `src/ports/{model,storage}.ts`, `evals`  | 0020–0039   |
| interfaz    | `apps/web`, salvo `office3d`, `api` y `live`                                                                | —           |
| escaneo     | `services/scan`                                                                                             | —           |
| revisor     | nada: solo lee                                                                                              | —           |

Cada carril añade sus pruebas de navegador en `tests/e2e/<carril>-*.spec.ts`. Si te hace falta tocar otra cosa, no la toques: pídelo en el informe. Si es una línea y sin ella no puedes seguir, hazla en un commit aparte y dilo.

## Al empezar

```
git switch -c spec/001-escena        el nombre de tu spec
pnpm install --prefer-offline
pnpm worktree:env                    puertos y base de datos propios, en .env.local
pnpm infra:status                    Postgres y Mailpit son de todos: nunca hagas infra:down
```

Lee tu spec, las ADRs que cita y la documentación de la versión instalada de cada librería que uses por primera vez (`node_modules/<paquete>`, o su web en esa versión).

## Mientras trabajas

- Pruebas en rojo antes que el código. Mira que fallan por lo que tienen que fallar.
- Este equipo tiene 8 núcleos y 16 GB para todos. `pnpm verify` y `pnpm e2e` esperan turno solos. Para cualquier otra cosa pesada (un navegador, un entrenamiento, un build): `node scripts/turn.ts <orden>`. Si tarda tres minutos o menos, `node scripts/turn.ts --corta <orden>`: pasa delante de las largas, y `pnpm verify` ya lo hace. Una larga, de diez minutos como mucho; si es más, pártela.
- Mientras programas, lanza solo lo tuyo: `pnpm --filter @office/scene test`, por ejemplo. `pnpm verify` entero, antes de cada entrega.
- De las pruebas del navegador, pasa las tuyas y las de lo que hayas cambiado: `pnpm e2e escena thread`, por ejemplo. Enteras las pasa el orquestador antes de cada merge.
- La carpeta temporal es la misma para todos los carriles. Mete lo tuyo en una subcarpeta con el nombre de tu carril.
- Cierra tus servidores cuando no los mires. No dejes procesos en marcha al acabar.
- Commits pequeños, en español, que digan qué cambia. No hagas push ni merge: lo hace el orquestador.
- Una dependencia nueva va con versión exacta en el `catalog:`, licencia permitida y al menos una semana publicada. Dilo en el informe.
- Las pantallas se miran. Capturas en 390 × 844 y en 1440 × 900, claro y oscuro, en `.capturas/`. Ábrelas y corrige antes de dar algo por bueno.
- Nada sale del ordenador, salvo descargar paquetes, piezas CC0 y modelos permitidos.

## Al terminar

`pnpm verify` en verde, y un informe de 15 líneas como mucho:

- **Hecho**: criterios de la spec cumplidos, con la rama y el último commit.
- **Comprobado**: qué has ejecutado y qué salió, con números.
- **No comprobado**: lo que falta o no se ha podido mirar. «Debería funcionar» va aquí.
- **Dudas**: decisiones que has tomado y cambios de contrato que necesitas.

Un criterio sin cumplir se dice; no se marca. El revisor lo mira después. Dos rondas como mucho: lo que no bloquee se apunta y se sigue.
