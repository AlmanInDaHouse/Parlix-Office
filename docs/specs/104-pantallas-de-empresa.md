# 104 · Pantallas de empresa

Carril: interfaz · Cubre R17 y R19 · Usa 101 y 103

## Qué

Entrar, crear una empresa, invitar, y llevar departamentos, fichas y permisos.

## Criterios

- [ ] Entrar, crear la cuenta, elegir otra contraseña, crear empresa, cambiar de empresa y salir. Crear la cuenta y elegir otra contraseña son el mismo camino: se escribe el correo y llega un enlace.
- [ ] El enlace abre `/cuenta#<token>`. La página lo quita de la barra de direcciones al leerlo, dice de quién es y, si ya no vale, ofrece pedir otro.
- [ ] Entrar sigue a donde se iba, por ejemplo una invitación. Ese destino viene en la dirección y se comprueba con `PagePath`: a otra web no se va nunca.
- [ ] Quien pierde el acceso a la empresa que está mirando lo lee en la pantalla y puede ir a otra suya. Nunca se le cambia sin decírselo.
- [ ] Aceptar una invitación desde el enlace del correo, con cuenta o creándola.
- [ ] Cuentas: ver quién tiene acceso, invitar, cambiar papel y departamentos, y quitar. Explica qué puede hacer cada papel con palabras normales.
- [ ] Departamentos y responsabilidades en la misma pantalla: quién lleva qué, y qué responsabilidades no lleva nadie.
- [ ] El inspector dice de qué se encarga cada persona, y el organigrama, quién lleva cada departamento. Vienen de la 004: hasta la 103 el servidor no lo daba.
- [ ] Ficha con avatar editable (figura, no foto), puesto, departamento, responsabilidades, horario y canal. El aviso de texto delicado sale al escribir.
- [ ] **Mi ficha**: qué ven los agentes de mí, qué no ven nunca, quién me ha consultado y para qué, y corregirlo ahí mismo.
- [ ] Auditoría con filtros, para quien puede verla.
- [ ] Cada papel ve solo lo que puede usar. Entrar a mano en una dirección sin permiso lo explica.
- [ ] Nada parece una evaluación: sin contadores por persona, sin orden por actividad, sin «última conexión».
- [ ] Prueba de punta a punta: Marta invita a alguien, la persona abre el correo en Mailpit, crea su cuenta, entra y corrige su ficha.
- [ ] Axe sin errores. Capturas en móvil y escritorio, claro y oscuro, miradas.

## Fuera de alcance

Alta guiada (R10, fase 7). Agentes (fase 3).
