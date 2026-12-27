# 501 · El vídeo entra por la web

Carriles: escaneo (el servicio) y nucleo (el módulo `scan`) · Cubre R22 · ADR 012 y 014 · Necesita 005 y 102

## Qué

`services/scan` deja de ser solo una orden de terminal: el servidor le encarga un escaneo, sabe cómo va y recoge el borrador. Son las rutas de `scanEndpoints`. La pantalla es de la 502 y la vista real, de la 503.

## Criterios

- [ ] El servicio escucha solo en `127.0.0.1`, con FastAPI y una clave compartida que sale de `.env.local`. Recibe un `scan-order/1` y contesta con un `scan-report/1`; se le puede preguntar cómo va, pedir que pare y preguntar si le falta algo. Uno a la vez: los demás esperan y se ve.
- [ ] Repetir una orden sigue donde iba, nunca empieza de cero. Vale para un reinicio del servicio, del servidor y del ordenador, y hay una prueba que mata a cada uno.
- [ ] `ScanPort` tiene versión real y simulada. La simulada pasa por todas las etapas y da el resultado de Brisa Norte; en pantalla se dice que lo es.
- [ ] **Subir.** El vídeo se escribe en disco según llega, sin pasar por la memoria. Antes se mira que cabe. Que es un vídeo se comprueba por su contenido. Una subida cortada se repite y no deja restos. Las pruebas de `requests.test.ts` van a por las rutas que reciben algo con POST: esta es un PUT y también tiene que entrar.
- [ ] Un flujo por escaneo, que arranca al acabar la subida. Guarda la etapa, en español, y despierta a quien mira.
- [ ] Un fallo dice qué ha pasado y qué hacer («Se ve muy movido entre el minuto 2 y el 3: graba esa zona otra vez»). Seguir no repite lo hecho.
- [ ] **Se borra de verdad.** El original y los fotogramas, al aceptar la planta, al borrar el escaneo o a los siete días de subirlo: lo que llegue antes, también si el ordenador estaba apagado ese día. La prueba mira el disco, no la tabla.
- [ ] Solo entra quien tiene `realview.see`. Ningún agente: no hay herramienta que llegue, y `pnpm boundaries` impide que sus módulos importen `scan`.
- [ ] `acceptScan` guarda la planta por el mismo camino que el editor, con su versión y su auditoría. Lo que venía del vídeo sigue diciendo `source: "scan"`.
- [ ] El servicio trabaja sin red: los modelos se descargan antes, con su orden, y al escanear solo se leen del disco.
- [ ] Si faltan Python, los modelos o memoria, `listScans` lo dice y la pantalla explica qué hacer. Lo demás de Parlix Office funciona igual.

## Fuera de alcance

Varios vídeos en un escaneo. Procesar fuera de este ordenador.

## Riesgos

- En este equipo, un minuto de vídeo tarda casi cinco (290 s para 62, medido el 27/12/2026). Una oficina entera pasa de la hora y compite con todo lo demás. Trabaja con prioridad baja y se puede parar.
- Windows no borra un fichero que alguien tiene abierto: borrar se reintenta hasta que sale, y se nota si no sale.
