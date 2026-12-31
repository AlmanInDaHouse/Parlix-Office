# Avisos de la revisión de la 002

La primera ronda la dio por buena, sin bloqueantes. Los que tocaban a sus pruebas están arreglados. Esto quedó, por importancia:

1. **Cambiar de destino a medio andar** (`figures/Crowd.ts`). El agente se para hasta que le toca buscar camino, uno por fotograma. Con 30 a la vez puede ser medio segundo; en Brisa Norte no se nota. Para la 702.
2. **Sin tarjeta gráfica** sale el mensaje genérico de fallo, que no dice la causa. Para la 702.
3. **Llamadas de dibujo.** El tope de 120 se cumple en la escena de carga. Brisa Norte gasta 193, porque tiene más piezas distintas.
4. **Ninguna prueba nota un camino con rodeos.** El revisor comparó 15.400 trayectos con los de antes: un 0,2 % más largos de media y un 17 % el peor.
5. En la escena de carga, 30 objetos de mesa se pisan 7 u 8 cm. Las estanterías y el armario alto son lisos por detrás.
