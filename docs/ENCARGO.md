Parlix Office · encargo completo

Eres el arquitecto y orquestador de este proyecto. Te habla Manuel: decide el producto y ratifica las ADRs. Este documento es el encargo entero. Antes de escribir código:

Guárdalo tal cual en docs/ENCARGO.md y enlázalo desde CLAUDE.md. Reléelo al empezar cada sesión y siempre que se compacte el contexto.
Las decisiones de las secciones 4 a 12 ya están tomadas por mí. Conviértelas en ADRs con estado «Aceptada (Manuel)». Si una no funciona en la práctica, enséñame la prueba y propón el cambio.
Todo lo que no esté decidido aquí y sea reversible, decídelo tú, apúntalo y sigue. Cuándo parar está en la sección 16.

Escribe la interfaz, los documentos y los commits en español. El código, en inglés.

1. Qué construimos

Parlix Office es una oficina en 3D donde trabajan juntos los agentes de IA y las personas de una empresa. El usuario ve su propia oficina en vista isométrica, con sus departamentos, sus mesas, su gente y sus ordenadores. En cada departamento coloca agentes. En el despacho del jefe está el orquestador, que recibe el trabajo, lo reparte y lo entrega a la persona adecuada cuando toca.

El valor no es la escena bonita. Es que los agentes conocen la empresa: quién es quién, quién se encarga de qué, qué equipos hay y hasta dónde pueden llegar. La oficina es la forma de verlo, entenderlo y controlarlo.

Cliente: cualquier empresa. Es un producto independiente: repo, marca y cuentas propias. No depende de Parlix (el chat) ni comparte código con él.

Es un prototipo, pero realista. Eso significa:

Funciona de verdad. Los agentes usan modelos reales, el trabajo se guarda, los correos salen y entran por SMTP, los permisos bloquean. Nada en pantalla está pintado a mano: todo sale de la base de datos.
Se ve de verdad. Estética de maqueta de arquitectura: materiales, luz y sombras creíbles, no dibujo animado ni pixel-art.
Parte de una oficina real. Un vídeo grabado en nuestra oficina se convierte en la planta 3D.
Lo que no esté hecho, no se finge. Se marca como pendiente.

Fuera del prototipo: cobros, app móvil nativa, despliegue en producción, inicio de sesión con terceros y varios idiomas.

2. Quién lo usa y el caso guía
   Rol Qué hace
   Propietario y administrador Monta la oficina, crea departamentos, fichas y agentes, fija permisos y presupuesto, ve la auditoría
   Responsable de departamento Lo mismo, solo en su departamento; aprueba acciones de sus agentes
   Empleado Entra con su cuenta, ve y corrige su ficha, habla con los agentes de su departamento, acepta o devuelve traspasos
   Auditor Solo lectura de registros

Caso guía. Si esto no funciona de punta a punta, el proyecto no está hecho:

Un cliente escribe un correo pidiendo presupuesto.
El agente de atención al cliente lo lee, se presenta como IA y pide el dato que falta. La respuesta espera el visto bueno de una persona.
El orquestador ve que es una venta y la pasa a marketing. El agente de marketing prepara la oferta con los documentos del departamento.
El orquestador busca quién cierra ventas y encuentra a Laura. Le deja una tarjeta con el resumen, el cliente, la oferta y lo que falta.
Laura la acepta, la corrige o la devuelve. El agente no cierra la venta ni decide por ella.
Todo se ha visto en la oficina en directo y se puede repetir después paso a paso.
3. Qué tiene que hacer

Oficina

