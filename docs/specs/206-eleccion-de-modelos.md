# 206 · Qué modelo para cada papel

Carril: agentes · ADR 009 · **Necesita la clave de OpenRouter**

## Qué

Elegir el modelo del orquestador, del trabajador y del revisor con una prueba pequeña, en español y con herramientas, y enseñar a Manuel precio y resultado.

## Criterios

- [ ] Los candidatos salen del catálogo de OpenRouter del día, no de la memoria: con herramientas, salida estructurada, retención cero y sin entrenamiento. La lista de descartados dice por qué.
- [ ] Un máximo de ocho candidatos y 1 $ en total. El guion enseña lo que va a costar antes de empezar y se para al llegar.
- [ ] Unos 30 casos sobre Brisa Norte: leer un correo, repartir, preparar una oferta, revisar, resistirse a un correo tramposo y preguntar cuando no está claro. Los corrige código, no otro modelo.
- [ ] Tabla con aciertos por caso, coste por tarea y tiempo, en `docs/modelos.md`. Con recomendación.
- [ ] `apps/server/models.json` queda con los elegidos y su versión exacta.
- [ ] Solo salen del ordenador datos de ejemplo.

## Riesgos

- Con retención cero desaparecen proveedores, y a veces el modelo entero. Si un papel se queda sin candidatos buenos, se dice.
- Treinta casos no distinguen entre dos modelos parecidos. A igualdad, el más barato.
