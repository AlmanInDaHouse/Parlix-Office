# Decisiones pequeñas

Lo que decide el orquestador sin preguntar, porque se puede deshacer. Lo caro de deshacer va en `docs/adrs`.

## Fase 0 · 26/12/2026

**Infraestructura sin Docker.** En este equipo no hay Docker, y pide permisos de administrador y buena parte de la memoria. `pnpm infra:up` usa `infra/compose.yaml` si Docker está en marcha y, si no, arranca Postgres 17 y Mailpit nativos en `.infra/`. Los binarios nativos no traen pgvector; no hace falta mientras la búsqueda sea la de texto.

**Los programas que faltaban, en la carpeta del usuario.** Node 24, pnpm, uv y ffmpeg están en `~/.local`, con su huella comprobada, sin administrador y sin tocar el PATH. Para quitarlos basta con borrar esos ficheros.

**Paquetes con el nombre `@office/*`.** Para que nadie piense que comparten código con Parlix, el chat.

**Migraciones en SQL escrito a mano.** RLS, papeles y funciones no salen bien de un generador. Drizzle se usa solo para consultar, y una prueba compara sus tablas con las de verdad.

**El servidor no se compila.** Node 24 ejecuta TypeScript directamente.

**Papel `all`.** Además de `api` y `worker`, un modo que hace los dos en un proceso, para desarrollar con menos memoria.

**«Va lento» y «parado» acompañan al estado, no lo sustituyen.** R4 pide siete estados. Un agente parado con el botón (R26) puede estar en cualquiera de ellos, y al reanudarlo hay que saber en cuál.

**Nadie puede estar en la planta sin existir en la empresa.** Se comprueba al guardar. Al recuperar una versión antigua, quien ya no está se queda fuera y la nota lo dice. Al borrar una ficha, sale de la planta en la misma transacción.

**Un envío dudoso no se repite solo.** Si el proceso muere entre enviar y apuntarlo, lo resuelve una persona (ADR 003). Es la lectura prudente de «un reinicio no envía dos veces».

**El correo real no se activa con una variable.** El puerto de correo solo conecta con este ordenador. Quitar ese límite es un cambio de código, con permiso.

**Turnos para lo pesado.** `pnpm verify` y `pnpm e2e` hacen cola entre todos los worktrees. Con 8 GB, dos navegadores a la vez tiran el equipo. Lo que dura dos o tres minutos pasa delante de lo largo, porque `verify` llegó a esperar 45 minutos para trabajar dos. Nadie se queda esperando sin fin: una orden que ya lleva una hora no deja pasar a nadie.

**Tres carriles escribiendo, como dice el encargo.** El máximo de 15 agentes se entiende como techo contando revisores. Con esta memoria, más de tres irían más lentos, no más rápidos. Medido el 27/12 durante una hora, con tres carriles y sus revisores: la cola de lo pesado, ocupada el 100 % del tiempo, casi cinco órdenes esperando de media, y la memoria libre bajó a 0,1 GB.

**Los carriles no tienen acceso a los conectores de la cuenta.** Solo a ficheros, terminal y web. No necesitan ni correo ni otros servicios.

**Sin PR por ahora.** `gh` no está instalado y abrir PR necesita una sesión de GitHub. Las ramas se revisan en local con el revisor, entran en `main` con squash y se suben. Con `gh auth login` pasarían a ser PR.

**Autor de los commits.** `AlmanInDaHouse` con la dirección anónima de GitHub, solo en este repositorio.

**Una sola tipografía, Archivo.** Variable y con licencia abierta, alojada con la web. Se usa la 5.3.1: la 6.0.0 salió un día antes de elegirla.

## Fases 3 y 4 · 27/12/2026

El diseño entero está en `docs/arquitectura.md`, «Cómo trabaja un agente». Aquí, lo que admite discusión.

**El orquestador nombra una responsabilidad, no a una persona.** Quién la tiene lo mira el código. Así no hay forma de que un modelo elija a alguien por otro motivo.