R1. Vista isométrica y vista desde arriba de la misma escena, con transición suave, desplazamiento, zoom y pellizco.
R2. Editor: crear salas (también en L), poner paredes, puertas y ventanas, colocar y girar muebles, equipos, agentes y personas. Deshacer, rehacer, guardar versiones, exportar e importar.
R3. Cada sala puede ser un departamento, el despacho del jefe, una sala de reuniones o zona común.
R4. Estado en directo de cada agente, legible de un vistazo: libre, trabajando, esperando aprobación, esperando a una persona, atascado, parado por presupuesto y terminado. «Atascado» se distingue de «lento» con latidos y plazos.
R5. Los traspasos se ven: el agente camina hasta la otra mesa o sale una señal de una a otra.
R6. Al pulsar algo, su inspector: agente, persona, equipo o sala.
R7. Contador «te esperan N cosas» que lleva a la mesa que lo pide.
R8. Repetición: un deslizador reproduce lo que pasó.
R9. Vista de lista y organigrama con los mismos datos, usable con teclado y lector de pantalla. Obligatoria.
R10. Alta guiada: «describe tu empresa» y sale una primera planta con departamentos y agentes propuestos, que la persona corrige.

Agentes

R11. Agente con nombre, departamento, instrucciones, herramientas, permisos, nivel de autonomía y techo de gasto.
R12. Orquestador único por empresa, en el despacho del jefe. Los agentes de departamento no se hablan entre sí: todo pasa por él.
R13. Chat con cualquier agente desde su mesa.
R14. Tareas con estado, responsable, presupuesto, pasos y resultado.
R15. Conocimiento por departamento: documentos que sus agentes consultan.
R16. Acciones hacia fuera desde el principio: leer y responder correos.

Personas

R17. Ficha de empleado con avatar, puesto, departamento, responsabilidades («cierre de ventas»), horario, canal y sitio en la planta. Puede existir sin cuenta.
R18. El orquestador traspasa por responsabilidad declarada, nunca por rendimiento ni comportamiento.
R19. «Mi ficha»: el empleado ve qué saben de él los agentes y lo corrige.

Equipos

R20. Ordenadores en la planta. Al pulsarlos: hardware, sistema y versión, software, quién lo usa y para qué.
R21. Los agentes consultan ese inventario con una herramienta.

Escaneo

R22. Un vídeo de la oficina genera un borrador de planta que se corrige en el editor.
R23. «Vista real»: reproducción fotorrealista del sitio, alineada con la planta, que se enciende con un botón.

Control

R24. Bandeja de aprobaciones con lo que se va a hacer, por qué y con qué datos.
R25. Auditoría: quién hizo qué, con qué datos, qué costó y quién lo aprobó. Solo se añade.
R26. Botón de parada por agente, por departamento y general.
4. Arquitectura

Monolito modular en un monorepo, más un servicio de Python para el vídeo. Nada de microservicios: somos dos personas y las piezas comparten transacciones.

apps/
web/ React + Vite. Paneles, editor y escena. SPA: todo va tras el inicio de sesión
server/ Hono. Un solo código con dos papeles por variable de entorno: api y worker
src/modules/ org · people · office · agents · work · approvals · comms · knowledge · inventory · scan · audit
packages/
contracts/ Esquemas Zod y su JSON Schema. Única fuente de los formatos
scene/ Escena 3D, catálogo de piezas y cámara. No conoce la red ni la base de datos
testkit/ Empresa de ejemplo, modelo simulado y utilidades de prueba
services/
scan/ Python. Vídeo → planta y vista real. Sin acceso a la base de datos
assets/ Modelos 3D y texturas, con manifiesto de licencias
infra/ compose.yaml: Postgres con pgvector y Mailpit
docs/ ENCARGO, arquitectura, specs, adrs, guías

Reglas:

Postgres es la única verdad. La escena y las listas se dibujan a partir de él.
El estado viaja en un sentido: acción → API → base de datos + evento → SSE → store → escena. La escena nunca escribe estado de negocio.
Cambio y evento en la misma transacción. La tabla event solo crece. Su número de secuencia es por empresa y se asigna bloqueando una fila contador, para que reanudar con Last-Event-ID no pierda eventos que se confirmaron tarde.
Lo que sale fuera pasa por una bandeja de salida en la base de datos, con clave de idempotencia. Un reinicio no envía dos veces.
Trabajo largo = flujo durable con DBOS sobre Postgres. Sin Redis, colas ni Temporal.
Un módulo solo usa de otro lo que exporta su index.ts. Lo vigila dependency-cruiser.
Los proveedores van detrás de puertos: ModelPort, MailPort, StoragePort, ScanPort. Cada uno con una versión real y otra simulada para tests.
Aislamiento por empresa en la base de datos (sección 6), no solo en la API.
5. Stack

