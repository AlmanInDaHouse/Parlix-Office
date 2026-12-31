# Lo que queda

A 31/12/2026. Qué falta para acabar Parlix Office, en qué orden y con qué se da por hecho. El detalle de cada pieza está en su spec (`docs/specs`); lo que ya está, en `docs/ESTADO.md`.

De las 30 specs, 7 están en `main` (001, 002, 004, 101, 102, 201 y 202). La 005, la 103 y la 203 están empezadas, cada una en su rama. Las demás están escritas y sin empezar.

## 1. Cerrar lo que está a medias

Va antes que nada nuevo. A cada rama le faltan el revisor, `pnpm verify` y todas las pruebas de navegador.

| Rama               | Qué trae                               | Qué le falta                                                                                |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------- |
| `spec/005-escaneo` | Paredes a partir de un vídeo sintético | Los dos bloqueantes de privacidad (`relevo/informe-revision-005.md`). No frena el caso guía |

Lo que quedó sin arreglar de la 201, que no bloquea, está en `relevo/avisos-201.md`; lo de la 002, la 004 y la 102, en `relevo/avisos-002.md`, `relevo/avisos-004.md` y `relevo/avisos-102.md`.

## 2. El caso guía

El correo del cliente que acaba en la tarjeta de Laura. Es el camino más largo y lo que da sentido al producto: **no se para por nada de lo que viene después.**

1. **203 Tareas y orquestador.** La pieza que más pesa. Empezada en `spec/203-tareas`: están las tablas; siguen los flujos. Encargo: `relevo/203-tareas.md`, en su rama.
2. **103 Departamentos y fichas**, a la vez. Empezada en `spec/103-empresa`: está la auditoría; siguen los departamentos. Antes van unos cambios de contratos, ya decididos. Encargo: `relevo/103-empresa.md`, en su rama.
3. **301 Puerta y aprobaciones.**
4. **302 Correo con clientes** y **303 Traspasos.**
5. **305 Bandeja y control** y **205 Pantallas de trabajo.** Sin ellas el caso guía funciona, pero no se ve.
6. **304 Repetición y transparencia.**
7. **206 Elección de modelos** y **306 Evals.** Necesitan la clave de OpenRouter.

**Hecho cuando:** el caso guía va de punta a punta con un modelo de verdad, se ve en directo, se repite paso a paso y las evals están en verde. Cierra las fases 3 y 4.

## 3. Lo demás de la oficina y de la empresa

- **003 Editor.** Encargo: `relevo/003-editor.md`. La 002, que necesitaba, ya está. Cierra la fase 1: monto una oficina de cuatro salas en 15 minutos, la recargo y sigue.
- **104 Pantallas de empresa**, con la entrada. Encargo: `relevo/104-pantallas.md`. Hasta entonces los enlaces de los correos de cuentas no llevan a ninguna página. Cierra la fase 2.
- **204 Chat** con cualquier agente.

## 4. Vídeo y equipos

- **005**, segundo tramo: privacidad primero; después puertas, ventanas y muebles. Encargo: `relevo/005-escaneo-tramo2.md`.
- **501**, **502** y **503**: el vídeo entra por la web, el borrador se corrige y la vista real. Necesitan el vídeo de Manuel.
- **601** y **602**: inventario y sus pantallas. No dependen del vídeo.

## 5. Demo

- **701 Alta guiada.** Borrador del contrato: `relevo/701-contrato.md`.
- **702 Rendimiento y pulido**, **703 La demo de cinco minutos.**

## Lo que hace falta de Manuel

| Qué                                                  | Para qué                                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| La clave de OpenRouter, en `.env.local`              | 206 y 306, y cerrar las fases 3 y 4                                     |
| El vídeo de la oficina, con `docs/guia-grabacion.md` | 501 a 503. Se puede grabar ya; no se procesa hasta cerrar la privacidad |

Las decisiones de producto y las ADRs las toma el orquestador desde el 31/12/2026, por delegación de Manuel.
