# FICO TUNE 2.5 · Vuelos

Conectá el teléfono a Ferrite oficial 0.9.19. En la radio abrí MENU 0 3 8 y en la app MENÚ → VUELOS. Mantené la app en primer plano. Ver ejemplo separado abre una simulación aislada. No usar para navegación.

El lector LINK-77 recibe avisos y comprueba la lista cada 12 segundos. Al reconectar vuelve a leer los mensajes disponibles. La radio los reemplaza automáticamente cuando se queda sin espacio. La aplicación conserva el historial en IndexedDB del navegador. Exportalo antes de cambiar de dominio o borrar el almacenamiento local.

El cruce ADS-B requiere matrícula e identificador de vuelo normalizado, con equivalencias LA/LAN, JA/JAT y AR/ARG. Exige actividad ACARS en los últimos 30 minutos y una observación de hasta 120 segundos. Ante ambigüedad conserva los datos anteriores. Consulta como máximo una vez cada 15 segundos y una por minuto por vuelo. El servicio ADSB.lol (ODbL 1.0) recibe la matrícula si activás esta opción. GitHub Pages usa https://fico-tune-adsb.ficofrones.chatgpt.site/api/adsb/ para consultar la matrícula mediante un Worker de Sites. Cloudflare Pages utiliza el intermediario de app/_worker.js. La cuota pública es limitada.

El radar muestra el último punto del vuelo seleccionado desde San José de Mayo (-34.34, -56.71), norte arriba y escala automática. Un punto indica que falta la derrota. Los motores giran de forma ilustrativa solo con N1 reciente. Se admiten campos explícitos como SAT=-50C/GS=510KT/EGT1=720C. No se infieren valores propietarios.

En Meteorología en altura se necesitan posición y altitud recientes. La consulta opcional envía a Open-Meteo coordenadas redondeadas a una décima y el nivel de presión estándar más próximo. Las estimaciones de la hora más cercana son independientes de las mediciones y no se archivan. Open-Meteo CC BY 4.0 https://open-meteo.com/en/docs

Los lectores locales jLynx 0.1.3 y Airframes 1.22.1 interpretan mensajes válidos guardados y nuevos sin transmitir textos a terceros. Las posiciones 3L completas con hora interpretable pueden alimentar el radar durante la recepción. Algunos títulos y campos quedan en inglés. No se incluye libacars nativo ni Plane Watch.

Para reconstruir el módulo desde decoder-build ejecutá npm ci y luego npx esbuild readers.mjs --bundle --platform=browser --target=es2021 --minify --outfile=../app/js/readers.js. Licencias en app/decoder-notices.txt. Para probar con Playwright y Chrome ejecutá node tests/flights.cjs desde la raíz. Los datos del test son simulados.
## Mapa regional · 2.6.0

El botón MAPA abre el mapa en la misma pestaña. El enlace mapa.html lo abre directamente. La zona cubre 155 millas náuticas alrededor de 34,55° S y 57,45° O. Los círculos se dibujan cada 50 km desde San José de Mayo. Ciudades permite acercar a las tres ciudades. Las posiciones provienen del servicio regional ADSB.lol de Sites o de un informe ACARS 3L reciente. El filtro Solo ACARS muestra las coincidencias locales. Las trazas unen puntos observados desde que se abrió el mapa. No se extrapolan posiciones. Se consulta cada minuto mientras está visible y se descartan posiciones de más de dos minutos. La disponibilidad depende de la red de receptores y de la cuota del proveedor. La consulta regional es independiente de la opción de consulta por matrícula y no envía el historial personal. Fondo © OpenStreetMap contributors. Leaflet 1.9.4, licencia en map/LICENSE.
