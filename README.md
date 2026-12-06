# La Cabra · Ajedrez

**Jugá en: https://theotrosman.github.io/chess/**

Un bot de ajedrez (La Cabra, por *GOAT*) que piensa en voz alta. Elegís blancas, negras o al azar; a la derecha ves la "mente" del bot trabajando en vivo: seis inteligencias que leen la posición, consultan partidas de maestros y leen tu intención, y un árbitro que decide.

Todo corre en el navegador (Stockfish 17.1 compilado a WebAssembly), sin servidor propio.

## Qué tiene

- **Bot de máxima fuerza.** Stockfish 17.1 NNUE más un árbitro que nunca elige una jugada que la búsqueda profunda considere más de 0,08 peones peor que la mejor. Decide solo cuánto pensar (0,9 a 9 s) según qué tan complicada es la posición.
- **Barra de ventaja y clasificación de jugadas.** Un segundo Stockfish, independiente del bot, evalúa cada posición. Cada jugada recibe su sticker: brillante !!, genial !, mejor ★, excelente, buena, teoría, imprecisión ?!, error ? o error grave ??. También hay precisión por jugador, gráfica de evaluación y una revisión al final de la partida.
- **Conocimiento cargado:**
  - 3.866 aperturas con nombre (ECO) y su libro de jugadas.
  - La base de maestros de Lichess (≈1,4 M de partidas OTB, consultada en vivo).
  - Planes típicos de unas 30 familias de aperturas.
  - Detectores de patrones: enroques opuestos, peón aislado, pareja de alfiles, peones pasados, columnas abiertas, finales.
- **Lector de intención.** Compara tus jugadas con la teoría y con lo que jugaron los maestros, busca tus amenazas con una jugada nula y predice tu próxima jugada.
- **Modo partida / modo análisis.** En el modo partida no te sugiere jugadas. El modo análisis muestra la mejor jugada (flecha verde), lo que el bot espera que juegues (azul), tu amenaza (roja), su plan (amarilla), las líneas del motor y las jugadas de los maestros.
- **Exportar:** PGN con `[%eval]`, NAGs y comentarios (Lichess, chess.com, ChessBase, SCID, En Croissant), PGN simple, FEN y "Abrir en Lichess".
- **Página Aprender** ([learn.html](learn.html)): cómo piensa el bot, Elo y Glicko, de centipeones a probabilidad, la fórmula de precisión, los criterios de clasificación, búsqueda alfa-beta y NNUE, principios de apertura, medio juego, táctica y finales, cómo jugarle al bot y bibliografía (Shannon, Elo, Knuth y Moore, Glickman, Regan y Haworth, Nasu, AlphaZero, Maia…).

## Arena y modelos absorbidos

En [arena.html](arena.html), La Cabra juega sola y sin parar (mientras la página esté abierta) contra Stockfish 18, Stockfish puro (17.1), la nube de Lichess, ChessDB y las tablas de finales de Lichess. Si un rival le gana una partida, o saca 50 % o más en 4 partidas, queda **absorbido**. Si es Stockfish 18, La Cabra cambia su motor por esa versión; los demás pasan a ser la séptima inteligencia: sus jugadas entran como candidatas y el Profeta las verifica. Las tablas de finales son exactas y, cuando hay 7 piezas o menos, deciden solas. Los absorbidos y el récord se guardan en el navegador.

## Arena global (GitHub Actions)

`.github/workflows/arena.yml` corre **todas las horas** y lanza 10 tareas en paralelo. En cada una, La Cabra (sobre Stockfish 19 nativo) juega 45 minutos contra un rival:

- motores: Stockfish 19, 18 y 17.1, Stormphrax 8, Koivisto 9 y Halogen 16;
- APIs: la nube de Lichess, ChessDB y las tablas de finales;
- un **mutante** de sí misma, con los parámetros del árbitro cambiados al azar.

Cada apertura se juega con los dos colores. Al final, `scripts/arena-merge.mjs` junta los resultados:

