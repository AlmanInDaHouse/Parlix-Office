# Estado

Al día a 2/1/2027. Lo lee Manuel y lo lee la siguiente. Lo que queda, en orden, está en `docs/ROADMAP.md`; cómo seguir, en `docs/PROMPT-SIGUIENTE-SESION.md`.

## Para probarlo

```
pnpm install && pnpm dev        abre http://localhost:5173/api/dev/entrar: entras como Marta
                                en «Tareas», o pulsando al orquestador, pide algo y míralo hacerse
pnpm demo:task                  lo mismo desde otra terminal
pnpm demo:pulse                 cambia la base de datos y la oficina se mueve
pnpm demo:mail                  cuatro clientes escriben a Brisa Norte: se ven en http://localhost:8025
```

Esa dirección solo existe con `pnpm dev`, mientras no haya pantalla de entrada (spec 104). Brisa Norte tiene cuatro cuentas, todas con la contraseña `brisa-norte`:

| Cuenta                             | Papel                              |
| ---------------------------------- | ---------------------------------- |
| `marta.quiroga@brisanorte.example` | Propietaria                        |
| `laura.benitez@brisanorte.example` | Empleada, en Marketing y ventas    |
| `nuria.campos@brisanorte.example`  | Responsable de Atención al cliente |
| `irene.vidal@brisanorte.example`   | Auditora. No tiene ficha           |

Si `pnpm` no se encuentra, abre una terminal nueva: está en `~/.local/bin`.

La primera vez después de actualizar, rehaz la base de datos de ejemplo con `pnpm db:reset --si`: han cambiado las tablas de las cuentas, la planta, la auditoría, las fichas, las tareas y el correo que sale. Una planta guardada nunca se pisa sola.

Si al arrancar dice que hay otro servidor de correo, es el Mailpit de antes del 31/12: `pnpm infra:down` y otra vez `pnpm dev`.

**El laboratorio**, `http://localhost:5173/lab`: la escena aislada, sin cuentas ni servidor. Todas las piezas, todos los estados, la hora del día, el tema, la vista desde arriba y una prueba de carga con 30 agentes y 300 objetos. Pulsa «Mover un agente» y luego «Pausa».

**Los componentes**, `http://localhost:5173/componentes`: de qué está hecha cada pantalla, en todos sus estados. Botones, campos, tablas, menús, diálogos y paneles.

**Sin conexión**: con la oficina abierta, para `pnpm dev` con Ctrl+C. A los pocos segundos lo dice, pone en gris lo que ya puede no ser verdad, y se puede seguir de una página a otra. Al arrancarlo de nuevo, vuelve solo.

## Hecho

**Fase 0 · Esqueleto.** Un cambio en la base de datos mueve una caja en la escena por SSE, y `pnpm verify` está verde.

**De la fase 1 · La oficina en 3D (001), ya en `main`.** La maqueta de Brisa Norte con su gente, sus agentes y sus nueve estados. Se arrastra, se acerca con la rueda o con dos dedos y se maneja con el teclado. La luz sigue la hora. Los agentes andan por pasillos y puertas hasta cualquier asiento. La vista desde arriba está hecha, pero de momento solo se enciende en el laboratorio: su botón llega con la segunda entrega de la 004.

**De la fase 1 · La interfaz (004), primera entrega, ya en `main`.** Lo que rodea a cada página: la navegación, la cuenta, el tema claro y oscuro, y la cartela con la planta, su versión y la conexión. Vale en el móvil y en el ordenador, y se maneja con el teclado. El revisor encontró cuatro bloqueantes; ya no queda ninguno. El editor tiene su página, que dice que está pendiente.

**De la fase 1 · El catálogo (002), ya en `main`.** Las 49 piezas tienen su dibujo: mesas, sillas, armarios, equipos, plantas y lámparas, a su medida real y con el color que se les ponga. De noche se encienden las lámparas y las pantallas. Cada una tiene su imagen, para elegirla en el editor. Con 300 objetos y 30 agentes andando va a 60 fotogramas por segundo a 1440 × 900 y a 55 a 1920 × 1080, casi lo mismo que antes de tenerlas. Se ven todas en `/lab`, en la escena «Todas las piezas».