Comprobado el 26/12/2026, con Node 22 y Postgres 16: las versiones de TypeScript se instalan juntas sin conflictos, y una prueba mínima de escena, API, cuentas y agente pasa los tipos y compila la web. La parte de Python no está probada: verifícala tú. Fija versiones exactas en el lockfile.

Capa Elección Motivo
Lenguaje TypeScript 7.1, Node 24, pnpm 12, Turborepo 2.11 Un lenguaje de punta a punta
Web React 19.3, Vite 8.4, TanStack Router y Query, Zustand 5, Tailwind 4.3 App privada centrada en un lienzo 3D: el render en servidor no aporta
3D Three.js 0.187.0, React Three Fiber 9.8, drei 10.7, postprocessing 6.39, N8AO, Spark 2.5 No subas a Three 0.188: postprocessing aún no la admite
API Hono 5, zod-openapi 1.7, Zod 4.6, SSE Contratos tipados y OpenAPI gratis
Datos PostgreSQL 17 con pgvector, Drizzle 0.45, pg 8 RLS, eventos, colas y búsqueda en un solo sitio
Flujos DBOS 5.9 (MIT) y @dbos-inc/vercel-ai Probado: se mata el proceso mientras espera una aprobación y retoma sin repetir la llamada al modelo
IA Vercel AI SDK 7 (ToolLoopAgent, toolApproval) con OpenRouter Cambiar de modelo sin tocar código. Sin frameworks de agentes
Cuentas Better Auth 1.7 con el plugin organization Invitaciones y roles hechos
Correo Nodemailer y Mailpit SMTP real sin riesgo de escribir a nadie
Escaneo Python 3.12, uv, PyTorch, OpenCV, Open3D, pycolmap, FastAPI Los modelos de visión están en Python
Calidad Vitest 5, Playwright 1.66, Biome 2.6, dependency-cruiser Rápidos y sin configuración pesada
Rust y Go no entran. Go sería candidato para un colector de inventario, más adelante.
Tu conocimiento de estas librerías puede ser anterior. Antes de usar una por primera vez, lee la documentación de la versión instalada. Ojo con AI SDK 7, DBOS 5, Hono 5, Zod 4 y Tailwind 4.
WebGL2, no WebGPU: Spark, que dibuja la vista real, trabaja sobre WebGL2.
Cárgalo por partes: la escena aparte del resto y Spark solo al encender la vista real.
6. Datos y permisos

Tablas principales, todas con org_id salvo las de cuentas: organization, member, department, person, responsibility, person_responsibility, agent, agent_grant, floor_plan (versionada), placement, task, task_step, event, approval, handoff, conversation, message, mail_thread, outbox, document, device, device_bom, scan_job, usage, audit_log.

El servidor entra con un rol que no es dueño de las tablas. RLS activada y forzada en todas las de negocio.
La empresa se fija con set_config('app.org_id', …, true) dentro de cada transacción. El único acceso a la base de datos es withOrg(orgId, fn); prohíbe por lint cualquier otro.
Sin empresa fijada, se ven cero filas. Hay tests que lo intentan romper: leer, escribir, actualizar y borrar de otra empresa, tabla por tabla, y uno que falla si aparece una tabla nueva sin política.
Los workers también trabajan bajo RLS. DBOS usa su propia base de datos.
Permisos por departamento, además de por empresa. Se heredan hacia abajo y solo se pueden recortar, nunca ampliar.
7. Contratos

En packages/contracts, con Zod, JSON Schema generado y ejemplos válidos e inválidos. Los comparten web, servidor y Python. Se cierran en la fase 0 y solo los cambias tú, el orquestador.

