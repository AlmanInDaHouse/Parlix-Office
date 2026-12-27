# Encargo del revisor · 102, segunda parte

Revisa la segunda parte de la spec 102 (`docs/specs/102-worker-y-salida.md`): la fila de cada agente, la bandeja de salida y los avisos que quedaban de la 101. Está en la rama local `spec/102-worker`, en la punta de `spec/102-worker`. La primera parte, los flujos, ya está revisada dos veces: lo tuyo es `git diff 069530c spec/102-worker`. Colócate ahí con `git switch --detach spec/102-worker`, `pnpm install --prefer-offline`, `pnpm worktree:env` y `pnpm db:reset --si`. Primera ronda de dos como mucho.

Lee antes `docs/ENCARGO.md` (secciones 4, 8, 12 y 13), las ADRs 003, 006 y 010. El carril no dejó informe: la sesión se cortó.

Es la única puerta por la que Parlix escribe a alguien. Por orden:

1. **Que no salga un correo a nadie de verdad.** El destino es Mailpit, en este ordenador, y nada más. Intenta que conecte con otro sitio: por la configuración, por una variable, por un nombre que se resuelve a otra dirección, por una redirección o un relevo, por IPv6, por un puerto distinto. **No pruebes nunca contra un servidor de fuera**: levanta tú uno en este equipo, o mira a dónde intenta ir.
2. **Que nada salga dos veces, ni se pierda.** Mata el proceso antes de enviar, durante el envío, tras el «250» y antes de apuntarlo. Un servidor que acepta y corta, que tarda, que contesta raro, que acepta a unos destinatarios y a otros no. Dos workers a la vez. ¿Qué queda como dudoso, y se puede enviar dos veces algo dudoso?
3. **Lo retenido no sale**, y lo que se cancela o se descarta mientras se está enviando, tampoco. El correo que se envía es, letra por letra, el que se guardó.
4. **Cabeceras.** Un asunto, un nombre o una dirección con saltos de línea, con tildes, con mil caracteres o con otro destinatario dentro. Que no se cuele un `Bcc`.
5. **La fila.** Los de una fila, de uno en uno y por orden; uno que se rompe, que espera o que se cancela no para a los demás para siempre; dos empresas con el mismo identificador de fila no se mezclan; tras un reinicio sigue en el mismo sitio.
6. **Los avisos de la 101**: quién puede llenar el buzón de alguien a invitaciones o a enlaces; el límite de intentos y a quién deja fuera; cambiar la contraseña y qué pasa con las sesiones abiertas.
7. **La consola y la base de datos.** Que no quede escrito ningún enlace para entrar, ningún correo entero ni ninguna dirección donde no deba, tampoco cuando algo falla. La bandeja de las cuentas olvida lo enviado: compruébalo.
8. **Las pruebas.** Rompe a propósito diez cosas que importen y di de cuáles no se entera nadie. Busca otras que las que ya ha hecho el carril.

`pnpm verify` está en verde según el carril: no lo repitas entero. Mira además que no toca lo que no es suyo.

Guarda tus guiones en tu carpeta temporal, para que el carril los repita.

El equipo tiene 8 GB para todos y va muy justo: lo pesado, siempre con `pnpm exec node scripts/turn.ts --corta <orden>`, que espera turno, en tandas de ocho minutos como mucho. Una prueba suelta de base de datos no hace cola. Cierra solo los procesos que hayas arrancado tú, por su PID. Mailpit es de todos: cuenta solo tus mensajes y no borres los de los demás.

Informe corto: veredicto, bloqueantes con fichero, línea y cómo se reproducen, avisos en una línea por orden de importancia, y qué no has comprobado.