**De la fase 1 · El inspector, la lista y el organigrama (004), ya en `main`.** Al pulsar un agente, una persona, una sala o un objeto sale su ficha, con un enlace que se puede compartir. La lista y el organigrama dicen lo mismo que la oficina y en directo, y con ellos se trabaja sin ratón y sin ver el 3D. Se prueban en `/lista` y `/organigrama`, con `pnpm demo:pulse` para ver moverse a los agentes. De una persona se dice dónde está su mesa, nunca si está. De qué se encarga cada una y quién lleva cada departamento llegan con la 104. No se ha probado con un lector de pantalla de verdad.

Para cerrar la fase 1 falta el editor (003).

**De la fase 2 · Las cuentas (101).** Registro, invitaciones, cinco papeles y permisos por departamento. Una prueba ataca cada ruta con la sesión de otra empresa y falla si aparece una ruta sin atacar. Faltan las pantallas (104): hoy se entra por la dirección de arriba.

**De la fase 2 · Departamentos y fichas (103), ya en `main`.** Departamentos, responsabilidades y fichas, con cuenta o sin ella. Un responsable solo toca lo de sus departamentos. «Mi ficha» enseña a cada persona, palabra por palabra, lo que recibe un agente cuando la consulta, y qué agentes la han consultado; puede corregirla y quitarse responsabilidades, no ponérselas. Si un texto parece un dato de salud o de su vida, avisa antes de guardarlo, y no lo copia donde ya no se podría borrar. La auditoría se lee en palabras: «ha quitado el acceso a Nuria Campos». Todos ven moverse la oficina, y los textos de un trabajo solo le llegan a quien puede leerlo. El revisor encontró un bloqueante, ya arreglado. Falta la pantalla (104).

**De las fases 3 y 4 · Los trabajos largos y el correo que sale (102), ya en `main`.** Un trabajo puede durar días, y ni un reinicio ni un corte de la base de datos lo pierden o lo repiten. Los correos esperan en una bandeja y salen en segundos: si el proceso muere a mitad de un envío, no salen dos veces, y lo que no se puede saber se deja a una persona. Lo que se cancela o se retiene no sale. El único destino es Mailpit, en este ordenador. No se ve en pantalla: es la base de las tareas, las aprobaciones y el correo.

**De la fase 3 · Los documentos (202), ya en `main`.** Cada departamento tiene los suyos: Markdown, texto, CSV o PDF. Al buscar sale el apartado que contesta; en 19 de 20 preguntas, entre los tres primeros. Un agente solo encuentra lo de su departamento y lo común. En una oferta, cada precio dice de qué documento sale; el código comprueba que está ahí, hace las sumas y avisa cuando no está claro si ya llevaba el IVA. Falta la pantalla (205, segunda entrega).

**De la fase 3 · Los agentes y sus límites (201), ya en `main`.** Cada agente tiene instrucciones, herramientas, nivel de autonomía y techo de gasto, y nadie puede darle más de lo que tiene arriba. El dinero se reserva antes de llamar al modelo; si no cabe, no se llama. Se puede parar a uno, a un departamento o a toda la empresa: en menos de dos segundos deja de trabajar, y un responsable no puede quitar la parada de quien lleva la empresa, ni esquivarla moviendo o borrando al agente. Se guarda, palabra por palabra, lo que tenía delante en cada turno. La conexión con OpenRouter está hecha y no se ha usado nunca: sin clave, contesta el modelo simulado. Falta la pantalla (205, segunda entrega).

**De la fase 3 · Las tareas y el orquestador (203), ya en `main`.** Se pide algo, el orquestador decide quién lo hace, se lo lleva a su mesa, el agente lo hace y otro modelo lo revisa. Se ve en la oficina en directo. Si no está claro de quién es, pregunta. Si un agente necesita algo de otro departamento, sale otra tarea que paga la primera. Se puede matar el proceso a mitad y al volver termina, sin repetir pasos. Lo que se atasca se avisa en menos de dos minutos; se cancela en dos segundos y se sigue desde donde estaba. Cada tarea la lee solo quien tiene que leerla, y nadie puede saber cuánto tarda una persona en contestar. Al borrar una ficha se borra también lo que los agentes consultaron de ella. El revisor encontró cinco bloqueantes, ya arreglados. Se prueba con `pnpm demo:task`, o con `pnpm demo:task "lo que quieras pedir"`; contesta el modelo simulado, que solo sabe hacer unas pocas cosas. Lo atascado y lo que se queda sin dinero sale ya en la lista de lo que te espera; su pantalla es la 305.