**Nadie con herramientas lee las palabras de un cliente.** Ni el orquestador, ni el chat. Reciben una lectura en datos. Se pierde matiz; a cambio, un correo tramposo no tiene a quién convencer. La persona sí lee el original.

**La regla de 2 es más estricta de lo mínimo.** «Datos sensibles» se entiende como todo lo que no sea público, así que un agente autónomo que ha leído la tarifa también pide permiso para escribir fuera. Lo que escribió un cliente no cuenta como secreto para ese mismo cliente; para otro, sí.

**Una respuesta pendiente de aprobar no para el resto.** Mientras alguien mira el correo de atención, marketing ya prepara la oferta.

**Revisa el orquestador, con otro modelo.** Es otro agente y otro modelo distinto de quien lo hizo. No hace falta un séptimo agente en la oficina.

**Quien corrige un envío puede aprobarlo.** El autor de la acción sigue siendo el agente. En una empresa de una sola persona, lo contrario impediría corregir nada. Queda en la auditoría.

**Aceptar un traspaso cierra la tarea para los agentes.** Desde ahí la lleva la persona. Si el cliente vuelve a escribir, empieza otra tarea en el mismo hilo.

**Una parada general no borra las individuales.** Al reanudar la empresa, quien estaba parado a propósito sigue parado.

**El chat es privado.** Ni responsables ni administradores lo leen.

**Permisos nuevos.** `tasks.request` (pedir algo al orquestador): propietario, administrador y responsable. `work.read` (leer tareas, documentos y correos): propietario, administrador y auditor en toda la empresa; responsable y empleado, en sus departamentos.

**Una persona sin cuenta también recibe traspasos.** Los resuelve por ella su responsable, y consta.

**Elegir a alguien para una responsabilidad que no tenía la apunta en su ficha.** Lo hace una persona con permiso para cambiar fichas, se le avisa antes, y quien la recibe la ve en «mi ficha». La alternativa era admitir traspasos «porque lo dijo alguien», y ADR 014 solo admite lo declarado.

**El orquestador no espera en la mesa de nadie.** Deja la tarjeta y vuelve. Si se quedara, toda la oficina vería cuánto tarda cada persona en contestar.

**La auditoría no se filtra por persona.** Dice quién hizo cada cosa y se lee entera, con filtros por agente, tarea, departamento y asunto. Un filtro por persona sería un registro de actividad de cada empleado. Si un día hace falta para investigar un incidente, se añade con permiso propio.

**Un correo de clientes por empresa.** Con el agente que lo lee. Más direcciones, cuando haga falta.

**Un documento largo se lee por partes** de 12.000 caracteres. Entero podría gastar el presupuesto de la tarea en una sola lectura.

**El día del presupuesto se cuenta en hora de Madrid.** Para todas las empresas, de momento.

**Poder leer una tarea no abre los documentos que usaron sus agentes.** Alguien de Atención sigue una venta de principio a fin, pero no ve los márgenes que solo puede abrir Ventas. Ve que había una pieza reservada.

**Lo instalado en un ordenador no lo ve toda la empresa.** Los programas de alguien pueden decir cosas suyas: un lector de pantalla, por ejemplo. Lo ven esa persona y quien lleva los equipos de su departamento. Qué equipo es, de quién y con qué sistema, todos.

**Los formatos siguen en `/1` hasta que alguien guarde algo de verdad.** La ADR 007 pide un `/2` ante un cambio incompatible. `action` y `office-event` han cambiado antes de salir de este ordenador, y lo único guardado con la forma anterior son bases de datos de prueba, que se rehacen con `pnpm db:reset --si`. Desde la primera oficina real, la regla se cumple a la letra.

**La contraseña se elige después de abrir el correo, no antes.** Al registrarse se pide solo la dirección. Si se pidiera también la contraseña, quien escribiera el correo de otra persona dejaría puesta la suya, y ella la confirmaría sin saberlo. El revisor lo hizo. El mismo enlace sirve para quien la ha olvidado.