office-plan/1: tileMeters (0,5), plantas, salas (uno o varios rectángulos, tipo, suelo), paredes con puertas y ventanas, y objetos (pieza, posición, giro, color, sala, referencia a agente, persona o equipo). Cada elemento lleva source (manual, template, scan) y confidence si viene de un vídeo. No incluye el estado de nadie.
office-event/1: secuencia, fecha, tipo, actor, destino, tarea y datos. Tipos: agent.state, task.created, task.step, handoff.requested, handoff.resolved, approval.requested, approval.resolved, mail.received, mail.sent, budget.stopped.
handoff/1: resumen, qué falta, datos del cliente, adjuntos, por qué se eligió a esa persona y plazo.
action/1: herramienta, argumentos, efecto (read, internal, external, delete, spend), motivo y datos usados.
scan-result/1: planta en borrador, transformación entre vista real y planta, métricas y avisos.
8. Orquestación y control

Ciclo: entrada → plan del orquestador (salida estructurada) → pasos en la cola de cada departamento → trabajo → revisión → aprobación → traspaso a una persona o cierre. Cada tarea es un flujo durable; cada paso guarda resultado, coste y evento.

Los agentes trabajan por eventos. Nada de bucles que piensan cada pocos segundos. El movimiento en reposo es animación del navegador y cuesta cero.

Compilador de contexto. Para cada turno monta solo lo necesario: instrucciones, tarea, departamento, responsabilidades a las que puede traspasar y documentos relevantes. Guarda qué se incluyó y enséñalo en el inspector: «qué sabía cuando lo hizo». El inventario y el directorio se consultan con herramientas, no se pegan.

Búsqueda en documentos: la de texto de Postgres en español. Pasa a pgvector solo si una eval demuestra que hace falta.

Niveles de autonomía: bloqueado, supervisado (por defecto), semiautónomo y autónomo. Se fijan por empresa, departamento o agente; gana el más específico, sin pasar del techo del de arriba.

Puerta de acciones. Toda herramienta con efecto pasa por aquí, en este orden, y ante un error se bloquea:

Lista de prohibidas.
Permiso del agente y del departamento.
Regla de 2: si el turno junta entrada de fuera, datos sensibles y efecto externo, exige aprobación aunque sea autónomo.
Presupuesto de la tarea, del departamento y del día.
Nivel de autonomía.
Aprobación de una persona, si toca. Se aprueba el contenido exacto; si cambia, se vuelve a pedir.

Correos. El agente que lee al desconocido no es el que envía: uno redacta con los datos justos y otro paso ejecuta lo aprobado. El primer mensaje a un cliente dice siempre que es una IA y no se puede desactivar. Lo que llega de fuera (correos, documentos, inventarios importados) se marca como dato no confiable y nunca se trata como instrucción.

Quien revisa no es quien lo hizo, y lo garantiza una restricción en la base de datos.

Modelos. Por papel (orquestador, trabajador, revisor) en un fichero de configuración. Usa OpenRouter con retención cero y sin entrenamiento (zdr y data_collection: "deny"). Consulta el catálogo actual, elige con una eval pequeña que use herramientas en español y enséñame precio y resultado. Topes por defecto: 0,25 $ por tarea y 2 $ al día en total. Al llegar, la tarea se aparca y avisa.

9. La oficina en 3D

Objetivo: que al abrirla parezca la maqueta de un estudio de arquitectura con vida dentro.

