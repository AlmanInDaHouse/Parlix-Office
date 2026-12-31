# Estado

Al día a 31/12/2026. Lo lee Manuel y lo lee la siguiente. Lo que queda, en orden, está en `docs/ROADMAP.md`; cómo seguir, en `docs/PROMPT-SIGUIENTE-SESION.md`.

## Para probarlo

```
pnpm install && pnpm dev        abre http://localhost:5173/api/dev/entrar: entras como Marta
pnpm demo:pulse                 en otra terminal: cambia la base de datos y la oficina se mueve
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

La primera vez después de actualizar, rehaz la base de datos de ejemplo con `pnpm db:reset --si`: han cambiado las tablas de las cuentas y la planta. Una planta guardada nunca se pisa sola.

Si al arrancar dice que hay otro servidor de correo, es el Mailpit de antes del 31/12: `pnpm infra:down` y otra vez `pnpm dev`.

**El laboratorio**, `http://localhost:5173/lab`: la escena aislada, sin cuentas ni servidor. Todas las piezas, todos los estados, la hora del día, el tema, la vista desde arriba y una prueba de carga con 30 agentes y 300 objetos. Pulsa «Mover un agente» y luego «Pausa».

**Los componentes**, `http://localhost:5173/componentes`: de qué está hecha cada pantalla, en todos sus estados. Botones, campos, tablas, menús, diálogos y paneles.

**Sin conexión**: con la oficina abierta, para `pnpm dev` con Ctrl+C. A los pocos segundos lo dice, pone en gris lo que ya puede no ser verdad, y se puede seguir de una página a otra. Al arrancarlo de nuevo, vuelve solo.

## Hecho

**Fase 0 · Esqueleto.** Un cambio en la base de datos mueve una caja en la escena por SSE, y `pnpm verify` está verde.

**De la fase 1 · La oficina en 3D (001), ya en `main`.** La maqueta de Brisa Norte con su gente, sus agentes y sus nueve estados. Se arrastra, se acerca con la rueda o con dos dedos y se maneja con el teclado. La luz sigue la hora. Los agentes andan por pasillos y puertas hasta cualquier asiento. La vista desde arriba está hecha, pero de momento solo se enciende en el laboratorio: su botón llega con la segunda entrega de la 004.

**De la fase 1 · La interfaz (004), primera entrega, ya en `main`.** Lo que rodea a cada página: la navegación, la cuenta, el tema claro y oscuro, y la cartela con la planta, su versión y la conexión. Vale en el móvil y en el ordenador, y se maneja con el teclado. El revisor encontró cuatro bloqueantes; ya no queda ninguno. La lista, el organigrama y el editor tienen su página, que dice que están pendientes.

**De la fase 1 · El catálogo (002), ya en `main`.** Las 49 piezas tienen su dibujo: mesas, sillas, armarios, equipos, plantas y lámparas, a su medida real y con el color que se les ponga. De noche se encienden las lámparas y las pantallas. Cada una tiene su imagen, para elegirla en el editor. Con 300 objetos y 30 agentes andando va a 60 fotogramas por segundo a 1440 × 900 y a 55 a 1920 × 1080, los mismos que antes de tenerlas. Se ven todas en `/lab`, en la escena «Todas las piezas».

Para cerrar la fase 1 faltan el inspector, la lista y el organigrama (004), y el editor (003).

**De la fase 2 · Las cuentas (101).** Registro, invitaciones, cinco papeles y permisos por departamento. Una prueba ataca cada ruta con la sesión de otra empresa y falla si aparece una ruta sin atacar. Faltan las fichas (103) y las pantallas (104): hoy se entra por la dirección de arriba.

**De las fases 3 y 4 · Los trabajos largos y el correo que sale (102), ya en `main`.** Un trabajo puede durar días, y ni un reinicio ni un corte de la base de datos lo pierden o lo repiten. Los correos esperan en una bandeja y salen en segundos: si el proceso muere a mitad de un envío, no salen dos veces, y lo que no se puede saber se deja a una persona. Lo que se cancela o se retiene no sale. El único destino es Mailpit, en este ordenador. No se ve en pantalla: es la base de las tareas, las aprobaciones y el correo.

