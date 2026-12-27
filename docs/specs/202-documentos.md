# 202 · Documentos por departamento

Carril: agentes · Cubre R15 · ADR 008 y 010 · Necesita 101

## Qué

El módulo `knowledge`: subir documentos, buscar en ellos y las herramientas `documents.search`, `documents.read` y `offers.prepare`.

## Criterios

- [ ] Subir Markdown, texto, CSV y PDF con texto, hasta 5 MB. Un PDF escaneado sin texto se rechaza y dice por qué. El formato se comprueba por el contenido, no por el nombre.
- [ ] El original se guarda con `StoragePort` (`apps/server/src/ports/storage.ts`): en disco, dentro de `data/` y en una carpeta por empresa, y en memoria para las pruebas. Quien puede leer el documento lo descarga (`DOCUMENT_ORIGINAL_PATH`, con la empresa en la dirección), siempre como fichero adjunto: nunca se abre dentro de la web. Al borrar el documento se borra el fichero.
- [ ] También se guarda su texto, partido por apartados. Buscar devuelve el apartado que responde y en qué parte del documento está, no el principio. `documents.read` lo da por partes de `DOCUMENT_PART_MAX` caracteres, sin cortar una fila de una tabla.
- [ ] Búsqueda de texto de Postgres en español: sin tildes, con plurales y verbos, el título pesa más, y si no hay nada con todas las palabras prueba con algunas.
- [ ] Una lista de 20 preguntas sobre los documentos de Brisa Norte: la respuesta está entre los tres primeros en 18 o más. El número exacto va al informe. Si no llega, se dice; pgvector solo entra con esa prueba delante.
- [ ] Un agente solo encuentra lo de su departamento y lo común. Lo decide la consulta, no el modelo. Pedir por identificador uno de otro departamento responde igual que si no existiera.
- [ ] `listDocuments` con `q` da lo mismo y en el mismo orden que recibe un agente: usan la misma función.
- [ ] Cada trozo dice si es de fuera (`trusted`), y cada herramienta apunta qué datos se han usado, con su sensibilidad.
- [ ] `offers.prepare` rechaza una línea cuyo precio no esté en el documento que cita, o si ese documento no es de fiar, y dice cuál. Las sumas y el IVA los hace el código. La oferta queda como documento de tipo `offer`, y hereda la desconfianza: no es de fiar si el agente tenía algo de fuera delante.
- [ ] Borrar un documento lo quita de las búsquedas al momento. Lo que un agente ya leyó sigue en «qué sabía cuando lo hizo».
- [ ] Los documentos de Brisa Norte se cargan con `demo:seed`.

## Fuera de alcance

Imágenes, hojas de cálculo y búsqueda por significado.

## Riesgos

- Buscar un precio en un texto se equivoca con formatos raros («1.120 €», «1120,00»). Ante la duda, se rechaza la línea.
