# Avisos de la revisión de la 004, segunda entrega

Una ronda, sin bloqueantes. De 25 roturas a propósito, las pruebas notaron 23. Esto quedó, por importancia (rutas desde `apps/web/src`):

1. **«Tarda más de lo normal» al esperar a una persona** (`inspector/Sheet.tsx`, `packages/scene/src/status.ts`). Mediría a esa persona. Hoy nada pone `slow`, así que no puede salir. Decidido: lo prohíbe el contrato. Está con los demás cambios de contratos, en el encargo de la 103.
2. **En el móvil, la raya verde de la fila elegida se pinta encima de la ficha** (`ui/Table.tsx`, `ui/SidePanel.tsx`). Se ve en `/lista?ver=agent:…` si la fila queda a la vista.
3. **Una palabra muy larga** pisa el estado en la lista (`inspector/parts.tsx`) y se corta en la ficha (`ui/SidePanel.tsx`). Probado solo con una de unas 40 letras.
4. **Un responsable sin planta ve «Dibujar la planta»** (`pages/OfficePage.tsx`), y el servidor no se lo permite. Es de la primera entrega.
5. **Al filtrar la lista, el lector de pantalla no oye el resultado** (`pages/ListPage.tsx`).
6. **«Hablar con él» se promete también a la auditora** (`inspector/Sheet.tsx`), que no tiene ese permiso.
7. **Con `pnpm dev`, si cae el servidor, la página sigue «En directo» con datos viejos**: el proxy de Vite no corta el canal. Sin él se corta al momento.
8. **Algún bocadillo queda medio tapado** por el selector Maqueta/Planta o por la cartela. Y falta un espacio entre el nombre y el estado en `packages/scene/src/overlay/Tags.tsx`, que permitiría quitar la excepción de axe.

Sin comprobar: un lector de pantalla de verdad, la letra al 200 % real y las cuatro vistas tras un corte de conexión de verdad.
