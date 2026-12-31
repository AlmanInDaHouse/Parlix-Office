# 013 · El inventario de equipos es CycloneDX

Estado: Aceptada (Manuel) · 26/12/2026 · Encargo, sección 11

## Decisión

- Tres documentos por equipo: hardware (HBOM), lo instalado y en marcha (OBOM) y dependencias de una aplicación (SBOM), en CycloneDX 1.5 a 1.7 y validados con sus esquemas oficiales.
- Entradas: a mano, CSV y JSON. Para generarlo, cdxgen; en Windows, un script de PowerShell propio para el hardware.
- Se guarda el original y una versión normalizada para buscar.
- Recoge lo instalado, no lo que hace la persona: sin historial, tiempos de uso ni procesos por usuario.

## Consecuencias

- Un inventario importado es un dato no confiable: los agentes lo leen como dato, nunca como instrucción.
- El importador descarta los campos de uso personal aunque vengan en el fichero.

## Enmienda

Decidida por el orquestador, por delegación de Manuel · 31/12/2026

En Windows se prueba primero `cdxgen`, que desde la versión 0.6 de `cdx-hbom` lee también el hardware. Si da los datos que hacen falta, no se escribe el script de PowerShell. Si no, se escribe. Se decide con la prueba delante, en la 601.
