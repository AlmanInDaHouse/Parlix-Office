# Estado

Al día a 27/12/2026. Lo lee Manuel y lo lee la siguiente sesión.

## Para probarlo

```
pnpm install && pnpm dev        abre http://localhost:5173/api/dev/entrar: entras como Marta
pnpm demo:pulse                 en otra terminal: cambia la base de datos y la oficina se mueve
pnpm demo:mail                  cuatro clientes escriben a Brisa Norte: se ven en http://localhost:8025
```

Esa dirección solo existe con `pnpm dev`, mientras no haya pantalla de entrada (spec 104). Brisa Norte tiene cuatro cuentas, todas con la contraseña `brisa-norte`:

| Cuenta                             | Papel                              |
| ---------------------------------- | ---------------------------------- |
| `marta.quiroga@brisanorte.example` | Propietaria                        |
| `laura.benitez@brisanorte.example` | Empleada, en Marketing y ventas    |
| `nuria.campos@brisanorte.example`  | Responsable de Atención al cliente |
| `irene.vidal@brisanorte.example`   | Auditora. No tiene ficha           |

Si `pnpm` no se encuentra, abre una terminal nueva: está en `~/.local/bin`.

Para ver la planta nueva de Brisa Norte, amueblada, hay que rehacer la base de datos de ejemplo: `pnpm db:reset --si`. Una planta guardada nunca se pisa sola.

## Hecho

**Fase 0 · Esqueleto.** Un cambio en la base de datos mueve una caja en la escena por SSE, y `pnpm verify` está verde.

**Preparado para las fases 3 y 4.** Todavía no hay nada de esto en pantalla.

- Contratos y API de agentes, tareas, chat, aprobaciones, traspasos, correo y documentos.
- El diseño, en `docs/arquitectura.md`, y doce specs, de la 201 a la 306.
- Brisa Norte, completa: planta amueblada, doce equipos con su inventario en CycloneDX 1.6, once documentos y cuatro correos de clientes.
- El modelo simulado. Lee el mismo contexto que uno de verdad y hace el caso guía entero: lee el correo, pregunta lo que falta, reparte, prepara la oferta con la tarifa y escribe la tarjeta para Laura.

## En marcha

| Carril  | Spec                      | En qué está                                         |
| ------- | ------------------------- | --------------------------------------------------- |
| escena  | 001 Escena                | Cámara, luz, materiales y paredes. Mirando capturas |
| nucleo  | 101 Cuentas               | Cuentas y bandeja de salida en la base de datos     |
| escaneo | 005 Planta desde un vídeo | Vídeo sintético y fotogramas                        |

## Siguiente

Revisar y juntar lo que entreguen. Después, 002 y 003 (catálogo y editor), 102 y 103 (worker y empresa) y 004 (interfaz). El orden completo, en `docs/specs/000-plan.md`.

## Comprobado y no comprobado

|               |                                                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Comprobado    | `pnpm verify`, `pnpm e2e` y `pnpm dev` en este equipo, con Postgres 17 y Mailpit nativos. Las fronteras, el aislamiento y el modelo simulado, además, saboteándolos a propósito          |
| No comprobado | `infra/compose.yaml`: aquí no hay Docker. El workflow de GitHub: es opcional y no se ha lanzado. Que Ctrl+C pare `pnpm dev` sin dejar procesos: solo se ha probado matándolo desde fuera |
| Sin saber     | Si un modelo de verdad hará el caso guía tan bien como el simulado. Se mide con la spec 206, y necesita la clave                                                                         |

## Este equipo

Windows 11, 4 núcleos, 8 GB de RAM con unos 2 libres, Intel UHD 630 sin CUDA y 180 GB de disco. Sirve para todo menos, seguramente, para los modelos grandes de visión. El carril de vídeo mide qué cabe y propone opciones.

## Lo que hace falta de Manuel

1. **Decidir sobre el repo, que es público.** El 26/12 por la tarde era privado y desde las 23:15 lo ve cualquiera. No se ha subido nada: todo está en local. Lo recomendable es ponerlo en privado antes del primer push, porque `docs/ENCARGO.md` cuenta el producto entero.
2. **La clave de OpenRouter**, en `.env.local` (copia `.env.example`). Hace falta para cerrar la fase 3. Hasta entonces, modelo simulado, y se ve en la pantalla.
3. **El vídeo de la oficina**, cuando pueda, siguiendo `docs/guia-grabacion.md`.
4. Opcional: `gh auth login`, si quiere que las revisiones salgan como PR en GitHub.

## Dudas

- **El inventario en Windows (ADR 013).** El encargo pide un script de PowerShell porque `cdxgen` no leía el hardware en Windows. Desde la versión 0.6 de su módulo `cdx-hbom`, sí. Propuesta para la fase 6: probarlo y, si va bien, ahorrarnos el script. No se cambia nada sin el sí de Manuel.
- Lo decidido sin preguntar está en `docs/decisiones.md`.
