# 003 · Editor de la oficina

Carril: escena · Cubre R2 y R3 · Usa `getPlan`, `savePlan`, `listPlanVersions`, `getPlanVersion` y `restorePlanVersion`

## Qué

La pantalla `/editor`, donde una persona sin experiencia monta su oficina. Trabaja sobre la misma escena, con vista desde arriba por defecto. La lógica del plano son funciones puras en `packages/scene/src/editor`; la pantalla está en `apps/web/src/office3d/editor`.

## Criterios

- [ ] **Salas**: dibujar una arrastrando, convertirla en L añadiendo un rectángulo, mover, redimensionar, renombrar, elegir suelo y borrar. Tipo de sala (R3): departamento (y cuál), despacho del jefe, reuniones o zona común.
- [ ] **Paredes**: al crear una sala salen sus paredes, y dos salas pegadas comparten la suya. También se dibujan, mueven y borran sueltas.
- [ ] **Puertas, ventanas y aberturas**: se colocan sobre una pared, se deslizan por ella y se cambia su medida y hacia dónde abren.
- [ ] **Muebles, equipos, personas y agentes**: paleta con buscador por categorías; colocar, mover, girar (15°; 90° con la tecla R), duplicar, cambiar color y borrar. Lo que va sobre una mesa se apoya en ella.
- [ ] Personas y agentes salen de los que existen, y la paleta marca quién no tiene sitio todavía.
- [ ] Deshacer y rehacer sin límite práctico, con botón y teclado. Arrastrar es un solo paso.
- [ ] Todo encaja en la rejilla de un cuarto de tesela (12,5 cm), que es lo que admite `office-plan/1`. Lo que va en la pared se pega a ella solo.
- [ ] Los problemas de `checkOfficePlan` se señalan en el sitio, con su mensaje. No se puede guardar con errores.
- [ ] Guardar versión con nota; ver la lista, abrir una antigua y recuperarla. Si otra persona ha guardado antes (`conflict`), se explica y no se pierde lo hecho.
- [ ] Cerrar sin guardar avisa, y el borrador sobrevive a una recarga.
- [ ] Exportar e importar `office-plan/1` en un fichero. Un fichero malo dice qué le pasa.
- [ ] Para empezar: vacía, o una planta hecha por `arrangeOffice` con los departamentos, las personas y los agentes que haya, cada uno ya en su mesa. Si todavía no hay ninguno, con cuatro salas de ejemplo. Es la misma función que usará el alta guiada (R10).
- [ ] Los elementos con `confidence` baja se ven dudosos y se confirman o corrigen de uno en uno.
- [ ] Se puede hacer lo mismo con el teclado y con un formulario de medidas, sin arrastrar.
- [ ] Prueba en el navegador: montar cuatro salas con puerta y puesto, guardar, recargar y encontrarlo igual. Se apunta cuánto se tarda a mano.
- [ ] Usable en 390 × 844 para mirar y hacer cambios pequeños.

## Fuera de alcance

Paredes en diagonal o curvas. Varias personas editando a la vez. Crear agentes o fichas desde aquí.

## Riesgos

- Unir y partir paredes compartidas es lo que más falla: pruebas con salas en L, en U y encajadas.
- El editor y la escena no pueden pelearse por el arrastre: editar tiene prioridad sobre mover la cámara.