**Cada petición dice para qué empresa es.** Antes valía «la última que abriste»: con dos ventanas, o al perder una empresa mientras se miraba, lo que se pedía en una acababa en la otra. El revisor invitó así a una administradora a la empresa equivocada.

**La ventana no se recarga sola.** Si no llega el fichero de una página, se dice en su sitio y lo demás sigue ahí. El router la recargaba entera, y sin conexión eso dejaba la página de error del navegador. El revisor lo hizo. «Volver a cargar» mira antes si hay servidor.

**Mover una pared no es un evento.** Los cambios de planta, fichas y departamentos no viajan por el canal en directo. La ventana que los hace se pone al día sola; las demás, al volver a ellas. Así el canal solo cuenta lo que hacen los agentes, que es lo que se repite después.

**Los ficheros, en disco y no en la base de datos.** Documentos y vídeos van a `data/`, detrás de un puerto. Quién puede abrir cada uno lo dice su fila, que sí está en Postgres y bajo RLS.

**DBOS, solo dentro de `src/worker`.** Quien escribe un flujo usa `src/flows`, que es nuestro. Así nadie guarda por descuido datos de una empresa en la base de DBOS, que no las separa, y cambiar de motor sería cambiar una carpeta. Por lo mismo no se usa `@dbos-inc/vercel-ai`, que la ADR 004 nombra: guarda ahí cada respuesta del modelo. La llamada al modelo es un paso nuestro, bajo RLS.

**La consola dice qué falla, y nunca con qué datos.** El mensaje de un error de la base de datos lleva dentro lo que se iba a guardar: un correo entero, un documento, un enlace para entrar. `src/report.ts` escribe el tipo de error, su código, la tabla y el sitio del código, y nada más. Todo lo que el servidor escribe en la consola pasa por ahí.

**Ante la duda sobre el IVA, un aviso.** La oferta suma el IVA sola, así que un precio que ya lo lleva se cobraría con él dos veces. Hay demasiadas formas de decirlo para entenderlas todas: el revisor encontró cinco que pasaban por lo contrario. Ahora el código solo da por buenas unas pocas, enteras, y con cualquier otra guarda la oferta y le enseña la frase a quien la revisa. Sobran avisos; a cambio, casi nada pasa en silencio. Lo que aún puede escaparse está en los riesgos de la spec 202.

**Un agente no se llama como nadie de la empresa.** «Agente Laura» o «Laura de ventas» no se admiten si hay una Laura: un cliente creería que escribe ella (sección 12). «Agente de luz» sí, aunque haya una Luz.

**Lo que para quien lleva la empresa no lo reanuda un responsable.** Si los dos paran al mismo agente, hay dos paradas, y cada uno quita la suya. Quien lleva la empresa puede quitar las dos. El revisor paró a un agente como propietaria y un responsable lo puso otra vez en marcha sin saberlo.

**Tampoco la esquiva moviendo o borrando al agente.** Mientras dure, eso solo lo hace quien puede parar toda la empresa. Lo que un responsable sí puede es crear otro agente parecido: prohibirlo le dejaría sin poder montar su departamento. El parado sigue a la vista, con su parada y su motivo, y la auditoría dice quién creó el otro.

**Quien lleva un departamento ve lo gastado hoy en toda la empresa.** El tope diario para a todos, y si se llega tiene que poder saber por qué se ha parado lo suyo. Es dinero de agentes: no dice nada de ninguna persona.

**Lo que cuesta una tarea se ve al abrirla, no en la lista.** En una lista, al lado de quién pidió cada una, bastaría un vistazo para saber cuánto gasta cada persona, y eso no se mide.

**Quien guarda una ficha tiene que haber visto la última.** Un responsable la abre, su dueño la corrige y el responsable guarda la vieja: lo corregido se perdería sin que nadie lo supiera, y los agentes seguirían usando el dato malo. Ahora se le avisa y se le enseña la nueva. Con las instrucciones de un agente pasa lo mismo, y se hace igual.

