# Estado

Al día a 27/12/2026. Lo lee Manuel y lo lee la siguiente sesión.

## Para probarlo

```
pnpm install && pnpm dev        abre http://localhost:5173/api/dev/entrar: entras como Marta
pnpm demo:pulse                 en otra terminal: cambia la base de datos y la oficina se mueve
```

Esa dirección solo existe con `pnpm dev`, mientras no haya pantalla de entrada (spec 104). Brisa Norte tiene cuatro cuentas, todas con la contraseña `brisa-norte`:

| Cuenta                             | Papel                              |
| ---------------------------------- | ---------------------------------- |
| `marta.quiroga@brisanorte.example` | Propietaria                        |
| `laura.benitez@brisanorte.example` | Empleada, en Marketing y ventas    |
| `nuria.campos@brisanorte.example`  | Responsable de Atención al cliente |
| `irene.vidal@brisanorte.example`   | Auditora. No tiene ficha           |

Si `pnpm` no se encuentra, abre una terminal nueva: está en `~/.local/bin`.

## Hecho

**Fase 0 · Esqueleto.** Un cambio en la base de datos mueve una caja en la escena por SSE, y `pnpm verify` está verde.

- Monorepo, infraestructura local con Docker o sin él, y la puerta `pnpm verify`: 17 tareas, menos de 20 segundos.
- Los cinco contratos, con ejemplos que comprueban TypeScript y Python, y la API de las fases 1 y 2.
- Base de datos con aislamiento por empresa. Las pruebas atacan tabla por tabla.
- Eventos numerados y canal en directo que se reanuda sin perder nada.
- Brisa Norte: departamentos, responsabilidades, diez personas, cinco agentes, el orquestador y su planta.
- Las 14 ADRs, las specs de las fases 1 y 2, la guía de grabación y los agentes de Claude Code.

## En marcha

Fases 1 y 2, y el carril de vídeo. Quién hace qué, en `docs/specs/000-plan.md`.

## Siguiente

Contratos de las fases 3 y 4, y lo que falta de Brisa Norte: doce equipos con inventario, documentos con tarifas, hilos de correo y el modelo simulado.

## Comprobado y no comprobado

|               |                                                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Comprobado    | `pnpm verify`, `pnpm e2e` y `pnpm dev` en este equipo, con Postgres 17 y Mailpit nativos. Las fronteras y el aislamiento, además, saboteándolos a propósito                              |
| No comprobado | `infra/compose.yaml`: aquí no hay Docker. El workflow de GitHub: es opcional y no se ha lanzado. Que Ctrl+C pare `pnpm dev` sin dejar procesos: solo se ha probado matándolo desde fuera |

## Este equipo

Windows 11, 4 núcleos, 8 GB de RAM con unos 2,5 libres, Intel UHD 630 sin CUDA y 180 GB de disco. Sirve para todo menos, seguramente, para los modelos grandes de visión. El carril de vídeo mide qué cabe y propone opciones.

## Lo que hace falta de Manuel

1. **Decidir sobre el repo, que es público.** El 26/12 por la tarde era privado y desde las 23:15 lo ve cualquiera. No se ha subido nada: todo está en local. Lo recomendable es ponerlo en privado antes del primer push, porque `docs/ENCARGO.md` cuenta el producto entero.
2. **La clave de OpenRouter**, en `.env.local` (copia `.env.example`). Hace falta para la fase 3. Hasta entonces, modelo simulado, y se ve en la pantalla.
3. **El vídeo de la oficina**, cuando pueda, siguiendo `docs/guia-grabacion.md`.
4. Opcional: `gh auth login`, si quiere que las revisiones salgan como PR en GitHub.

## Dudas

Solo la del repo, y no bloquea el trabajo. Lo decidido sin preguntar está en `docs/decisiones.md`.
