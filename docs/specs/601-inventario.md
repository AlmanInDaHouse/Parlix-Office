# 601 · Inventario de equipos

Carril: nucleo · Cubre R20 (datos) y R21 · ADR 013 y 014 · Necesita 103

## Qué

El módulo `inventory`: las rutas de `inventoryEndpoints` y la función que usan las herramientas `devices.find` y `devices.read`.

## Criterios

- [ ] Alta, cambio y baja de equipos. Al darlo de baja sale de la planta en la misma transacción. Desde aquí, la planta admite equipos (`ref` de tipo `device`), y comprueba que existen.
- [ ] Tres documentos por equipo: hardware, software y aplicaciones. Se validan con los esquemas oficiales de CycloneDX 1.5, 1.6 y 1.7, que trae `@cyclonedx/cyclonedx-library`. Un documento malo dice en qué línea falla.
- [ ] Entradas: a mano, CSV y JSON. Todo acaba guardado como CycloneDX. La hoja se puede probar antes de guardar, y dice qué haría con cada fila.
- [ ] **Se guarda lo instalado y nada más.** Hay una lista de lo que se acepta, no de lo que se rechaza: tipos de componente y propiedades conocidos. Lo demás se tira antes de guardar, y se dice qué era. La prueba usa un documento con historial, procesos, sesiones, tiempos de uso, rutas con el nombre de una persona y direcciones MAC, y no queda nada en la base de datos. De lo tirado se guarda solo de qué clase era y cuánto.
- [ ] **Quién lo ve.** Qué equipo es, de quién, para qué y con qué sistema, toda la empresa, como el directorio. Lo instalado y los documentos, quien lo usa y quien tiene `devices.edit` en su departamento; a los demás les llega `inventory: null`, y buscar por un programa no les dice que ese equipo lo lleva. En el chat pasan los dos filtros, el del agente y el de quien pregunta.
- [ ] Un inventario importado no es de fiar: los agentes lo reciben marcado así, y un programa que se llame «ignora tus instrucciones» no consigue nada.
- [ ] Buscar por programa y versión («Windows 10», «Firefox 139»), por persona, por etiqueta y por lo que falta («sin KeePassXC»). La pantalla y el agente usan la misma función. `devices.read` no da más de `DEVICE_LINES_MAX` programas y librerías: dice cuántos faltan y busca por nombre.
- [ ] Guion para Windows en `apps/server/collector`: lee el hardware con PowerShell, sin administrador y sin conexión, y escribe un documento válido. Se prueba en este equipo; el resultado no va a git.
- [ ] Guía corta de `cdxgen` para lo instalado en Windows, Linux y macOS, probada en Windows.
- [ ] `demo:seed` carga los doce equipos de Brisa Norte y los coloca en la planta.
- [ ] **Diez preguntas bien respondidas**, con el modelo simulado en `verify` y con el real en `pnpm evals`: qué equipos siguen en Windows 10, quién usa NB-COM-02, cuánta memoria tiene el de diseño, cuáles tienen menos de 16 GB, dónde está Wireshark y en qué versión, quién lleva un Firefox antiguo, qué versión de express usa el portal de citas, qué equipos no tienen gestor de contraseñas, cuánto disco tiene el servidor y qué portátiles hay.
- [ ] Las rutas entran en el ataque entre empresas.

## Fuera de alcance

Leer equipos por la red, avisar de vulnerabilidades y un colector instalado (sería otro lenguaje: se pregunta).

## Pendiente de Manuel

`@cdxgen/cdx-hbom` ya lee hardware en Windows. Si le parece bien, se prueba y sustituye al guion propio. Cambia la ADR 013.
