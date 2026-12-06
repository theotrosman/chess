# Publicación para LinkedIn

**Título del proyecto (sección Proyectos):** La Cabra ♞ — un bot de ajedrez que aprende solo

**Enlace:** https://theotrosman.github.io/chess/ · **Código:** https://github.com/theotrosman/chess

---

¿Hasta dónde se puede empujar el ajedrez con modelos predictivos? ♞

Armé **La Cabra** (por *GOAT*): un bot de ajedrez que combina Stockfish con otras 8 "inteligencias" (memoria de 1,4 millones de partidas de maestros, lectura de intención del rival, simulaciones Monte Carlo, la nube de Lichess, tablas de finales…) y un árbitro que decide.

Lo interesante no es el bot, es el **laboratorio de datos** que hay alrededor:

📊 **Juega sola, todo el tiempo.** Una GitHub Action la enfrenta en paralelo contra 11 motores (Stockfish 19, Stormphrax, Koivisto, Berserk…), 3 APIs y un "mutante" de sí misma. Si un rival le gana con muestra suficiente, lo absorbe; si el mutante juega mejor, hereda sus parámetros (búsqueda evolutiva).

📈 **Elo medido, no inventado:** 4061 ± 134, anclado a la lista CCRL con intervalo de confianza del 95 %.

🧪 **Lo que más me enseñó:** mi primera versión "creativa" sacaba el 20 % de los puntos. Un solo cambio de diseño (dejar de repartir el tiempo de cálculo en muchas búsquedas chicas) la llevó al 54 % contra los mejores motores del mundo. Medir antes de opinar.

🔬 **Un experimento honesto:** ¿incomodar al rival lo hace equivocarse? Con 1.665 jugadas, los errores suben de 1,7 % a 2,1 %, pero el test z da p = 0,31: todavía no es significativo. Lo publico igual, porque así funciona la ciencia.

🌐 Cualquiera puede jugarle en el navegador (Stockfish compilado a WebAssembly), ver en vivo por qué elige cada jugada, y dejar su navegador entrenándola: las partidas se validan jugada por jugada y se suman solas.

Stack: JavaScript, WebAssembly, Node, GitHub Actions, estadística inferencial y mucho ajedrez.

👉 Jugala: https://theotrosman.github.io/chess/
💻 Código abierto: https://github.com/theotrosman/chess

#DataScience #CienciaDeDatos #Ajedrez #Chess #MachineLearning #Estadística #MonteCarlo #GitHubActions #OpenSource

---

**Imágenes:** subí `la-cabra-carrusel.pdf` como documento (LinkedIn lo muestra como carrusel deslizable) o las 8 placas `la-cabra-1.png` … `la-cabra-8.png` como imágenes. Para la sección Proyectos del perfil, usá `la-cabra-1.png` de portada.

Las placas se regeneran con datos frescos con `node scripts/linkedin-cards.mjs` (y después se renderizan con Chrome).
