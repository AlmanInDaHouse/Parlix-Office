# 008 · Un orquestador por empresa y una puerta para toda acción

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 8

## Decisión

- Hay un orquestador por empresa. Los agentes de departamento no se hablan entre sí: todo pasa por él.
- Ciclo: entrada → plan → pasos por departamento → trabajo → revisión → aprobación → traspaso o cierre. Los agentes trabajan por eventos, nunca en bucles que piensan cada pocos segundos.
- Toda herramienta con efecto pasa por la puerta, en este orden: prohibidas, permiso, regla de 2, presupuesto, autonomía y aprobación. Ante un error, se bloquea.
- Regla de 2: si un turno junta entrada de fuera, datos sensibles y efecto externo, exige aprobación aunque el agente sea autónomo.
- Se aprueba el contenido exacto. Si cambia una coma, se vuelve a pedir.
- Quien revisa no es quien lo hizo, y lo garantiza una restricción en la base de datos.
- Autonomía en cuatro niveles (bloqueado, supervisado, semiautónomo, autónomo). Por defecto, supervisado. Gana el más específico sin pasar del techo del de arriba.
- Cada turno guarda qué se le dio al agente, y se enseña: «qué sabía cuando lo hizo».

## Consecuencias

- El índice `agent_one_orchestrator` impide un segundo orquestador.
- La huella de lo aprobado sale de `canonicalActionContent`, igual en el servidor y en la pantalla.
- La búsqueda en documentos es la de texto de Postgres en español. Solo se pasa a pgvector si una eval demuestra que hace falta.
