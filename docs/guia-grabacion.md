# Cómo grabar la oficina

Con el móvil, en unos 20 minutos. De este vídeo salen la planta 3D y la vista real. Cuanto mejor esté grabado, menos habrá que corregir a mano.

## Antes de grabar

**Personas.** Que no haya nadie. Lo mejor es antes de abrir o después de cerrar. Si alguien tiene que estar, que lo sepa y no salga en el plano.

**Qué tapar o retirar.** El programa difumina caras, pantallas y papeles, pero lo que no se graba no se puede escapar:

- Pantallas apagadas, no en salvapantallas.
- Papeles boca abajo o guardados. También los pósits.
- Pizarras borradas o tapadas con una sábana.
- Fotos de familia, tarjetas de acceso, llaves y paneles de alarma.

**Luz.** De día, con todas las luces encendidas y las persianas a medio bajar, para que las ventanas no salgan quemadas. Mejor nublado que con sol directo. Si se enciende o se apaga una luz a mitad, hay que repetir esa zona.

**Puertas.** Déjalas todas abiertas de par en par.

**Espejos y cristales.** Cubre los espejos. En las mamparas de cristal, pega dos o tres notas de colores: sin eso, el programa no las ve.

**Paredes lisas.** En una pared blanca y larga, pega cuatro o cinco hojas con dibujos distintos, repartidas. Ayuda muchísimo.

## Ajustes del móvil

- Cámara principal, la **1×**. Ni gran angular ni zoom.
- En **horizontal**, sin girarlo en ningún momento.
- **4K a 30 fps**. Si no puede, 1080p a 30.
- HDR desactivado. Estabilización normal; nunca el «modo acción», que deforma la imagen.
- **Exposición y enfoque fijos.** En iPhone, deja el dedo en la pantalla sobre una pared con luz media hasta que ponga «Bloqueo AE/AF». En Android, en modo Pro o vídeo profesional: enfoque a unos 3 m, ISO y velocidad fijos (1/100 o más rápido) y balance de blancos fijo.
- Limpia la lente. Modo avión. Batería y espacio: unos 400 MB por minuto en 4K.

## El recorrido

Imagina que limpias las paredes con la vista: andas de lado, pegado a una pared, mirando a la de enfrente.

1. Empieza **en la puerta de entrada**, por dentro. Quieto dos segundos.
2. En cada sala, da la vuelta completa pegado a las paredes, mirando siempre hacia el centro y la pared contraria.
3. Vuelve al punto donde empezaste esa sala **antes de salir**. Cerrar la vuelta es lo que evita que la planta salga torcida.
4. **Cruza todas las puertas**, también las de un cuarto pequeño: un paso adentro y vuelta. Hazlo despacio y mirando de frente. Un paso después, gira mirando atrás para que se vea la puerta desde el otro lado.
5. Haz una **segunda vuelta** a cada sala con el móvil más alto, a unos 2 metros, apuntando un poco hacia abajo. Es la que ve bien mesas y sillas.
6. Termina otra vez en la entrada.

**Velocidad.** La mitad de tu paso normal. Un giro de 90° dura al menos cuatro segundos. Si dudas, más lento.

**No gires sobre ti mismo.** Es el fallo más común: sin desplazarte, el programa no puede calcular distancias. Gira siempre andando.

**Altura y encuadre.** A la altura del pecho, recto. Que se vea a la vez algo de suelo y la parte alta de la pared.

**Duración.** Entre 5 y 10 minutos para una oficina de 100 a 300 m². Un vídeo por planta. Si te equivocas, no cortes: vuelve atrás y repite ese trozo.

## Qué medir

Con metro, al centímetro. **La puerta y el techo, siempre**: de ahí sale el tamaño de todo lo demás. Las otras dos sirven para comprobar.

| Qué                                                  | Dónde | Medida |
| ---------------------------------------------------- | ----- | ------ |
| **Ancho de una puerta** (el hueco, de marco a marco) | Cuál: | m      |
| **Altura del suelo al techo**                        | Sala: | m      |
| Una pared larga, de esquina a esquina                | Cuál: | m      |
| Largo de una mesa                                    | Cuál: | m      |

Hazle además una foto a un plano de evacuación, si hay uno en la pared. No sustituye al vídeo, pero sirve para comparar.

## Dónde dejarlo

Pásalo con cable, no por WhatsApp ni por correo, que lo comprimen. Déjalo dentro de la carpeta del proyecto, en `data/videos/` (créala si no existe). Nunca va a git. Apunta las medidas en un `medidas.txt` al lado.

## Qué pasa con el vídeo

- Se procesa entero en este ordenador. No se sube a ningún sitio.
- Lo primero es difuminar caras, pantallas y papeles. Solo se guarda lo difuminado.
- El original se borra al aceptar la planta o a los 7 días, lo que llegue antes. Si quieres una copia, guárdala tú aparte.
- Los agentes leen la planta. Nunca el vídeo ni la vista real.

## Qué esperar

Es un borrador. Con vídeo real, los programas abiertos más avanzados aciertan cerca del 70 % de las paredes, la mitad de las puertas y menos de un tercio de las sillas. Lo dudoso saldrá marcado y lo corriges en el editor.

## Repaso rápido

- [ ] Nadie en la oficina, pantallas apagadas, papeles guardados
- [ ] Luces encendidas, persianas a medias, puertas abiertas
- [ ] 1×, horizontal, 4K a 30, HDR quitado, exposición y enfoque bloqueados
- [ ] Dos vueltas por sala, despacio, sin girar sobre mí mismo
- [ ] Empiezo y acabo en la entrada
- [ ] Todas las puertas cruzadas
- [ ] Medidos el ancho de una puerta y la altura del techo
