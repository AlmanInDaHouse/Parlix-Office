# Arquitectura

Monolito modular en un monorepo, más un servicio de Python para el vídeo. El porqué está en `docs/adrs`.

## El camino de un cambio

```
acción de una persona o de un agente
  → API o worker
  → withOrg: UPDATE + app.append_event(), en una sola transacción
  → COMMIT, que suelta NOTIFY office_event
  → el centro de eventos despierta a los canales SSE de esa empresa
  → cada canal lee de la tabla los eventos posteriores al último que envió
  → el navegador los aplica con applyOfficeEvent()
  → la escena y las listas se redibujan
```

- El aviso de Postgres solo dice «mira otra vez». Lo que se envía sale siempre de la tabla, por número, así que un aviso perdido o repetido no pierde ni repite eventos.
- El número de evento es por empresa y sin huecos. Se asigna bloqueando una fila contador: hasta que una transacción no termina, la siguiente no recibe número. Por eso el orden de los números es el orden de los commits.
- El navegador pide primero una foto (`/api/office/snapshot`) y luego el canal desde ese número exacto. Si le falta uno, pide otra foto.
- La repetición usa la misma función que el directo. Una prueba comprueba que aplicar todos los eventos da el mismo estado que la base de datos.

## Cómo trabaja un agente

El modelo propone y el código decide. Un modelo nunca envía, borra, gasta ni elige a una persona: devuelve datos o pide una herramienta, y lo que pase después está en código y se puede leer.

```
correo o petición
  → tarea en la base de datos + evento + NOTIFY
  → el worker arranca su flujo (el identificador del flujo es el de la tarea: arrancarlo dos veces da uno)
     1. lectura         solo si viene de fuera. Sin herramientas. Devuelve MailReading
     2. respuesta       solo si viene de un correo, y no es publicidad. Queda como acción aparte
     3. plan            el orquestador reparte: pasos, responsabilidad que lo recoge, o pregunta
     4. pasos           cada uno en la cola de su agente, de uno en uno
     5. revisión        otro agente, otro modelo
     6. traspaso        el código busca quién tiene declarada esa responsabilidad
     7. cierre
```

### Tres flujos, para que nadie espere de más

| Flujo     | Qué hace                                                   | Dónde espera                                                         |
| --------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| de tarea  | Los siete puntos de arriba                                 | A que terminen sus pasos o a que conteste una persona                |
| de turno  | Una intervención de un agente: contexto → modelo → guardar | En la cola de ese agente. Uno a la vez por agente, cuatro por worker |
| de acción | Puerta → aprobación → ejecutar lo aprobado                 | A la decisión. No ocupa la cola: el agente sigue con otra cosa       |

Un agente que necesita algo de otro departamento lo pide con `work.request` y sale una tarea hija. Gasta del presupuesto de la madre y no puede tener hijas: así nadie se pide cosas sin fin. El agente no se queda esperando: termina su parte y dice qué falta. La madre no se cierra con una hija abierta; cuando acaba la última, lo que dejaron entra como trabajo anterior en otro plan. Cancelar la madre cancela a sus hijas.

### Cómo sobrevive un flujo a un reinicio

Que un flujo tiene que empezar se escribe en nuestra tabla `flow`, en la misma transacción que el cambio que lo causa. El worker lo recoge y se lo da a DBOS. Lo que da cada paso se guarda en `flow_step`, también en nuestra base y en la transacción de lo que cambia. DBOS solo apunta en la suya qué flujos hay y qué pasos están hechos, con identificadores y nombres: ni un dato de ninguna empresa. Si su base se pierde, los flujos abiertos vuelven a empezar y se saltan lo que ya estaba hecho.

Trabaja un solo worker a la vez. Lo decide un cerrojo de Postgres, que se suelta solo cuando el proceso muere.

### Decisiones de personas

La API guarda la decisión y su evento en una transacción y avisa con `pg_notify`. El worker despierta al flujo que esperaba. El aviso solo significa «mira otra vez»: el flujo lee la decisión de la base de datos. Si el aviso se pierde, la relee al arrancar y cada pocos minutos. La API no necesita DBOS.

La nota con la que alguien devuelve o rechaza algo se le da al plan o al turno que sale de ella, y a ninguno más. Si siguiera delante en los siguientes, pediría otra vez un cambio que ya está hecho.

Lo que espera a alguien se retira cuando deja de hacer falta, en la misma transacción que lo causa. Cancelar una tarea retira sus aprobaciones, traspasos y preguntas. Aceptar un traspaso retira los correos sin aprobar. Si el cliente escribe antes de que se conteste una tarjeta, sale otra con los datos nuevos. Lo retirado no se ejecuta nunca.

### Preguntas

Cuando algo no está claro se pregunta, y la pregunta dice para qué es la respuesta.

