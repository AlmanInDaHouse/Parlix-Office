# 007 · Los formatos se definen una vez, en Zod, y se comparten como JSON Schema

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 7

## Decisión

- `packages/contracts` es la única fuente de `office-plan/1`, `office-event/1`, `handoff/1`, `action/1` y `scan-result/1`.
- De Zod se genera el JSON Schema, y Python valida con él.
- Hay ejemplos válidos e inválidos que comprueban los dos lados.
- La API también se describe ahí: el servidor construye sus rutas a partir de esa descripción y la web la llama por nombre.
- Solo cambia los contratos el orquestador del proyecto.

## Consecuencias

- Un cambio de formato rompe los tipos en los dos lados antes de llegar a ejecutarse.
- Las reglas que un JSON Schema no puede expresar (salas que se solapan, huecos fuera de la pared) están en `checkOfficePlan`. Python no las ve: el servidor las comprueba al recibir un borrador.
- Un cambio incompatible crea `office-plan/2`; no se reescribe el 1.

## Enmienda

Decidida por el orquestador, por delegación de Manuel · 31/12/2026

Los formatos siguen en `/1` mientras no haya ninguna oficina real guardada: hasta entonces son borradores, y un cambio incompatible se hace en el sitio. Desde la primera oficina real, la regla se cumple a la letra.
