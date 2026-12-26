# Dirección visual

Escena e interfaz las hacen carriles distintos. Este documento es lo que las hace parecer el mismo producto.

## La idea

La oficina es una maqueta sobre el **tapete de corte** de un estudio de arquitectura, y los paneles son sus **láminas**: papel blanco, líneas finas, medidas reales y rotulación de plano. Lo que te espera a ti va **en lápiz rojo**, como las correcciones sobre un plano.

Tres decisiones que lo sostienen, y que no se diluyen:

1. **El tapete.** La maqueta se apoya en una superficie verde grisácea con una cuadrícula impresa muy tenue: una línea fina cada metro y otra algo más marcada cada cinco. Da escala y es útil en el editor. No es un adorno del fondo de los paneles.
2. **La cartela.** En una esquina de la oficina, un cajetín como el de los planos con datos de verdad: empresa, planta, versión guardada y por quién, escala gráfica, si la conexión está en directo y si los agentes usan el modelo simulado.
3. **El lápiz rojo.** Se reserva para lo que pide algo a una persona. Si algo no te espera, no es rojo. Un botón normal nunca es rojo.

## Color

| Nombre   | Claro     | Oscuro    | Uso                                             |
| -------- | --------- | --------- | ----------------------------------------------- |
| `board`  | `#eceeec` | `#0f1815` | Fondo de la aplicación                          |
| `card`   | `#ffffff` | `#17221e` | Láminas                                         |
| `ink`    | `#17211d` | `#e7eeea` | Texto                                           |
| `soft`   | `#53615b` | `#9fb0a8` | Texto secundario                                |
| `line`   | `#cfd6d2` | `#2b3a34` | Líneas de 1 px                                  |
| `mat`    | `#1d5a4b` | `#7fd3b6` | Acción principal, selección, foco               |
| `on-mat` | `#ffffff` | `#0c1a15` | Texto sobre `mat`                               |
| `pencil` | `#bb2f1d` | `#ff8571` | Te espera a ti; errores que tienes que resolver |

Todo el texto pasa de 4,5:1 en los dos temas. Los colores de estado de los agentes están en `@office/scene/status`, con su icono y su texto, y una prueba comprueba su contraste. Los colores de los departamentos los elige cada empresa: van en una marca pequeña, nunca como fondo de un texto.

## Letra

Una sola familia, **Archivo** variable, con dos voces que salen de su eje de anchura:

- `lettering-title`: ancha, para nombres y títulos.
- `lettering-label`: estrecha, para rótulos de sala, etiquetas y cabeceras de tabla. En minúsculas normales, no en mayúsculas sostenidas.

Cuerpo a 15–16 px con interlineado de 1,5. Los números que se comparan llevan `tabular-nums`. Tamaños con saltos claros (13, 15, 18, 24, 34); si dos textos casi miden lo mismo, uno sobra.

## Forma y espacio

- Láminas de esquina casi recta (3 px), con línea fina y sin sombra. Solo tiene sombra lo que flota sobre la maqueta.
- Rejilla de 8. Dentro de una lámina, 24 px de margen como mínimo. Antes de meter una caja dentro de otra, prueba con espacio.
- Alineado a la izquierda. Centrado solo en una pantalla vacía.
- Las medidas se escriben como en un plano: «4,60 m», «22 × 15 m».

## Movimiento

Cambios de estado en 150–200 ms, sin rebotes. Con «reducir movimiento», nada se desplaza: aparece donde toca.

## Texto de la interfaz

En español, de tú, en frases cortas y sin exclamaciones. Los botones dicen lo que hacen («Guardar versión», no «Aceptar»). Un error dice qué ha pasado y qué hacer. Lo que falta por construir se dice: «Pendiente: llega en la fase 3».

## Lo que no queremos ver

Tarjetas con sombra suave repetidas en cuadrícula, degradados morados, crema con terracota, iconos dentro de círculos de color, todo centrado, textos que se felicitan a sí mismos, ni nada que pudiera ser de otro producto cambiándole el logo.