| Se pregunta               | Cuándo                                                                  | Qué hace la respuesta                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| De qué responsabilidad es | El orquestador no ve clara ninguna                                      | Vale para esa tarea. El código la pone en el plan, aunque el modelo diga otra                                          |
| Quién se encarga          | Nadie la tiene declarada, la tienen varias personas o se acabó el plazo | Va a esa persona. Si no la tenía, queda apuntada en su ficha: un traspaso sale siempre de algo declarado, y ella lo ve |
| Qué dato falta            | Hace falta algo para seguir y alguien de la empresa puede saberlo       | Entra en el siguiente plan                                                                                             |

La lista de las dos primeras la hace el código cada vez que se lee. El modelo no pregunta nunca por personas. Si la empresa no ha declarado ninguna responsabilidad, la primera se pregunta como un dato y se contesta con palabras: una lista vacía no tiene salida.

### Estado en la oficina

Sale siempre de la base de datos, por prioridad: trabajando › esperando aprobación › esperando a una persona › terminado › libre. «Atascado» y «parado por presupuesto» los pone el código cuando pasan y se van cuando alguien los resuelve.

Mientras el modelo piensa, el worker late cada diez segundos. Pasado el plazo y con latido, va lento. Sin latido, está atascado. El vigilante corre en los dos papeles, para que también se note cuando lo que ha caído es el worker. No hay turno entre ellos: antes de avisar, cada uno vuelve a mirar con la tarea en la mano, y solo avisa el primero.

### Qué sale y qué no

- Quien lee el correo de un desconocido no tiene herramientas. Los demás reciben su lectura en datos, nunca el correo, ni siquiera el asunto.
- Se aprueba todo lo que va a pasar. Una acción lleva lo que pide el agente (`args`) y lo que añade el código (`resolved`): remitente, destinatario, asunto, aviso de que es una IA y firma. La huella cubre las dos cosas, y lo que se ve en pantalla sale solo de ellas (`previewOf`). Al enviar se comprueba otra vez que el aviso está.
- El destinatario de una respuesta es siempre quien escribió: la herramienta no tiene ese argumento.
- Los datos usados en un turno los apuntan las herramientas al devolverlos y el compilador al meterlos en el contexto, también la lectura del correo. El modelo, nunca. De ahí salen la tarjeta de aprobación y la regla de 2 (`breaksRuleOfTwo`).
- La desconfianza se hereda. Lo que escribe un agente después de leer algo de fuera llega al siguiente como dato, no como texto de la casa, y sus datos cuentan para la regla de 2. Vale para todo lo que tenía delante: las piezas con las que empezó y lo que consultó. Contestar a un cliente cuenta siempre como haber leído algo de fuera. La excepción es el encargo del orquestador, que sí es una orden: por eso el código solo acepta de él agentes y responsabilidades de la lista que se le dio.
- Ni un correo, ni un documento, ni lo que alguien pega en el chat pueden abrir una pieza del contexto (`renderContext`, `renderToolOutput`, `renderChatText`).
- Cada precio de una oferta lleva el documento del que sale. El código comprueba que está ahí, y hace las sumas.

### Presupuesto

Antes de cada llamada se reserva lo máximo que puede costar, bloqueando la fila; al volver se ajusta a lo que costó. Si la reserva no cabe en la tarea, el agente, el departamento o el día, no se llama: la tarea se aparca y avisa. Una llamada que se quedó a medias cuenta entera, porque no se sabe si se cobró.

### Quién ve qué

Todo el mundo ve moverse la oficina. Una tarea, con su hilo y los textos de sus eventos, la lee quien la pidió, quien la recibe y quien tiene `work.read` en alguno de los departamentos por los que ha pasado. Esa lista solo crece y se mira al leer, no al escribir: cuando la tarea llega a marketing, marketing la puede leer desde el principio.

En los eventos de una tarea manda la tarea, no dónde esté hoy el agente: mudar a un agente de Ventas a IT no enseña a IT las ventas que hizo, ni se las quita a Ventas. Solo lo que no es de ninguna tarea va por el departamento del agente.

Cómo está un agente (`agent.state`) lo lee quien lee el departamento donde está hoy y, mientras hace algo para una tarea, solo si puede leer también esa tarea. Así, quien recibe a un agente de otro departamento no lee lo que estaba haciendo allí. La foto de la oficina y los eventos se lo preguntan a la misma función, `sightOf`: si no coincidieran, aplicar los eventos a la foto no daría la siguiente.

Poder leer una tarea no abre lo que sus agentes tenían delante. En «qué sabía cuando lo hizo», cada pieza pasa además el filtro de lo que trae: un documento que quien mira no podría abrir va sin título ni texto, y se dice que estaba.

Lo que se le dio a un agente no se cambia nunca, con una excepción. Al borrar la ficha de una persona se borra, en la misma transacción, el texto de todo lo que los agentes consultaron de ella, aunque hable de más gente. Lo hace una función de la base de datos, `app.forget_person`, que no sirve para otra cosa: el servidor sigue sin permiso para cambiar esa tabla. Un turno a medias sigue en otro flujo, sin esas piezas y sin lo que el modelo había dicho hasta ahí, que podía repetirlas. Lo que ya había hecho no se repite. Se queda lo que un agente dejó escrito con sus palabras, también para quien lo tiene delante: un resultado, un encargo o un documento. Sin eso, un turno a medias no sabría qué se le pidió ni qué está hecho ya. Borrar un documento, en cambio, no borra lo que se dio de él: se queda, tapado.

