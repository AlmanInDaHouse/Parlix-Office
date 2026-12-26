# 301 · Puerta de acciones y aprobaciones

Carril: agentes · Cubre R24 y R25 · ADR 003 y 008 · Necesita 203

## Qué

El módulo `approvals`: la puerta por la que pasa toda herramienta, las aprobaciones y la ejecución de lo aprobado.

## Criterios

- [ ] La puerta comprueba, en este orden: prohibidas, permiso, regla de 2, presupuesto, autonomía y aprobación. Una tabla de casos cubre cada combinación y comprueba también **qué regla** contesta.
- [ ] Ante un error (base de datos caída, herramienta desconocida, argumentos que no cuadran) se bloquea. Una herramienta sin entrada en `TOOLS` no existe.
- [ ] La puerta se conecta como `toolApproval` del AI SDK para todas las herramientas, también las de lectura. No hay otro camino para ejecutar una, y una prueba lo busca en el código.
- [ ] **Regla de 2**: entrada de fuera, datos que no son públicos y efecto externo en el mismo turno piden permiso aunque el agente sea autónomo. Las lecturas (`MailReading`) cuentan como entrada de fuera.
- [ ] Una acción con efecto externo, de borrado o de gasto no se ejecuta mientras el modelo contesta. Se guarda, pasa la puerta y la ejecuta un paso sin modelo.
- [ ] Se aprueba una huella (`canonicalActionContent`). Decidir con otra responde `conflict`. **Cambiar una coma abre otra aprobación** y la anterior queda `superseded`. Antes de ejecutar se vuelve a calcular.
- [ ] Decide quien tiene `approvals.decide` en el departamento del agente. Nunca un agente: lo impide una restricción en la base de datos.
- [ ] Rechazar pide un motivo y vuelve al agente, que puede proponer otra cosa una vez.
- [ ] Una aprobación caduca a los siete días. Lo caducado no se ejecuta nunca.
- [ ] Aprobar dos veces, o dos personas a la vez, ejecuta una.
- [ ] Matar el proceso esperando, justo tras aprobar y mientras ejecuta: se ejecuta una vez.
- [ ] Auditoría de cada acción: quién, qué, con qué datos, qué costó, qué regla contestó y quién la aprobó. Solo se añade.
- [ ] `listWaiting` da a cada uno lo que puede resolver, lo urgente primero.

## Fuera de alcance

Enviar correo (302). Herramientas de borrar y de gastar: no hay ninguna, y la puerta ya sabe qué hacer con ellas.
