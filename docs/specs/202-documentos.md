# 202 · Documentos por departamento

Carril: agentes · Cubre R15 · ADR 008 y 010 · Necesita 101

## Qué

El módulo `knowledge`: subir documentos, buscar en ellos y las herramientas `documents.search`, `documents.read` y `offers.prepare`.

## Criterios

- [x] Subir Markdown, texto, CSV y PDF con texto, hasta 5 MB. Un PDF escaneado sin texto se rechaza y dice por qué. El formato se comprueba por el contenido, no por el nombre.
- [x] El original se guarda con `StoragePort` (`apps/server/src/ports/storage.ts`): en disco, dentro de `data/` y en una carpeta por empresa, y en memoria para las pruebas. Quien puede leer el documento lo descarga (`DOCUMENT_ORIGINAL_PATH`, con la empresa en la dirección), siempre como fichero adjunto: nunca se abre dentro de la web. Al borrar el documento se borra el fichero.
- [x] También se guarda su texto, partido por apartados. Buscar devuelve el apartado que responde y en qué parte del documento está, no el principio. `documents.read` lo da por partes de `DOCUMENT_PART_MAX` caracteres, sin cortar una fila de una tabla.
- [x] Búsqueda de texto de Postgres en español: sin tildes, con plurales y verbos, el título pesa más, y si no hay nada con todas las palabras prueba con algunas.
- [x] Una lista de 20 preguntas sobre los documentos de Brisa Norte: la respuesta está entre los tres primeros en 18 o más. El número exacto va al informe. Si no llega, se dice; pgvector solo entra con esa prueba delante.
- [x] Un agente solo encuentra lo de su departamento y lo común. Lo decide la consulta, no el modelo. Pedir por identificador uno de otro departamento responde igual que si no existiera.
- [x] `listDocuments` con `q` da lo mismo y en el mismo orden que recibe un agente: usan la misma función.
- [x] Cada trozo dice si es de fuera (`trusted`), y cada herramienta apunta qué datos se han usado, con su sensibilidad.
- [x] `offers.prepare` rechaza una línea cuyo precio no esté en el documento que cita, o si ese documento no es de fiar, y dice cuál. Las sumas y el IVA los hace el código. La oferta queda como documento de tipo `offer`, y hereda la desconfianza: no es de fiar si el agente tenía algo de fuera delante.
- [x] Borrar un documento lo quita de las búsquedas al momento.
- [ ] Lo que un agente ya leyó sigue en «qué sabía cuando lo hizo». Se comprueba en la 203, que es quien lo enseña.
- [x] Los documentos de Brisa Norte se cargan con `demo:seed`.

## Fuera de alcance

Imágenes, hojas de cálculo y búsqueda por significado.

## Riesgos

- Buscar un precio en un texto se equivoca con formatos raros («1.120 €», «1120,00»). Ante la duda, se rechaza la línea.
- Nadie dice de una sola manera si un precio lleva IVA, y la oferta lo suma. Solo se dan por buenas unas pocas formas corrientes de decir que no lo lleva, entendidas de la primera palabra a la última. Si dice claro que lo lleva, se rechaza la línea. Con cualquier otra cosa, o si no dice nada, la oferta se guarda con un aviso que copia la frase. Por eso hay avisos de más: con frases escritas por quien no conocía el código, avisa en algo menos de la mitad de las que dicen bien que va aparte.
- Lo que se puede escapar es una excepción dicha con rodeos y sin nombrar el IVA: «Precios sin IVA» y, más abajo, «la llave, lo que lee es lo que abonará». De 75 así, escritas a propósito, se escapan tres. Las corrientes («ya lo lleva», «salvo la última», una llamada con su nota) sí avisan.
- Un precio que parece un coste, un mínimo o un total no se puede usar, aunque a veces sea de venta («Coste de la instalación: 290 €»). La persona lo ve y lo escribe de otra manera en la tarifa.
- Un precio puede estar en el documento y ser el de otra cosa. La oferta enseña de qué línea sale y avisa si otra se le parece más. Lo decide la persona.
- Un documento admite un millón de letras, unas quinientas páginas. Si tiene más, hay que dividirlo.
- Si el servidor se apaga a mitad de una subida o de un borrado, puede quedar en el disco un fichero sin documento. Nadie puede abrirlo desde Parlix, pero sigue ahí. Lo quitará una limpieza periódica, en la 203.
- Si una oferta es de fiar o no, se decide al prepararla. Si después alguien marca como «de fuera» el documento del que salió un precio, la oferta no se entera.
- Un PDF puede llevar texto que no se ve: blanco sobre blanco, diminuto o debajo de una imagen. Los agentes lo leen, y puede dar un precio. No se avisa a quien lo sube.
- Un fichero de texto con una sola letra estropeada puede guardarse con las tildes rotas: «AÃ±o» en vez de «Año». No se avisa; se ve al abrirlo.