**De la fase 3 · Los documentos (202), ya en `main`.** Cada departamento tiene los suyos: Markdown, texto, CSV o PDF. Al buscar sale el apartado que contesta; en 19 de 20 preguntas, entre los tres primeros. Un agente solo encuentra lo de su departamento y lo común. En una oferta, cada precio dice de qué documento sale; el código comprueba que está ahí, hace las sumas y avisa cuando no está claro si ya llevaba el IVA. Falta la pantalla (205).

**De la fase 3 · Los agentes y sus límites (201), ya en `main`.** Cada agente tiene instrucciones, herramientas, nivel de autonomía y techo de gasto, y nadie puede darle más de lo que tiene arriba. El dinero se reserva antes de llamar al modelo; si no cabe, no se llama. Se puede parar a uno, a un departamento o a toda la empresa: en menos de dos segundos deja de trabajar, y un responsable no puede quitar la parada de quien lleva la empresa, ni esquivarla moviendo o borrando al agente. Se guarda, palabra por palabra, lo que tenía delante en cada turno. La conexión con OpenRouter está hecha y no se ha usado nunca: sin clave, contesta el modelo simulado. Falta la pantalla (205).

**Preparado para las fases 3, 4 y 6.** Todavía no hay nada de esto en pantalla.

- Contratos y API de agentes, tareas, chat, aprobaciones, traspasos, correo, documentos y equipos. Revisados en dos rondas: ocho bloqueantes en la primera, tres en la segunda, y ninguno pendiente.
- El diseño, en `docs/arquitectura.md`, y catorce specs: de la 201 a la 306, 601 y 602.
- Brisa Norte, completa: planta amueblada, doce equipos con su inventario en CycloneDX 1.6, once documentos y cuatro correos de clientes.
- El modelo simulado. Lee el mismo contexto que uno de verdad y hace el caso guía entero: lee el correo, pregunta lo que falta, reparte, prepara la oferta con la tarifa y escribe la tarjeta para Laura.
- La forma de leer y cambiar datos en la web: cada pantalla se entera sola de lo que ha dejado de valer, y cada petición dice para qué empresa es. Revisada en dos rondas; ningún bloqueante pendiente.
- Una primera planta para cualquier empresa: se le dicen los departamentos y quién hay, y sale una oficina amueblada en la que se puede llegar andando a cada asiento. La usarán el editor y el alta guiada.

## A medias

Estas ramas tienen trabajo hecho que no está en `main`. Lo comprobado es del 27/12; la 004 se está cerrando ahora.

| Rama               | Qué trae                                | Comprobado hoy                                                        |
| ------------------ | --------------------------------------- | --------------------------------------------------------------------- |
| `spec/004-lista`   | El inspector, la lista y el organigrama | Tipos y 26 pruebas de navegador: teclado, accesibilidad e inspector   |
| `spec/005-escaneo` | Paredes a partir de un vídeo            | Revisada: no entra. Dos fallos de privacidad, y falta el sí de Manuel |

La sesión se cayó mientras los tres carriles cerraban. No se perdió código, pero sí sus informes finales.

**El vídeo, medido con uno sintético de tres salas.** El 79 % de las paredes a menos de 25 cm (la vara es el 80) y el 98 % de lo dibujado existe. Lo que peor sale es el cristal, un 56 %. Puertas, 1 de 6: todavía no se buscan. El revisor midió las paredes por su cuenta y le sale lo mismo. No está probada la oficina entera de punta a punta, ni ningún vídeo real.

**El difuminado no está para usar un vídeo de verdad.** Tapa el 99,3 % de las caras, el 99,9 % de las pantallas y el 94,1 % de los papeles, contado en píxeles. El revisor encontró dos cosas peores que el número. Si el programa no consigue seguir la cámara, se para y deja en el disco fotogramas con letra que se lee. Y ninguna prueba se enteraría de que alguien quitara el difuminado. Hasta que las dos estén cerradas, solo vídeo sintético.

## Siguiente

Cerrar esas ramas, de una en una y con su revisor. Después, el caso guía, empezando por la 203. Todo, en `docs/ROADMAP.md`.

## Comprobado y no comprobado

|               |                                                                                                                                                                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Comprobado    | `pnpm verify`, `pnpm e2e`, `pnpm dev` (también que Ctrl+C lo para sin dejar procesos) y `pnpm demo:pulse` en este equipo, con Postgres 17 y Mailpit nativos. Las fronteras, el aislamiento, los contratos y el modelo simulado, además, saboteándolos a propósito |
| El 31/12      | La 102 y el arreglo de las paradas, juntos: `pnpm verify` en verde, 17 de 17, y `pnpm e2e` también: 59 pasan, ninguna falla y 22 se saltan, que son las de capturas y medidas                                                                                     |
| No comprobado | `infra/compose.yaml`: aquí no hay Docker. El workflow de GitHub: es opcional y no se ha lanzado                                                                                                                                                                   |
| Sin saber     | Si un modelo de verdad hará el caso guía tan bien como el simulado. Se mide con la spec 206, y necesita la clave                                                                                                                                                  |

