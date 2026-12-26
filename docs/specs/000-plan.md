# Plan de specs · fases 1 y 2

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

Los números 001–099 son de la fase 1 y del vídeo; 101–199, de la fase 2.

## Orden

Tres carriles escribiendo a la vez, como mucho, y sin compartir ficheros:

1. **escena** 001 · **nucleo** 101 · **escaneo** 005
2. **escena** 002 y 003 · **nucleo** 102 y 103 · **interfaz** 004 cuando el escaneo entregue su primer tramo
3. **interfaz** 104, y pruebas de punta a punta de las dos fases

Cada entrega pasa por el **revisor** antes de entrar en `main`.

## Qué hace el orquestador mientras tanto

Contratos y API de las fases 3 y 4, resto de Brisa Norte (equipos, documentos, hilos de correo, modelo simulado), integración, y `docs/ESTADO.md`.

## Cuándo está hecha cada fase

- **Fase 1.** Monto una oficina de cuatro salas en 15 minutos, la recargo y sigue. Las capturas parecen una maqueta, no un juego.
- **Fase 2.** Dos empresas no se ven entre sí y los tests lo intentan de todas las formas.