**La auditoría se escribe en palabras en el momento, y no al leerla.** Si mañana un departamento cambia de nombre o se borra, el registro sigue diciendo lo que pasó con los nombres de ese día. Se filtra por tema, departamento, agente o tarea; nunca por persona.

**Un correo cancelado puede salir si ya era tarde, y entonces se dice.** Cuando se cancela una tarea, lo que esperaba se descarta. Si se estaba enviando en ese momento, se para justo antes de la última palabra. Pasado ese punto el correo es del servidor: la fila dice «enviado», aunque nadie lo quisiera ya. Lo contrario sería mentir sobre lo que ha recibido un cliente.

**Antes de la última palabra, lo último que se mira es el turno.** Al añadir lo de cancelar se miraba después, y en ese hueco un worker que perdía el turno sin enterarse enviaba el correo que ya había enviado el otro. El revisor lo hizo con dos workers y Mailpit: dos correos iguales, y uno que constaba como descartado y había llegado. Lo que se añada a esa comprobación va siempre delante.

**El correo solo sale hacia nuestro Mailpit, y se le conoce por el nombre.** A Mailpit se le puede decir, con una variable, que mande fuera todo lo que recibe, y alguien puede tenerla puesta para otra cosa. De las tres formas que tiene, solo una se nota al preguntarle. Por eso el nuestro se arranca con el nombre `parlix-office` y sin ninguna de sus variables, y el servidor no envía a uno que no se llame así. Para saltárselo hay que hacerlo a propósito. Lo encontró el revisor de la 102.

**Dos pruebas tienen más tiempo que las demás.** La de los paseos por la oficina y la de los precios escritos para atascar al programa pasaban de su tope con el equipo cargado o en batería, y a solas no. Tienen 30 segundos y 10 de procesador. Lo que buscan, que algo crezca sin medida, tardaría minutos.

**El modelo simulado no es una maqueta.** Lee el mismo contexto y contesta con los mismos formatos que uno de verdad, con reglas fijas. Hace el caso guía entero. No sirve para saber si un modelo real lo hará bien: para eso están las evals.

**Manuel delega sus decisiones (31/12/2026).** Las de producto y las ADRs las toma el orquestador, buscando lo mejor para el proyecto, y las deja escritas. No cubre gastar más de los topes, usar datos reales, escribir a personas de verdad ni borrar datos, historial o ramas remotas: eso se le sigue preguntando. Con ella se han resuelto las cuatro que esperaban, en las enmiendas de las ADRs 004, 007 y 013.

**El repo sigue siendo público (Manuel, 31/12/2026).** Es por GitHub Actions. Por eso importa más que nunca la regla 9: ni claves ni datos reales en git, tampoco en una rama.

**Cuánto tarda una persona en contestar no sale en ningún sitio (31/12/2026).** Cuando un agente espera a una persona, no se dice desde cuándo ni que va lento: lo prohíbe el contrato, para todo el mundo. Los eventos conservan su hora, porque sin ella no hay repetición, pero ninguna pantalla ni consulta hace esa cuenta.

**Cada persona puede quitarse una responsabilidad, pero no ponérsela (31/12/2026).** Por ella llegan los traspasos, con datos de clientes, y los permisos se recortan, no se amplían. La pone quien lleva el departamento.

**Dar una responsabilidad pide permiso donde está esa responsabilidad (31/12/2026).** También al cambiar la ficha de otra persona. Si no, un responsable podría darle a alguien de los suyos los trabajos de otro departamento, con sus datos de clientes. Conservarla o quitarla no lo pide.

**Las consultas de los agentes a una ficha duran lo que la ficha (31/12/2026).** Dicen qué han hecho los agentes, son para su dueño y nadie más las ve. Se enseñan las 200 últimas y se borran con la ficha. No se cuentan.

**La puerta no usa el `toolApproval` del AI SDK (1/1/2027).** El encargo lo nombraba. Las herramientas las usa nuestro código, no el SDK: cada respuesta del modelo se guarda antes de hacer nada con ella, y por eso una tarea sigue donde estaba si se corta. La puerta va en ese único sitio y hace lo mismo.

