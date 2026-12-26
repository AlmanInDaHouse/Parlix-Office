# 001 · Monolito modular en un monorepo

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 4

## Contexto

Somos dos personas y las piezas comparten transacciones: aprobar un envío toca la tarea, la aprobación, la bandeja de salida, el evento y la auditoría a la vez.

## Decisión

- Un monorepo con `apps/web`, `apps/server`, `packages/*` y un solo servicio aparte, `services/scan`, en Python, porque los modelos de visión están en Python.
- El servidor es un solo código con dos papeles por variable de entorno (`PARLIX_ROLE`): `api` y `worker`.
- Once módulos en `src/modules`: org, people, office, agents, work, approvals, comms, knowledge, inventory, scan y audit. De otro módulo solo se usa lo que exporta su `index.ts`.
- Los proveedores van detrás de puertos (ModelPort, MailPort, StoragePort, ScanPort), cada uno con una versión real y otra simulada.

## Consecuencias

- Una acción es una transacción. No hay que coordinar servicios ni compensar fallos a medias.
- El límite entre módulos no lo impone la red, así que lo vigila `pnpm boundaries`. Está probado saboteándolo.
- Todo se despliega junto. Si un módulo necesitara crecer aparte, su `index.ts` ya es la frontera por donde cortar.
