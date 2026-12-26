# 006 · Aislamiento por empresa dentro de la base de datos

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 6

## Contexto

Un filtro olvidado en una consulta no puede enseñar los datos de otra empresa.

## Decisión

- Toda tabla de negocio lleva `org_id`, con RLS activada y forzada.
- El servidor entra con `parlix_app`, que no es dueño de ninguna tabla ni puede saltarse RLS.
- La empresa se fija con `set_config('app.org_id', …, true)` dentro de cada transacción. El único acceso es `withOrg(orgId, fn)`; cualquier otro falla en el lint y en las fronteras.
- Sin empresa fijada se ven cero filas.
- Las claves foráneas entre tablas de negocio incluyen `org_id`, porque Postgres las comprueba saltándose RLS.
- Los permisos también van por departamento. Se heredan hacia abajo y solo se pueden recortar.

## Consecuencias

- Las pruebas atacan tabla por tabla: leer, crear, cambiar, regalar y borrar filas de otra empresa. Si aparece una tabla sin proteger, o sin fila de ejemplo con la que atacarla, `pnpm verify` falla.
- Lo que va dentro de un JSON no lo cubren las claves foráneas. Pasó con la planta: aceptaba colocar a una persona de otra empresa. Ahora se comprueba al guardar, y toda referencia dentro de un JSON necesita la suya.
- Las tareas que abarcan varias empresas (crear una, migrar) usan otro papel y viven en `src/db`.