A los demás les llega el mismo evento con `withoutDetails`: sin textos, sin nombres, sin plazos y sin nada que ate un evento con otro o diga qué pasó después. Un paso de una tarea, por ejemplo, les llega siempre igual. Así nadie puede sacar del canal qué hizo un compañero con lo que le dieron, ni cuánto tardó. Por lo mismo, el orquestador no espera de pie en la mesa de nadie: deja la tarjeta y vuelve a la suya.

Lo que no se puede evitar: quien esté mirando la oficina ve que alguien recibe una tarjeta y que, más tarde, el orquestador deja de esperar o se pone a trabajar otra vez. Si era la única tarjeta pendiente, puede deducir cuándo contestó esa persona. Parlix no lo calcula ni lo enseña en ningún sitio.

Tampoco a quien sí puede leer el trabajo. Cuando un agente espera a una persona, `since` va vacío para todo el mundo y el contrato no admite que vaya lento: con cualquiera de los dos se sabría cuánto tarda en contestar. Una pregunta, una aprobación o una tarjeta dicen desde cuándo esperan mientras esperan; contestadas, solo cuándo se contestaron. Los eventos y los pasos de los agentes conservan su hora, también en el historial, porque sin ella no hay repetición (R8): quien puede leer un trabajo aún podría deducirlo de ahí. A cambio, ninguna pantalla, consulta ni herramienta hace esa cuenta.

Una conversación con un agente es de quien la tiene: ni su responsable la lee.

## Quién entra a la base de datos

| Papel           | Para qué                                                                                                               | Qué puede                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `parlix_owner`  | Migraciones                                                                                                            | Dueño de las tablas. También sometido a RLS                                        |
| `parlix_app`    | El servidor y los flujos                                                                                               | Solo filas de la empresa fijada con `withOrg`. No es dueño de nada                 |
| `parlix_auth`   | Cuentas (Better Auth), y lo que cambia cuentas y empresa a la vez: crear una, aceptar una invitación, quitar a alguien | El esquema `auth` y, bajo RLS, las columnas justas de seis tablas (migración 0002) |
| `parlix_worker` | El worker, para saber de qué empresas ocuparse                                                                         | Los identificadores de las empresas, y nada más                                    |
| `parlix_dbos`   | DBOS, dentro del worker                                                                                                | Su propia base de datos, `<nombre>_dbos`. En la nuestra no entra                   |
| `postgres`      | Crear papeles y bases en local                                                                                         | Solo lo usa `ensureDatabase`                                                       |

Las claves foráneas entre tablas de negocio incluyen `org_id`. Es necesario: Postgres comprueba las claves foráneas saltándose RLS, y sin eso una empresa podría apuntar a filas de otra con solo saber su identificador.

## Dependencias permitidas

```
contracts ← scene ← web
contracts ← testkit
contracts ← server (db, events, http ← modules)
contracts (JSON Schema) ← scan
```

Las vigila `pnpm boundaries` (`.dependency-cruiser.mjs`). Web y servidor no se importan: hablan por HTTP con los formatos de `contracts`.

## La API

Cada ruta está descrita una vez en `packages/contracts/src/api`: método, dirección, entrada y salida. El servidor construye la ruta a partir de ahí y valida también lo que responde. La documentación OpenAPI sale sola en `/api/openapi.json`.

Cada ruta dice también quién puede llamarla (`access`): cualquiera, quien ha entrado o, si no se dice otra cosa, gente de una empresa. Estas últimas llevan siempre para qué empresa es la petición, en la cabecera `x-organization-id`. El canal en directo, el chat y las descargas lo llevan en la dirección, porque ahí el navegador no deja poner cabeceras. El servidor no lo adivina: sin empresa rechaza la petición, y a quien no está en ella le responde `not_member`. Así dos ventanas pueden tener abiertas dos empresas sin que una escriba en la otra.

Una página trabaja en una sola empresa mientras vive. Entrar, salir o cambiar de empresa la empieza de nuevo, y no queda en pantalla nada de lo anterior. Entrar o salir empieza de nuevo también las demás ventanas del mismo navegador: si no, enseñarían un nombre y actuarían con otro.

La web lee con `useQuery(read('getTask', …))` y cambia con `useMutation(write('updatePerson'))`. `apps/web/src/api/topics.ts` dice de qué está hecha cada respuesta y qué cambian cada acción y cada evento: con eso se vuelve a pedir lo que ha dejado de valer, y nada más. Cómo está cada agente no se pide: lo aplica el store, evento a evento.

## Infraestructura local

`pnpm infra:up` usa `infra/compose.yaml` si Docker está en marcha. Si no, arranca Postgres 17 y Mailpit nativos sin permisos de administrador. Los binarios nativos no traen pgvector; mientras la búsqueda sea la de texto de Postgres, no hace falta.