## Este equipo

Desde el 31/12 se trabaja en otro portátil: Windows 11, i5-13420H con 8 núcleos, 16 GB de RAM, Intel UHD sin CUDA y 390 GB libres. Docker no arranca: Postgres y Mailpit van nativos, con `PARLIX_INFRA=native` en `.env.local`.

**Enchufado y con la pantalla encendida.** Al apagarse la pantalla, Windows entra en reposo aunque esté enchufado, y todo va hasta 50 veces más lento: las pruebas fallan por tiempo sin que haya nada roto. Con batería también se nota. Antes de una sesión larga, pon la pantalla y la suspensión en «Nunca».

Lo medido del vídeo es del equipo anterior, de 4 núcleos y 8 GB: una sala tarda casi cinco veces lo que dura; la oficina entera, algo más de una hora. Aquí no se ha repetido. No hace falta comprar nada por ahora: en el vídeo corto, ni unas distancias perfectas mejoran el resultado.

## Lo que hace falta de Manuel

1. **Decidir sobre el repo, que es público.** El 26/12 por la tarde era privado y desde las 23:15 lo ve cualquiera. Se subió el 27/12, cuando Manuel lo pidió, y seguía siendo público. Lo recomendable es ponerlo en privado, porque `docs/ENCARGO.md` cuenta el producto entero.
2. **La clave de OpenRouter**, en `.env.local` (copia `.env.example`). Hace falta para cerrar la fase 3. Hasta entonces, modelo simulado, y se ve en la pantalla.
3. **El vídeo de la oficina**, cuando pueda, siguiendo `docs/guia-grabacion.md`.
4. Opcional: `gh auth login`, si quiere que las revisiones salgan como PR en GitHub.

## Dudas

- **El inventario en Windows (ADR 013).** El encargo pide un script de PowerShell porque `cdxgen` no leía el hardware en Windows. Desde la versión 0.6 de su módulo `cdx-hbom`, sí. Propuesta para la fase 6: probarlo y, si va bien, ahorrarnos el script. No se cambia nada sin el sí de Manuel.
- **Una pieza de la ADR 004 que choca con la 006.** `@dbos-inc/vercel-ai` guarda cada respuesta del modelo en la base de datos de DBOS, que no separa empresas. En su lugar, la llamada al modelo será un paso nuestro, guardado bajo RLS. Propuesta: quitarla de la ADR 004. Sigue declarada, y sin usar, hasta que Manuel diga.
- **El vídeo, con otras piezas (ADR 004 y sección 10 del encargo).** Se pide PyTorch y `map-anything` para situar la cámara. Aquí PyTorch no carga sin actualizar Visual C++, y `map-anything` tarda 12,4 s por fotograma: más de 3,7 horas por oficina. Con OpenVINO y COLMAP es algo más de una hora, y la cámara sale a 1,5 cm en el vídeo corto. Propuesta: OpenVINO en lugar de PyTorch y Open3D en la ADR 004, y `map-anything` para cuando haya una gráfica. Sigue en su rama y no entra en `main` sin el sí de Manuel. Un dato para decidir: COLMAP lleva dentro SuiteSparse, que es GPL, y la usa al colocar las cámaras. Usarla aquí se puede; el día que esto se instale en casa de un cliente, hay que mirarlo.
- **Los formatos siguen en `/1` (ADR 007).** La ADR pide un `/2` ante un cambio incompatible. Dos formatos han cambiado antes de salir de este ordenador, y se ha preferido no numerar borradores. Desde la primera oficina real se cumple a la letra. Si Manuel lo quiere ya, se hace.
- **Algo que se puede deducir mirando.** Quien no puede leer una tarea ve que alguien recibe una tarjeta. Si es la única pendiente, también puede ver cuándo se contesta. Parlix no lo calcula ni lo enseña, pero no se puede ocultar sin falsear lo que hace el orquestador.
- Lo decidido sin preguntar está en `docs/decisiones.md`.
