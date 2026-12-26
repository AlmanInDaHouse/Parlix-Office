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

## Preselección, a 27/12/2026

De los 1.185 puntos de acceso con retención cero, 834 admiten herramientas y salida estructurada: 166 modelos. Estos cubren todo el rango de precio. El coste es una cuenta gruesa del caso guía: 45.000 tokens de entrada y 4.000 de salida, sin contar lo que razone. Los precios cambian: se vuelve a mirar el día de la prueba.

| Modelo                              | $/M entrada | $/M salida | $/caso |
| ----------------------------------- | ----------- | ---------- | ------ |
| `anthropic/claude-sonnet-5.6`       | 2,00        | 10,00      | 0,130  |
| `openai/gpt-6.1-terra`              | 1,00        | 5,00       | 0,065  |
| `z-ai/glm-5.4`                      | 1,00        | 3,50       | 0,059  |
| `minimax/minimax-m4`                | 0,80        | 3,10       | 0,048  |
| `moonshotai/kimi-k3.1-pro`          | 0,30        | 8,00       | 0,045  |
| `mistralai/mistral-5-flash`         | 0,10        | 0,30       | 0,006  |
| `anthropic/claude-haiku-5.5`        | 0,10        | 0,50       | 0,006  |
| `deepseek/deepseek-v4.1-flash-1214` | 0,02        | 0,10       | 0,001  |

Todos caben en el tope de 0,25 $ por tarea. El más caro lo roza si razona mucho o repite pasos.

## Riesgos

- Con retención cero desaparecen proveedores, y a veces el modelo entero. Si un papel se queda sin candidatos buenos, se dice.
- Treinta casos no distinguen entre dos modelos parecidos. A igualdad, el más barato.
