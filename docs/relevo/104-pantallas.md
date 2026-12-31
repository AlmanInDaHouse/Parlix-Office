# Encargo · 104, pantallas de empresa

Haces la spec 104, pantallas de empresa (`docs/specs/104-pantallas-de-empresa.md`). Con ella se cierra la fase 2: dos empresas distintas, cada una con su gente, sin tocar la base de datos a mano. Lee antes `docs/ENCARGO.md` (secciones 2, 3, 9 y 12), «Quién entra a la base de datos» y «La API» en `docs/arquitectura.md`, y la ADR 014.

Colócate: `git switch -c spec/104-empresa main`, `pnpm install --prefer-offline`, `pnpm db:reset --si`. En `main` están tu 004 entera, las cuentas (101), el worker que envía los correos (102) y las fichas (103).

Lee también `relevo/avisos-103.md`: el filtro de los departamentos (3) se decide aquí, y el error con dos cambios a la vez (1) se arregla con su mensaje en pantalla.

## Contratos

`accountEndpoints`, `sessionEndpoints`, `peopleEndpoints` y `auditEndpoints` (`packages/contracts/src/api`); `checkProfileText`; `PagePath`; `Avatar`. Lo que se puede enseñar u ocultar sale de `can(session, permiso, departamento)`. El servidor lo vuelve a mirar siempre.

## Direcciones

Las dos primeras ya van en los correos: no se cambian.

| Dirección             | Qué                                                                       |
| --------------------- | ------------------------------------------------------------------------- |
| `/cuenta#<token>`     | Elegir contraseña, sea cuenta nueva u otra contraseña                     |
| `/invitacion/<id>`    | Quién invita, a qué empresa y con qué papel                               |
| `/entrar?ir=<página>` | Entrar, y pedir el enlace si no hay cuenta o se ha olvidado la contraseña |
| `/empresa/nueva`      | Crear una                                                                 |
| `/empresa`            | Departamentos y responsabilidades, fichas y cuentas                       |
| `/mi-ficha`           | Lo que saben de mí los agentes                                            |
| `/auditoria`          | Quién hizo qué                                                            |

`SignedOut.tsx` guardaba el sitio de estas pantallas: se va. El botón «Entrar como Marta» de `pnpm dev` se queda en `/entrar`.

## Por este orden

1. **Entrar, salir y elegir contraseña.** El token se quita de la barra de direcciones al leerlo, antes de pintar nada, y no llega a ningún registro ni al historial. Que un correo no tenga cuenta no se dice nunca. «Te hemos escrito», y en desarrollo un enlace a Mailpit.
2. **Invitaciones**, de quien invita y de quien recibe. Si se ha entrado con otra cuenta, se dice cuál y cómo cambiar.
3. **Crear empresa y cambiar de una a otra.** Al cambiar no puede quedar en pantalla ni un dato de la anterior.
4. **Departamentos, responsabilidades y fichas.** Lo que nadie lleva se ve a la primera: es lo que hará que un traspaso pregunte.
5. **Mi ficha.** Lo que ve un agente, tal cual; lo que no ve nunca; y quién ha consultado, con la tarea.
6. **Auditoría**, con los filtros del contrato y ninguno más.

Informa al acabar el 3 y al acabar todo. En el primer informe, solo lo que deba saber antes de seguir.

## Lo que es fácil hacer mal

- **El avatar es una figura que se elige.** Ni foto, ni subir una, ni sacarla de ningún sitio.
- **El aviso de texto delicado** sale al escribir, no al guardar. Dice qué palabra y por qué. Se puede seguir, y entonces se dice que queda apuntado que se siguió, no el texto.
- **Un responsable** ve todo lo de sus departamentos y no puede tocar lo demás. Lo que no puede tocar no enseña botones apagados sin explicación.
- **La hora** de un horario es la de la empresa, no la del navegador.
- **Al perder el acceso** a la empresa que se mira, se dice y se ofrece otra. No se cambia sola.
- **Quitar a alguien, borrar un departamento o una ficha** pregunta antes y dice qué pasa con lo demás. Si el servidor dice `conflict`, se lee qué queda dentro y dónde se arregla.
- **Dos personas cambian la misma ficha a la vez** (`basedOn`): quien llega tarde recibe `conflict`, ve la nueva y no pierde lo que había escrito.
- **Nada que parezca una evaluación**: ni contadores por persona, ni «última conexión», ni un orden que no sea el alfabético.
- Los campos de contraseña funcionan con un gestor de contraseñas (`autocomplete`), se pueden enseñar y se puede pegar en ellos.

## Cómo se comprueba

- **La prueba de punta a punta**, contra el servidor de verdad: Marta invita, la persona abre el correo en Mailpit, crea su cuenta, entra, corrige su ficha y ve quién la ha consultado. Otra: dos empresas creadas desde cero, y con la sesión de una se intenta abrir cada dirección de la otra.
- Cada papel, de los cinco, entra a mano en cada dirección: lo que no puede ver lo explica.
- Teclado, axe sin errores y capturas en móvil y escritorio, claro y oscuro, abiertas y corregidas por ti.
- Mientras trabajas, solo tus pruebas de navegador, con `pnpm exec node scripts/turn.ts --corta`. Las enteras las paso yo antes de juntar. `pnpm verify` antes de cada informe.
- Sabotea lo que más importa y di qué no se detectó.

## Ficheros

`apps/web` salvo `src/office3d`, y `tests/e2e/interfaz-*.spec.ts`. `src/api` y `src/live` son míos: si te falta algo, pídelo. Lo mismo con un contrato o una ruta. El carril de escena trabaja a la vez en `packages/scene`, `assets` y `src/office3d`; los otros dos, en `apps/server`.

Informe de 15 líneas como mucho.