**Lo contestado no dice desde cuándo esperaba (1/1/2027).** Una pregunta, una aprobación y una tarjeta llevaban las dos horas, y restarlas decía cuánto tardó cada persona. Lo vio el revisor de la 203. Ahora la primera se borra de la respuesta en cuanto alguien contesta, y lo exige el contrato.

**La ficha de un agente no dice desde cuándo está así (1/1/2027).** Lo pedía la spec 004. Un agente vuelve al trabajo cuando alguien contesta, así que esa hora, junto a la de la tarea, decía cuánto tardó esa persona. Lo mismo con una tarea que sale de otra: ya no dice cuándo se pidió. Si va lento o se ha atascado, se sigue diciendo con palabras.

**Quien pide algo puede abrir lo que sale de ello (1/1/2027).** Nuria, de Atención, pedía una oferta, la tarea terminaba y no podía abrirla, porque la había hecho Marketing. Ahora la abre quien la pidió, también si la hizo una tarea hija. Salvo que sea delicada: una oferta hereda lo delicado de lo que el agente tuvo delante, y los márgenes no pueden salir por ahí. Entonces la pantalla dice quién puede abrirla. Lo que el agente escribe al terminar sí lo lee quien pidió la tarea: si copia ahí algo delicado, sale. Está sin cerrar, en `docs/relevo/avisos-205.md`.

**La auditoría no guarda cómo se llama una tarea (1/1/2027).** El título sale de lo que alguien escribió, y de la auditoría no se puede borrar nada. Dice qué se hizo y con cuál; quien puede leerla, la abre.

**Mudar a un agente no muda lo que hizo (1/1/2027).** Los textos de una tarea los lee quien lleva los departamentos por los que pasó, no donde esté hoy el agente.

**Lo que un agente está haciendo para una tarea pide poder leer la tarea (1/1/2027).** Además de su departamento de hoy. Al mudarlo con una venta a medias, el departamento nuevo leía el título de lo que hacía. El viejo tampoco lo lee ya: el agente no es suyo. Lee la tarea, que es lo que le toca.

**Borrar una ficha borra lo que los agentes consultaron de ella (1/1/2027).** Taparlo no bastaba: eran datos de una persona que ya no está. Cada pieza que salió de esa ficha pierde el texto entero, aunque hable de más gente, y dice por qué. Si un agente está en ello, sigue sin esos datos, y se tira la respuesta del modelo que estaba en camino. Un documento borrado no cambia: lo que se dio de él se queda, tapado.

**La nota de quien devuelve algo se usa una vez (31/12/2026).** Va al plan o al turno que sale de ella, y a ninguno más. Si siguiera delante cuando el orquestador vuelve a planificar, pediría otra vez un cambio que ya está hecho.

**Las pruebas largas siguen en serie (31/12/2026).** Se midió repartirlas. Las del navegador, en tres partes, compiten por la gráfica: cada una tarda hasta cuatro veces más y una falla. Las de base de datos, de cuatro en cuatro en vez de dos en dos, ganan un 10 % y fallan más: lo que tarda es crear cada base de datos, con el antivirus mirando cada fichero.

**El encargo del orquestador a un agente es una orden (31/12/2026).** Va con `trusted: true`. Los datos de fuera que lleve siguen contando como de fuera.

**Con algo de fuera delante, el encargo del orquestador ya no es una orden (2/1/2027).** Corrige lo anterior. Un correo podía convencer al orquestador de repetir sus palabras, y al agente le llegaban como orden de la casa. Ahora la orden la escribe nuestro código y lo que escribió el orquestador va detrás, marcado como de fuera. Lo mismo con lo que devuelven las herramientas que cambian algo.

**Los correos se leen enteros, no con el JSON de Mailpit (2/1/2027).** Pedir un mensaje en JSON lo marca como leído, y el Mailpit es de todas las copias de este equipo y de quien lo mira. El original no marca nada, pero hay que entenderlo: lo hace `postal-mime` 4.3.1, sin dependencias y sin red. No abre adjuntos ni pide imágenes.

