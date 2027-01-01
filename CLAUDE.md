# Parlix Office

Una oficina en 3D donde trabajan juntos los agentes de IA y las personas de una empresa.

**Lee `docs/ENCARGO.md` al empezar cada sesión y cada vez que se compacte el contexto.** Es el encargo de Manuel, que decide el producto. Después lee `docs/ESTADO.md`: qué está hecho, qué está en marcha y qué sigue.

## Mapa

| Carpeta                    | Qué hay                                                               |
| -------------------------- | --------------------------------------------------------------------- |
| `apps/web`                 | React + Vite. Paneles, editor y la escena montada                     |
| `apps/server`              | Hono. Módulos en `src/modules`; `db`, `events` y `http` son el núcleo |
| `packages/contracts`       | Formatos Zod, su JSON Schema y la API. Solo los cambia el orquestador |
| `packages/scene`           | Escena 3D y catálogo. No conoce la red ni la base de datos            |
| `packages/testkit`         | Brisa Norte, la empresa de ejemplo, y utilidades de prueba            |
| `services/scan`            | Python. Vídeo → planta y vista real                                   |
| `docs/adrs` · `docs/specs` | Decisiones caras de deshacer · qué se construye y cómo se comprueba   |

## Comandos

```
pnpm dev              infraestructura, datos de ejemplo, API y web
pnpm verify           la puerta: formato, tipos, fronteras, licencias, pruebas y build
pnpm e2e              pruebas en el navegador
pnpm infra:up|down    Postgres y Mailpit (Docker si está; si no, nativos)
pnpm db:reset --si    borra y rehace tu base de datos local
pnpm demo:pulse       mueve agentes escribiendo en la base de datos
pnpm demo:task        pide algo al orquestador y cuenta cómo va, con pnpm dev en marcha
pnpm contracts:generate   regenera el JSON Schema tras cambiar un contrato
pnpm worktree:env     puertos y base de datos propios para este worktree
```

## Reglas que no se saltan

1. **Postgres es la única verdad.** Acción → API → base de datos + evento → SSE → store → escena. La escena nunca escribe.
2. **Cambio y evento, en la misma transacción.** Los eventos solo se escriben con `recordEvent`.
3. **La base de datos solo se toca con `withOrg(orgId, fn)`.** Toda tabla de negocio lleva `org_id`, `app.isolate(...)` y claves foráneas con `org_id`. Al añadir una, añade su fila en `apps/server/test/db/fixtures.ts`.
4. **De otro módulo solo se usa su `index.ts`.**
5. **Los contratos no se tocan sin el orquestador.** Si te falta algo, pídelo en tu informe.
6. **Nada fingido.** Lo que no está hecho se marca como pendiente en la pantalla.
7. **Ninguna métrica por persona**, ni evaluación, ni vigilancia. Lee la sección 12 antes de tocar fichas o traspasos.
8. **Nada sale del ordenador** salvo datos de ejemplo hacia el modelo. El único correo es Mailpit.
9. **Datos reales y claves, nunca en git.** Van en `.env.local` y `data/`.
10. **Di qué has comprobado y qué no.** «Debería funcionar» no vale.

## Estilo

- Interfaz, documentos y commits en español. Código y comentarios en inglés. Los mensajes que lee una persona, en español, salen ya redactados del servidor.
- Node ejecuta TypeScript sin compilar: imports con `.ts`, sin `enum`, sin decoradores, sin propiedades en el constructor.
- Versiones exactas en el `catalog:` de `pnpm-workspace.yaml`. No subas Three a 0.188.
- Lee la documentación de la versión instalada antes de usar una librería por primera vez.
- Un comentario explica por qué, no qué. Las pruebas dicen qué se garantiza.
- Ciclo: spec → pruebas en rojo → código → `pnpm verify` → revisión → merge. Rama por spec, commits pequeños, squash a `main`. Nunca `--force`.
