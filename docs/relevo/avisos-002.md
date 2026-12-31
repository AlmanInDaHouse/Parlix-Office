# Avisos de la revisión de la 002

La primera ronda la dio por buena, sin bloqueantes. Los que tocaban a sus pruebas están arreglados. Esto quedó, por importancia:

1. **Cambiar de destino a medio andar** (`figures/Crowd.ts`). El agente se para hasta que le toca buscar camino, uno por fotograma. Con 30 a la vez puede ser medio segundo; en Brisa Norte no se nota. Para la 702.
2. **Sin tarjeta gráfica** sale el mensaje genérico de fallo, que no dice la causa. Para la 702.
3. **Llamadas de dibujo.** El tope de 120 se cumple en la escena de carga. Brisa Norte gasta 193, porque tiene más piezas distintas.
4. **Ninguna prueba nota un camino con rodeos.** El revisor comparó 15.400 trayectos con los de antes: un 0,2 % más largos de media y un 17 % el peor.
5. En la escena de carga, 30 objetos de mesa se pisan 7 u 8 cm. Las estanterías y el armario alto son lisos por detrás.

## Huecos en las pruebas, de la segunda ronda

Ninguno tapa un fallo que exista hoy. Los tres primeros son de pocas líneas:

1. **Mesas giradas** (`packages/scene/test/nav.test.ts`). La prueba compara la rejilla con `obstaclesOf`, y las dos salen del mismo giro: con `-rotation` en `src/nav/grid.ts` los agentes atraviesan una mesa a 30° y nadie se entera. Hoy está bien, medido con seis piezas y siete giros. Falta comparar el dibujo con el obstáculo.
2. **Color** (`tests/e2e/escena-catalogo.spec.ts`). Cuenta los píxeles negros y no los comprueba. Exigir menos de 0,1 % en las dos fotos caza las piezas que salen negras.
3. **Color, el tope va justo**: sale 3,36 % de rojo y se pide más de 3,01. Bajar el `+ 3` a `+ 1.5`.
4. Si todas las piezas de un tipo toman el color de la primera, nadie se entera: se pintan todas a la vez.
5. «No es una caja» deja pasar una con un zócalo oscuro metido. No sustituye a mirar las capturas.
