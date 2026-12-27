# Lo que queda

A 27/12/2026. Qué falta para acabar Parlix Office, en qué orden y con qué se da por hecho. El detalle de cada pieza está en su spec (`docs/specs`); lo que ya está, en `docs/ESTADO.md`.

De las 30 specs, 4 están en `main` (001, 101, 201 y 202) y otras 2 a medias (004 y 102). Cuatro ramas tienen trabajo hecho que no ha entrado. Las demás están escritas y sin empezar.

## 1. Cerrar lo que está a medias

Va antes que nada nuevo. A cada rama le faltan el revisor, `pnpm verify` y todas las pruebas de navegador.

| Rama                | Qué trae                                                   | Qué le falta                                                                                                |
| ------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `spec/102-worker`   | La fila de cada agente y la bandeja que envía los correos  | Su último commit se cortó a medias, aunque pasa sus pruebas: repasarlo. Revisor: `relevo/revisar-102.md`    |
| `spec/002-catalogo` | Las 49 piezas con su dibujo, y sus imágenes para el editor | Marcar los criterios uno a uno. Revisor: `relevo/revisar-002.md`                                            |
| `spec/004-lista`    | El inspector, la lista y el organigrama                    | Su último commit se cortó a medias, aunque pasa sus pruebas: repasarlo. Revisor: `relevo/revisar-004.md`    |
| `spec/005-escaneo`  | Paredes a partir de un vídeo sintético                     | Los dos bloqueantes de privacidad (`relevo/informe-revision-005.md`), y el sí de Manuel a OpenVINO y COLMAP |

De la 201, ya en `main`, hay un aviso que va antes que la 203: un responsable puede esquivar una parada de la propietaria moviendo o borrando al agente. Está con los demás en `relevo/avisos-201.md`.

De la 102 quedan, además, estas comprobaciones. Puede que parte ya esté en su último commit:

- Que un fallo que no se arregla solo se diga con su código y su flujo.
- Que la tabla obligue a que el identificador de un flujo sea un uuid.
- Escribir en la spec dos riesgos: la memoria de los flujos que duermen, y que una restricción `DEFERRABLE` violada por un paso se reintentaría para siempre.
- Que cancelar una tarea descarte lo que tenga sin enviar.

## 2. El caso guía

El correo del cliente que acaba en la tarjeta de Laura. Es el camino más largo y lo que da sentido al producto: **no se para por nada de lo que viene después.**

1. **203 Tareas y orquestador.** La pieza que más pesa. Encargo: `relevo/203-tareas.md`. Base: la rama `base/203`.
2. **103 Departamentos y fichas**, a la vez. Encargo: `relevo/103-empresa.md`.
3. **301 Puerta y aprobaciones.**
4. **302 Correo con clientes** y **303 Traspasos.**
5. **305 Bandeja y control** y **205 Pantallas de trabajo.** Sin ellas el caso guía funciona, pero no se ve.
6. **304 Repetición y transparencia.**
7. **206 Elección de modelos** y **306 Evals.** Necesitan la clave de OpenRouter.

**Hecho cuando:** el caso guía va de punta a punta con un modelo de verdad, se ve en directo, se repite paso a paso y las evals están en verde. Cierra las fases 3 y 4.

## 3. Lo demás de la oficina y de la empresa

- **003 Editor.** Encargo: `relevo/003-editor.md`. Necesita la 002. Cierra la fase 1: monto una oficina de cuatro salas en 15 minutos, la recargo y sigue.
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

| Qué                                                                     | Para qué                                                                |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Decidir si el repo sigue siendo público                                 | Cuanto antes: cuenta el producto entero                                 |
| La clave de OpenRouter, en `.env.local`                                 | 206 y 306, y cerrar las fases 3 y 4                                     |
| El sí a OpenVINO y COLMAP en lugar de PyTorch y `map-anything`          | Que la 005 entre en `main`                                              |
| El vídeo de la oficina, con `docs/guia-grabacion.md`                    | 501 a 503. Se puede grabar ya; no se procesa hasta cerrar la privacidad |
| El sí a quitar `@dbos-inc/vercel-ai` de la ADR 004                      | Limpieza; no bloquea                                                    |
| El sí a probar `cdxgen` en Windows en lugar del script propio (ADR 013) | 601                                                                     |