**De la fase 3 · Las pantallas de trabajo (205), primera entrega, ya en `main`.** Se pide algo desde «Tareas» o pulsando al orquestador en la oficina, y se ve repartirse, hacerse y revisarse sin recargar. Cada tarea dice en qué está con una frase, quién ha hecho cada paso, cuánto ha costado y qué ha salido. Si el orquestador pregunta, se contesta ahí o en su mesa. De cada paso se abre qué sabía el agente cuando lo hizo, y lo que no se puede abrir se ve como tal. La oferta se lee con lo que es para el cliente separado de lo que es para revisarla. Si otra persona contesta antes, lo que estabas escribiendo no se pierde; si se corta la conexión, dice que no se sabe si llegó, para que no lo pidas dos veces. Quien pide algo puede abrir lo que sale de ello, aunque lo haya hecho otro departamento, salvo que lleve datos delicados. Cada oferta enlaza los documentos de donde salen sus precios, y una tarea parada por dinero dice qué tope ha sido y cuánto falta para seguir. Tres rondas de revisión: tres bloqueantes, ya arreglados. Faltan las pantallas de agentes, límites y documentos, que son su segunda entrega. No se ha probado con un lector de pantalla de verdad.

**De la fase 3 · La puerta y las aprobaciones (301), ya en `main`.** Nada con efecto fuera de la empresa se hace mientras el agente piensa: lo propone, la puerta mira si puede, y si hace falta espera a una persona. Se aprueba el texto exacto que va a salir: cambiar una coma abre otra aprobación. Si se rechaza, el agente recibe el motivo y puede proponer otra cosa una vez. Lo aprobado se hace una sola vez, aunque se apruebe dos veces o muera el proceso. Al cancelar una tarea o parar a un agente, lo que no ha salido ya no sale. Un agente nunca puede aprobar: lo impide la base de datos. Dos rondas de revisión: tres bloqueantes, ya arreglados. **Todavía no se puede probar a mano**: la primera acción que pide permiso es contestar un correo, que llega con la 302, y la pantalla para aprobar, con la 305. Cuánto tardó alguien en aprobar no sale en ninguna pantalla, pero todavía se puede sacar de los eventos: lo cierra la 304, que dejará en ellos el día y el orden, no la hora.

**Preparado para las fases 3, 4 y 6.** Todavía no hay nada de esto en pantalla.

- Contratos y API de agentes, tareas, chat, aprobaciones, traspasos, correo, documentos y equipos. Revisados en dos rondas: ocho bloqueantes en la primera, tres en la segunda, y ninguno pendiente.
- El diseño, en `docs/arquitectura.md`, y catorce specs: de la 201 a la 306, 601 y 602.
- Brisa Norte, completa: planta amueblada, doce equipos con su inventario en CycloneDX 1.6, once documentos y cuatro correos de clientes.
- El modelo simulado. Lee el mismo contexto que uno de verdad y hace el caso guía entero: lee el correo, pregunta lo que falta, reparte, prepara la oferta con la tarifa y escribe la tarjeta para Laura.
- La forma de leer y cambiar datos en la web: cada pantalla se entera sola de lo que ha dejado de valer, y cada petición dice para qué empresa es. Revisada en dos rondas; ningún bloqueante pendiente.
- Una primera planta para cualquier empresa: se le dicen los departamentos y quién hay, y sale una oficina amueblada en la que se puede llegar andando a cada asiento. La usarán el editor y el alta guiada.

## A medias

Esta rama tiene trabajo hecho que no está en `main`. Está subida.

| Rama               | Qué trae                     | Cómo está                                                |
| ------------------ | ---------------------------- | -------------------------------------------------------- |
| `spec/005-escaneo` | Paredes a partir de un vídeo | Revisada: no entra hasta cerrar dos fallos de privacidad |

Por dónde va está en su encargo, `docs/relevo/005-escaneo-tramo2.md`.

**El vídeo, medido con uno sintético de tres salas.** El 79 % de las paredes a menos de 25 cm (la vara es el 80) y el 98 % de lo dibujado existe. Lo que peor sale es el cristal, un 56 %. Puertas, 1 de 6: todavía no se buscan. El revisor midió las paredes por su cuenta y le sale lo mismo. No está probada la oficina entera de punta a punta, ni ningún vídeo real.