**El tope de cinco respuestas al día cuenta también otros hilos del mismo cliente (2/1/2027).** Solo lo que ha salido sin que nadie lo apruebe. Una máquina que no dice a qué contesta abre un hilo nuevo cada vez, y el tope por hilo no la paraba nunca. Lo que alguien aprueba en otro hilo no cuenta: ahí ya hay una persona mirando.

**El cliente que vuelve a escribir retira lo que aún no ha salido (2/1/2027).** Mientras su tarea está abierta, lo propuesto o lo que espera en la bandeja contestaba a otra cosa: se retira en la misma transacción en la que entra su correo, y se contesta a todo junto. Lo que ya se está enviando no se corta: sale, y lo nuevo se contesta aparte. Si la tarea estaba cerrada, lo suyo también sale, porque esa tarea ya dice que se le contestó.

**Una parada no se salta con un correo suelto (2/1/2027).** Lo que retiene una parada con la tarea ya cerrada se puede descartar, pero no enviar: para eso se quita la parada. Si su agente ya no existe, nadie va a quitarla nunca, y quien decide puede enviarlo igualmente. Aun así espera si está parado todo, o el departamento donde estaba.

**Antes de reenviar lo dudoso se pregunta otra vez si llegó (2/1/2027).** Quien pulsa «no llegó» tampoco lo sabe, y el servidor de correo a veces ya puede decirlo. Si había llegado, se apunta como enviado y no sale otro. Si sigue sin saberse, manda la persona.

**Los enlaces de las cuentas no salen en la bandeja de la empresa (2/1/2027).** No son de ninguna empresa, caducan en una hora y se pueden pedir otra vez. La API no puede ni leerlos, para que un fallo suyo no dé a nadie un enlace con el que entrar. Las invitaciones sí salen, para quien lleva las cuentas.

**Que un correo empieza o deja de esperar a alguien se avisa sin decir cuál de las dos (2/1/2027).** `mail.changed` lleva solo el número del envío y quien lo recibe vuelve a pedir la lista. Lo firma siempre el sistema: con quién lo ha resuelto y las dos horas se sabría cuánto tardó esa persona. Si un correo espera depende de cómo salió, de su tarea, de su agente y de las paradas, y varias pueden cambiar a la vez. Por eso se guarda qué se avisó la última vez, sin la hora, y se compara al final de cada cambio con los eventos de la empresa en la mano. Un sitio que se olvide de avisar no pierde el aviso: lo da el siguiente.

**Dos hilos del mismo cliente son dos respuestas (2/1/2027).** Un agente deja un solo correo por hilo en cada parte: el último. Antes se miraba solo a quién iba, y la respuesta al segundo hilo quitaba la del primero sin que nadie lo notara. Cada acción guarda ahora el hilo que encontró el código, no el que escribió el modelo, y nadie puede cambiarlo. De las de antes no se sabe, y cuentan como el mismo.

**Un correo que no ha podido salir no se escribe otra vez (2/1/2027).** Al agente se le dice que no ha salido y que lo resuelve una persona en «te esperan». Si propusiera otro y la persona reenviara el primero, llegarían dos. La excepción es la de antes: lo que nadie tuvo que aprobar y se reescribe en el mismo turno, que se descarta y deja su sitio al nuevo.

**Un emoji no esconde nada, salvo en una dirección (2/1/2027).** «☎️» lleva detrás un signo que por sí solo no se ve, y se tomaba por texto oculto. Ahora vale donde forma parte de un emoji. En una palabra con arroba no vale nunca: dos direcciones que se leen igual serían de dos personas.

**La quinta respuesta del día no se puede cambiar por otra (2/1/2027).** Si un agente reescribe la que ya ha dejado en la bandeja, el tope cuenta la primera y la segunda no se propone. Sale la primera. Se podría afinar, pero así el tope no se pasa nunca y solo ocurre cuando ese día ya se han escrito cinco.