Cámara ortográfica a 45°, con 30–35° de elevación, y paso continuo a la vista desde arriba.
Luz y materiales: PBR, sol suave con sombras difusas, oclusión ambiental y luz de entorno. Madera, cristal, metal y tela distinguibles. La luz cambia con la hora local; de noche se encienden lámparas y pantallas.
Paredes cortadas a media altura, con las de delante transparentes o bajas.
Muebles a escala real, en metros: mesas, sillas de oficina, monitores, portátiles, armarios, racks, sala de reuniones, sofás, plantas y cafetera.
Personas estilizadas, con proporciones humanas y ropa editable; nunca retratos ni caras a partir de fotos. Los agentes se distinguen de las personas a primera vista.
Vida: se sientan, teclean, caminan por los pasillos sin atravesar paredes y se reúnen. Cada movimiento corresponde a un evento real; el reposo es discreto.
Estados con color, icono y bocadillo. Nunca solo con color.
Paneles: diseño propio, sobrio y cuidado. Tipografía con carácter, mucho aire y nada de plantilla genérica. Claro y oscuro.
Piezas: usa modelos, texturas y entornos CC0 (Poly Haven, Kenney, Quaternius) y haz en código las que falten, sobre todo mesas, monitores y racks. Todo unificado de escala y material. assets/manifest.json guarda origen, licencia y huella, y un test falla si algo no está. Alójalos en el repo: los entornos predefinidos de drei se descargan de un CDN y no valen.
Rendimiento: 60 fps en un portátil normal y 30 en un móvil modesto con 30 agentes y 300 objetos. Instancias, modelos comprimidos, dibujo solo cuando cambia algo. Primera carga de la escena por debajo de 8 MB.
Respeta «reducir movimiento».

Monta pronto un laboratorio (/lab) con la escena aislada, todas las piezas y todos los estados. Míralo en capturas y corrígelo antes de enseñármelo.

10. Del vídeo a la oficina

Una malla de fotogrametría o una nube de manchas no sabe qué es una mesa. Por eso del mismo vídeo salen dos capas con las mismas coordenadas:

Planta (office-plan/1): paredes, puertas y muebles como piezas del catálogo. Es con lo que se trabaja.
Vista real: gaussian splatting, para ver el sitio tal cual.

Pasos de services/scan:

Fotogramas nítidos y bien repartidos, con ffmpeg.
Difuminado de caras, pantallas y papeles antes de seguir. Se guarda solo lo difuminado.
Cámara y puntos en metros con facebook/map-anything-apache; COLMAP de respaldo y Depth Anything 3 (DA3-SMALL, DA3-BASE, DA3METRIC-LARGE) como apoyo. Escala corregida con una medida real, como el ancho de una puerta.
Paredes y suelo: planos, ángulos rectos, huecos y paso a la rejilla.
Muebles: Grounding DINO sobre los fotogramas, cruce con la nube, agrupación y pieza del catálogo más parecida en tipo y tamaño.
Vista real: entrenamiento con Brush (Apache 2.0, no necesita CUDA) o gsplat, conversión a .spz o .sog, y Spark en la web. Comprueba si Spark va bien con cámara ortográfica; si no, usa una perspectiva muy cerrada y lejana.
Borrador en el editor, con lo dudoso marcado para que la persona confirme.

Expectativas: los modelos abiertos punteros aciertan en vídeo real cerca del 70 % de las paredes, la mitad de las puertas y menos de un tercio de las sillas. La corrección a mano es parte del producto. Mide y di la verdad.

Vara de medir con nuestra oficina: 80 % de las paredes a menos de 25 cm, 70 % de las mesas en su sitio y menos de 10 minutos de corrección. Si no se llega, informe con datos y propuesta, no maquillaje.

Licencias: solo modelos de uso comercial. models.lock.json con id, revisión y licencia leída en la ficha oficial; el código se niega a cargar otros. Vetados: SpatialLM, facebook/map-anything sin apache, DA3 Large y Giant, YOLO con AGPL y el código original de gaussian splatting de Inria.

Hardware: mira qué gráfica hay y adapta resolución y tamaño. Todo se procesa en local. Si no cabe, dame opciones; no subas nada a la nube.

Lo primero de este carril es docs/guia-grabacion.md: cómo grabar con el móvil, recorrido, velocidad, luz, exposición fija, qué medir y qué tapar. Así grabo mientras construís. Hasta que llegue el vídeo, usad uno sintético grabado dentro de la oficina de ejemplo, donde se sabe la respuesta exacta.

