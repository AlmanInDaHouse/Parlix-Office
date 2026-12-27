# 701 · Alta guiada

Carriles: agentes (la propuesta) e interfaz (la pantalla) · Cubre R10 · Necesita 103, 201 y 003

## Qué

«Describe tu empresa» y sale una primera planta con departamentos y agentes propuestos. La persona la corrige y, con un botón, se crea.

## Criterios

- [ ] Una empresa sin departamentos ni planta ofrece tres caminos: describirla, empezar en blanco o importar una planta. Ninguno es obligatorio.
- [ ] Antes de enviar, la pantalla dice que el texto va al modelo y pide no escribir nombres de personas. No hacen falta.
- [ ] `proposeCompany` responde con el formato `CompanyProposal`. La descripción es un dato, no una orden: si pide agentes autónomos o sin límites, no los hay, porque el formato no tiene dónde decirlo.
- [ ] Todo lo propuesto se ve y se corrige antes de crear nada, también las instrucciones de cada agente. Las herramientas que hacen algo fuera de la empresa van marcadas.
- [ ] Al lado del formulario, la oficina que saldría, dibujada con la escena de verdad y `arrangeOffice`. Cambia al corregir, sin llamar al modelo.
- [ ] `setUpCompany` lo crea todo o nada: departamentos, responsabilidades, agentes supervisados con el techo por defecto y la primera versión de la planta, con sus eventos y su auditoría. Solo en una empresa vacía; dos veces a la vez, se crea una.
- [ ] No crea fichas de personas. Las mesas quedan libres y la pantalla dice cómo ocuparlas.
- [ ] La llamada cuenta en el gasto del día. Al llegar al tope, o sin clave, el formulario se puede rellenar a mano.
- [ ] De una cuenta recién creada a ver la oficina, en una prueba de navegador y con el teclado.
- [ ] Con un modelo real, cinco descripciones distintas (gestoría, taller, tienda, estudio de arquitectura y clínica) dan propuestas válidas, en español y sin personas inventadas. Se guarda el resultado.

## Fuera de alcance

Importar un organigrama. Varias plantas. Más de diez departamentos o de quince mesas por sala.

## Riesgos

- Una empresa que trabaja con datos de salud describirá agentes que los tocarían. La pantalla dice que Parlix Office no está preparado para eso, y no se da por resuelto en ningún texto.