**El difuminado no está para usar un vídeo de verdad.** Tapa el 99,3 % de las caras, el 99,9 % de las pantallas y el 94,1 % de los papeles, contado en píxeles. El revisor encontró dos cosas peores que el número. Si el programa no consigue seguir la cámara, se para y deja en el disco fotogramas con letra que se lee. Y ninguna prueba se enteraría de que alguien quitara el difuminado. Hasta que las dos estén cerradas, solo vídeo sintético.

## Siguiente

Tres a la vez. La 301, la puerta y las aprobaciones, para que nada salga de la empresa sin permiso: hecha y en revisión. La 302, el correo con clientes, sobre ella. Y la primera mitad de la 305, las pantallas para ver lo que te espera, aprobar y parar. Todo, en `docs/ROADMAP.md`.

## Comprobado y no comprobado

|               |                                                                                                                                                                                                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Comprobado    | `pnpm verify`, `pnpm e2e`, `pnpm dev` (también que Ctrl+C lo para sin dejar procesos), `pnpm demo:task` y `pnpm demo:pulse` en este equipo, con Postgres 17 y Mailpit nativos. Las fronteras, el aislamiento, los contratos y el modelo simulado, además, saboteándolos a propósito |
| El 1/1/2027   | Lo que hay en `main`, con la 103, la 203 y la 205: `pnpm verify` en verde, 17 de 17, y en el navegador pasan 111, ninguna falla y 34 se saltan, que son las de capturas y medidas                                                                                                   |
| No comprobado | `infra/compose.yaml`: aquí no hay Docker. El workflow de GitHub: es opcional y no se ha lanzado                                                                                                                                                                                     |
| Sin saber     | Si un modelo de verdad hará el caso guía tan bien como el simulado. Se mide con la spec 206, y necesita la clave                                                                                                                                                                    |

## Este equipo

Desde el 31/12 se trabaja en otro portátil: Windows 11, i5-13420H con 8 núcleos, 16 GB de RAM, Intel UHD sin CUDA y 390 GB libres. Docker no arranca: Postgres y Mailpit van nativos, con `PARLIX_INFRA=native` en `.env.local`.

**Enchufado y con la pantalla encendida.** Al apagarse la pantalla, Windows entra en reposo aunque esté enchufado, y todo va hasta 50 veces más lento: las pruebas fallan por tiempo sin que haya nada roto. Con batería también se nota. Antes de una sesión larga, pon la pantalla y la suspensión en «Nunca».

**El antivirus frena las pruebas.** Revisa cada uno de los cientos de ficheros que crea Postgres por cada base de datos: `pnpm verify` tarda entre 5 y 8 minutos, y casi todo se va ahí. Excluir la carpeta `.infra` del repo en Seguridad de Windows debería acortarlo; no se ha probado, porque es un ajuste de Manuel.

Lo medido del vídeo es del equipo anterior, de 4 núcleos y 8 GB: una sala tarda casi cinco veces lo que dura; la oficina entera, algo más de una hora. Aquí no se ha repetido. No hace falta comprar nada por ahora: en el vídeo corto, ni unas distancias perfectas mejoran el resultado.

## Lo que hace falta de Manuel

El 31/12/2026 Manuel delegó en el orquestador las decisiones de producto y las ADRs. Quedan de su mano:

1. **La clave de OpenRouter**, en `.env.local` (copia `.env.example`). Hace falta para la 206, la 306 y cerrar la fase 3. El orquestador se la pide cuando toque. Hasta entonces, modelo simulado, y se ve en la pantalla.
2. **El vídeo de la oficina**, siguiendo `docs/guia-grabacion.md`. También se le pide cuando toque, y no antes de cerrar los dos fallos de privacidad de la 005.

Y se le sigue preguntando antes de gastar más de los topes, usar datos reales o escribir a alguien de verdad, y borrar datos, historial o ramas remotas.

## Dudas

- **Algo que se puede deducir mirando.** Quien no puede leer una tarea ve que alguien recibe una tarjeta. Si es la única pendiente, también puede ver cuándo se contesta. Parlix no lo calcula ni lo enseña, pero no se puede ocultar sin falsear lo que hace el orquestador.
- Lo decidido sin preguntar está en `docs/decisiones.md`.