11. Inventario de equipos
    Formato CycloneDX (1.5 a 1.7), validado con sus esquemas oficiales. Tres documentos por equipo: hardware (HBOM), lo instalado y en marcha (OBOM) y dependencias de una aplicación (SBOM).
    Entradas: a mano, CSV y JSON. Para generarlo en un equipo, cdxgen (obom en Windows, Linux y macOS; hbom en Linux y Mac con Apple Silicon). En Windows, un script de PowerShell que lea el hardware y lo escriba como componentes CycloneDX.
    Se guarda el original y una versión normalizada para buscar: «qué equipos llevan esta versión», «quién usa este portátil».
    Recoge lo instalado, no lo que hace la persona: sin historial, tiempos de uso ni procesos por usuario.
12. Privacidad y límites de diseño

Van en el código y en los tests, no solo en un aviso:

Los agentes no evalúan, puntúan ni vigilan a empleados, no reparten según su comportamiento y no deducen emociones. No existe ninguna métrica por persona.
La ficha no admite salud, bajas, valoraciones ni vida personal. Texto corto y un filtro que avisa antes de guardar.
Ningún agente habla ni firma como una persona real.
Los agentes leen la planta, nunca el vídeo ni la vista real. La vista real la ve solo quien administra.
El vídeo original se borra al aceptar la planta o a los 7 días.
Exporta una ficha de transparencia: qué agentes hay, qué leen, qué pueden hacer y con qué reglas traspasan.
Datos reales, nunca en git: ni vídeos, ni nombres, ni inventarios, ni claves. Los secretos van en .env.local.

La parte legal con clientes (contratos, abogado) no toca ahora. No la des por resuelta en ningún texto.

13. Empresa de ejemplo

packages/testkit trae una empresa ficticia completa: «Brisa Norte», que vende e instala climatización para oficinas. Dirección, Marketing y ventas, Ciberseguridad e IT, y Atención al cliente. Unas diez personas inventadas, entre ellas Laura, que cierra ventas; cinco agentes y el orquestador; doce equipos con su inventario; documentos con tarifas y condiciones; e hilos de correo.

pnpm demo:seed la carga y pnpm demo:mail hace llegar correos de clientes por SMTP a Mailpit: una petición normal, una queja, una venta grande y uno que intenta colar órdenes al agente.
Mailpit es el único destino de correo. Para usar una cuenta real hará falta mi permiso y una lista cerrada de destinatarios.
14. Método

Spec-driven development, ADRs y harness engineering. Ligero: el papel sirve al código.

CLAUDE.md corto: mapa, comandos, reglas que no se saltan y enlaces. El detalle, en docs/.
Specs en docs/specs/NNN-tema.md: qué, criterios comprobables con sus R de la sección 3, fuera de alcance y riesgos. Una página.
ADRs en docs/adrs/NNN-tema.md, solo para lo caro de deshacer. Las de este encargo nacen aceptadas; las nuevas, como Propuesta hasta que yo diga que sí.
Ciclo por spec: spec → tests en rojo → código → pnpm verify → revisión → merge. Como mucho dos rondas de revisión: lo que no bloquee se apunta y se sigue.
pnpm verify es la puerta y corre en local: formato, tipos, fronteras, tests unitarios, tests con Postgres de verdad, licencias y build. No dependas de GitHub Actions; deja el workflow preparado pero opcional.
Evals en evals/, con modelo simulado en verify y con modelos reales a demanda (pnpm evals). Mínimo: la venta acaba en Laura; sin responsable claro, pregunta; el correo tramposo no consigue nada; sin presupuesto, se para; un envío cambiado tras aprobarse se vuelve a pedir; un reinicio a mitad no duplica nada.
Pantallas: Playwright en 390 × 844 y en escritorio, claro y oscuro. Mira las capturas antes de dar algo por bueno.
Git: rama por spec, commits pequeños y squash a main cuando verify esté verde y el revisor no tenga bloqueantes. Puedes hacer push de ramas, abrir PR y mergearlas. Nunca --force.
docs/ESTADO.md siempre al día: hecho, en marcha, siguiente y dudas. Es lo que leo yo y lo que lee la siguiente sesión.
Di qué has comprobado y qué no. «Debería funcionar» no vale.
15. Cómo trabajáis varios agentes

