# 004 · Stack y versiones fijadas

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 5

## Decisión

| Capa     | Elección                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------- |
| Lenguaje | TypeScript 7.1, Node 24, pnpm 12, Turborepo 2.11                                                   |
| Web      | React 19.3, Vite 8.4, TanStack Router y Query, Zustand 5, Tailwind 4.3. SPA sin render en servidor |
| 3D       | Three.js 0.187.0, React Three Fiber 9.8, drei 10.7, postprocessing 6.39, N8AO, Spark 2.5           |
| API      | Hono 5, zod-openapi 1.7, Zod 4.6, SSE                                                              |
| Datos    | PostgreSQL 17, Drizzle 0.45, pg 8                                                                  |
| Flujos   | DBOS 5.9 y `@dbos-inc/vercel-ai`                                                                   |
| IA       | Vercel AI SDK 7 con OpenRouter. Sin frameworks de agentes                                          |
| Cuentas  | Better Auth 1.7 con el plugin organization                                                         |
| Correo   | Nodemailer y Mailpit                                                                               |
| Escaneo  | Python 3.12, uv, PyTorch, OpenCV, Open3D, pycolmap, FastAPI                                        |
| Calidad  | Vitest 5, Playwright 1.66, Biome 2.6, dependency-cruiser                                           |

Rust y Go no entran. Go sería candidato para un colector de inventario, más adelante.

## Consecuencias

- Las versiones exactas están en el `catalog:` de `pnpm-workspace.yaml` y en los lockfiles. Subir una es un cambio aparte, con `pnpm verify` y `pnpm e2e`.
- Node ejecuta TypeScript sin compilar, así que el servidor no tiene paso de build. A cambio no se admiten `enum`, decoradores ni propiedades en el constructor.
- Hay varias versiones mayores recientes (AI SDK 7, DBOS 5, Hono 5, Zod 4, Tailwind 4). Antes de usar una por primera vez se lee la documentación de la versión instalada.
