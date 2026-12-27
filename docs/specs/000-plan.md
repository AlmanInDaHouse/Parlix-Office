# Plan de specs

Los números 001–099 son de la fase 1 y del vídeo; 101–199, de la fase 2; 201–299, de la 3; 301–399, de la 4; 501–599, de la 5; 601–699, de la 6, y 701–799, de la 7.

## Fases 1 y 2, y el vídeo

| Spec                                                    | Carril   | Cubre                 | Necesita      |
| ------------------------------------------------------- | -------- | --------------------- | ------------- |
| [001 Escena](001-escena.md)                             | escena   | R1, R4, R5, R6        | —             |
| [002 Catálogo](002-catalogo.md)                         | escena   | R2 (piezas)           | 001           |
| [003 Editor](003-editor.md)                             | escena   | R2, R3                | 001           |
| [004 Interfaz y lista](004-interfaz.md)                 | interfaz | R6, R9                | —             |
| [005 Escaneo: planta](005-escaneo-planta.md)            | escaneo  | R22                   | —             |
| [101 Cuentas](101-cuentas.md)                           | nucleo   | Roles de la sección 2 | —             |
| [102 Worker y correo saliente](102-worker-y-salida.md)  | nucleo   | ADR 003               | 101           |
| [103 Empresa](103-empresa.md)                           | nucleo   | R17, R18, R19, R25    | 101           |
| [104 Pantallas de empresa](104-pantallas-de-empresa.md) | interfaz | R17, R19              | 004, 101, 103 |

## Fases 3 y 4

| Spec                                                                | Carril            | Cubre                     | Necesita      |
| ------------------------------------------------------------------- | ----------------- | ------------------------- | ------------- |
| [201 Agentes, límites y modelos](201-agentes-y-limites.md)          | agentes           | R11, R12, R26             | 101, 102      |
| [202 Documentos](202-documentos.md)                                 | agentes           | R15                       | 101           |
| [203 Tareas y orquestador](203-tareas-y-orquestador.md)             | agentes           | R4, R5, R12, R14          | 102, 201, 202 |
| [204 Chat](204-chat.md)                                             | agentes           | R13                       | 203           |
| [205 Pantallas de trabajo](205-pantallas-de-trabajo.md)             | interfaz          | R11, R13, R14, R15        | 201 a 204     |
| [206 Elección de modelos](206-eleccion-de-modelos.md)               | agentes           | ADR 009                   | la clave      |
| [301 Puerta y aprobaciones](301-puerta-y-aprobaciones.md)           | agentes           | R24, R25                  | 203           |
| [302 Correo con clientes](302-correo-con-clientes.md)               | agentes           | R16                       | 102, 301      |
| [303 Traspasos](303-traspasos.md)                                   | agentes           | R5, R18, R19              | 103, 301      |
| [304 Repetición y transparencia](304-repeticion-y-transparencia.md) | agentes           | R8, sección 12            | 303           |
| [305 Bandeja y control](305-bandeja-y-control.md)                   | interfaz y escena | R5, R7, R8, R24, R25, R26 | 301 a 304     |
| [306 Evals](306-evals.md)                                           | agentes           | sección 14                | 302 y 303     |

## Fase 5

| Spec                                                      | Carril            | Cubre | Necesita |
| --------------------------------------------------------- | ----------------- | ----- | -------- |
| [501 El vídeo entra por la web](501-servicio-de-video.md) | escaneo y nucleo  | R22   | 005, 102 |
| [502 Corregir el borrador](502-corregir-el-borrador.md)   | interfaz y escena | R22   | 003, 501 |
| [503 Vista real](503-vista-real.md)                       | escaneo y escena  | R23   | 005, 501 |

## Fase 6

| Spec                                                    | Carril   | Cubre    | Necesita |
| ------------------------------------------------------- | -------- | -------- | -------- |
| [601 Inventario](601-inventario.md)                     | nucleo   | R20, R21 | 103      |
| [602 Pantallas de equipos](602-pantallas-de-equipos.md) | interfaz | R6, R20  | 601      |

## Fase 7

| Spec                                                    | Carril                    | Cubre               | Necesita      |
| ------------------------------------------------------- | ------------------------- | ------------------- | ------------- |
| [701 Alta guiada](701-alta-guiada.md)                   | agentes e interfaz        | R10                 | 003, 103, 201 |
| [702 Rendimiento y pulido](702-rendimiento-y-pulido.md) | escena, interfaz y nucleo | R9, sección 9       | todo          |
| [703 La demo de cinco minutos](703-demo.md)             | orquestador               | El caso guía entero | todo          |

## Orden

Tres carriles escribiendo a la vez, como mucho, y sin compartir ficheros. Cuando uno acaba, entra el siguiente:

1. **escena** 001 · **nucleo** 101 · **escaneo** 005, primer tramo
2. **agentes** 202 · **nucleo** 102 · **escena** 002 y la lógica de 003
3. **agentes** 201 y 203 · **nucleo** 103 · **interfaz** 004
4. **agentes** 204 y 301 · **interfaz** 104 · **escena** 003, la pantalla
5. **agentes** 302, 303 y 304 · **interfaz** 205 y 305 · **escaneo** 005, segundo tramo
6. **agentes** 306 · **nucleo** 601 · **interfaz** 602 · **escena**, deslizador de repetición y lo que pidan las capturas

El camino más largo es el de **agentes**: es el que manda en la fecha del caso guía, así que entra en el primer hueco y no se para. Los componentes de 004 van antes que la pantalla del editor, que los usa. Cada entrega pasa por el **revisor** antes de entrar en `main`.

## Cuándo está hecha cada fase

- **Fase 1.** Monto una oficina de cuatro salas en 15 minutos, la recargo y sigue. Las capturas parecen una maqueta, no un juego.
- **Fase 2.** Dos empresas no se ven entre sí y los tests lo intentan de todas las formas.
- **Fase 3.** Pido algo al orquestador, lo veo repartirse y terminar en la oficina. Con modelos reales: hace falta la clave.
- **Fase 4.** El caso guía completo, y las evals en verde.
- **Fase 5.** Nuestra oficina, desde el vídeo, con las métricas medidas. Necesita que Manuel la grabe.
- **Fase 6.** Diez preguntas sobre equipos bien respondidas.
- **Fase 7.** Una demo de cinco minutos que Manuel puede hacer solo, de principio a fin.