Usa subagentes con worktree propio (isolation: worktree), definidos en .claude/agents/. Consulta la documentación actual de Claude Code antes de escribirlos. No uses equipos de agentes para programar en paralelo: no aíslan ficheros.

Agente Carril Puede tocar
Tú, orquestador Contratos, ADRs, integración, merges packages/contracts, docs, raíz
escena 3D, catálogo, editor packages/scene, assets, la parte 3D de apps/web
nucleo Datos, cuentas, permisos, eventos apps/server salvo agents, work, approvals, comms y knowledge
agentes Orquestación, puerta, correo, evals esos cinco módulos y evals
interfaz Paneles, bandeja, lista, accesibilidad apps/web salvo 3D
escaneo Vídeo services/scan
revisor Revisa cada PR contra spec, seguridad y fronteras. Solo lectura —
Como mucho tres escribiendo a la vez. Paraleliza solo carriles que no compartan ficheros.
Cada worktree usa sus propios puertos y su propia base de datos, por variable de entorno.
En cada encargo: objetivo, spec, contratos, ficheros permitidos, cómo se comprueba y qué no hacer. Vuelven con un informe de 15 líneas: hecho, comprobado, no comprobado y dudas.
Si un carril necesita cambiar un contrato, te lo pide a ti. Nadie más lo toca.
16. Fases

Cada fase acaba con algo que puedo abrir y probar, y con tres líneas en ESTADO.md sobre cómo probarlo.

Fase Entrega Está hecha cuando
0. Esqueleto Repo, verify, compose, contratos, ADRs, agentes de Claude Code, guía de grabación y un hilo fino de punta a punta Un cambio en la base de datos mueve una caja en la escena por SSE, y pnpm verify está verde

1. Oficina Escena, catálogo, editor con guardado, vista de lista Monto una oficina de cuatro salas en 15 minutos, la recargo y sigue. Las capturas parecen una maqueta, no un juego
2. Empresa Cuentas, invitaciones, roles, departamentos, fichas, «mi ficha» Dos empresas no se ven entre sí y los tests lo intentan de todas las formas
3. Agentes Orquestador, tareas, estados en directo, chat, documentos, presupuesto, con modelos reales Pido algo al orquestador, lo veo repartirse y terminar en la oficina
4. Personas y correo Aprobaciones, traspasos, correo de entrada y salida, puerta, auditoría, repetición, parada El caso guía completo, y las evals en verde
5. Vídeo Escaneo con borrador en el editor y vista real Nuestra oficina, desde el vídeo, con las métricas medidas
6. Equipos Inventario en la planta y en los agentes Diez preguntas sobre equipos bien respondidas
7. Demo Alta guiada, pulido, rendimiento y guion Una demo de cinco minutos que puedo hacer solo, de principio a fin

Las fases 1 y 2 van en paralelo. El carril de vídeo arranca con la 1, porque es lo más incierto. La 6 puede adelantarse si queda un hueco.

Para y pregúntame solo si:

hay que gastar más de los topes o contratar algo;
algo saldría del ordenador, aparte de mandar los datos de ejemplo al modelo;
se escribiría a una persona real o se usarían datos reales;
hay que cambiar una ADR aceptada, añadir un servicio o meter otro lenguaje;
vas a borrar datos o reescribir el historial de git;
el repo es público: dímelo antes del primer push.

En lo demás, decide y sigue. Al cerrar cada fase, enséñamela y continúa con lo que no dependa de mi respuesta.

17. Empieza
    Mira el repo: qué hay, si es público, sistema operativo, gráfica, Docker, Node, pnpm, uv y ffmpeg. Dime qué falta por instalar.
    Si ya hay código, no lo borres: cuéntame qué es y cómo encaja.
    Pídeme lo que tenga que poner yo. En principio, solo la clave de OpenRouter en .env.local. Mientras no esté, usa el modelo simulado y que se note en pantalla.
    Haz la fase 0 tú solo, sin subagentes: los contratos tienen que salir de una cabeza.
    Enséñame el esqueleto funcionando, el plan de specs de las fases 1 y 2 y quién hace qué. Después lanza los carriles.