- **Absorción:** un motor que le gana pasa a ser el motor de La Cabra; una API que le gana pasa a votar en cada jugada.
- **Autoajuste:** si el mutante gana con claridad (al menos 2 victorias más que derrotas en 6 o más partidas), La Cabra adopta sus parámetros.

Todo se guarda en `data/arena.json` y `data/params.json`. La web lo lee al cargar, así que lo que aprende el servidor también lo usa cuando jugás vos. Se puede lanzar a mano desde *Actions → Arena de La Cabra → Run workflow*.

## Cómo jugar

```bash
python3 -m http.server 8000
```

Abrí <http://localhost:8000>. Hace falta un servidor porque los motores corren en Web Workers. Sirve también GitHub Pages.

- Botones: ＋ nueva partida (blancas, negras o al azar), deshacer, rotar tablero, ojo = modo análisis, descargar.
- Click o arrastre para mover. ← → para recorrer la partida; click en una jugada o en la gráfica para ir a esa posición.
- `?fen=<FEN>` arranca desde cualquier posición (si mueven negras, el bot juega primero). Ejemplo, el mate de Philidor: [`?fen=6k1/5ppp/8/8/3qn3/Q7/6PP/5R1K b - - 0 1`](http://localhost:8000/?fen=6k1/5ppp/8/8/3qn3/Q7/6PP/5R1K%20b%20-%20-%200%201)

## El ensemble

| Inteligencia | Qué hace |
|---|---|
| **Calculador** | Stockfish con MultiPV 4: las mejores líneas. |
| **Profeta** | Verifica en profundidad las candidatas (`searchmoves`). Sólo las verificadas pueden ser elegidas. |
| **Memoria** | Libro de aperturas y partidas de maestros. Propone jugadas teóricas aunque el motor no las haya listado. |
| **Lector** | Tu intención: amenazas (jugada nula), plan típico de tu apertura, comparación con maestros, presión sobre el enroque y predicción de tu jugada. |
| **Atacante** | Presión sobre tu rey, jaques y sacrificios. |
| **Estratega** | Centro, movilidad, seguridad y patrones (columnas abiertas, peones pasados, pareja de alfiles, rey activo). |
| **Árbitro** | Evaluación verificada más el bono de las otras inteligencias. El bono sólo desempata dentro de 8 centipeones de la mejor jugada. |

## Estructura

```
index.html, learn.html, style.css
src/app.js            tablero, turnos, paneles, revisión y descargas
src/ensemble.js       las seis inteligencias, el lector de intención y el árbitro
src/analyst.js        segundo motor: barra, clasificación de jugadas y precisión
src/knowledge.js      planes de aperturas y detectores de patrones
src/openings.js       libro de aperturas (se indexa en un worker)
src/explorer.js       cliente del explorador de maestros de Lichess
src/engine.js         cliente UCI para Stockfish en un Web Worker
src/features.js       rasgos de la posición
src/network.js        dibujo animado de la red
src/export.js         PGN, FEN y enlace a Lichess
data/openings.tsv     lichess-org/chess-openings (CC0)
vendor/               chess.js 1.4.0 (BSD-2), Stockfish 17.1 lite (GPL-3), piezas cburnett (GPLv2+)
```

## Privacidad

Las posiciones de la partida (FEN) se envían a `explorer.lichess.ovh` para consultar las partidas de maestros y, si hay modelos absorbidos, a `lichess.org` (nube), `chessdb.cn` y `tablebase.lichess.ovh`. No se envía nada más. Sin conexión, el bot sigue jugando sin esa memoria.

## Licencias

El proyecto es GPL-3.0, porque incluye Stockfish. Las piezas son el set cburnett de Colin M. L. Burnett (GPLv2+). chess.js es BSD-2 (`vendor/chess.js.LICENSE`) y la base de aperturas es CC0 (`data/OPENINGS-LICENSE.txt`).
