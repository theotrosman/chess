# La Cabra ♞

**Hasta dónde se puede empujar el ajedrez con modelos predictivos.** La Cabra (por *GOAT*) es un bot de ajedrez que combina un motor (Stockfish) con otras ocho "inteligencias": memoria de partidas de maestros, lectura de intención, imaginación por Monte Carlo, fuentes externas y estrategia. Juega sola todas las horas contra los mejores motores abiertos, **absorbe a los que le ganan** y sube de versión a medida que aprende.

### ▶ Jugá en **https://theotrosman.github.io/chess/**

**Versión actual: v0.67** · [historial de versiones](CHANGELOG.md): las mejoras al código y lo que La Cabra va aprendiendo sola en la Arena (esa parte se escribe sola cada hora).

![La Cabra en números](docs/img/summary.svg)

![Partida en modo análisis: flechas, clasificación de jugadas y el panel de por qué eligió cada jugada](docs/img/jugar-hd.png)

> Todo está en castellano rioplatense, incluido el código, para que se entienda sin ser programador. Corre entero en el navegador (Stockfish compilado a WebAssembly); el entrenamiento corre en GitHub Actions.

---

## Índice

1. [Ciencia de datos: cómo le va y cómo aprende](#ciencia-de-datos-cómo-le-va-y-cómo-aprende)
2. [Cómo decide cada jugada](#cómo-decide-cada-jugada)
3. [La Arena: el cambiaformas](#la-arena-el-cambiaformas)
4. [La página](#la-página)
5. [Sumá tu navegador al entrenamiento](#sumá-tu-navegador-al-entrenamiento)
6. [Archivos](#archivos)
7. [Privacidad y licencias](#privacidad-y-licencias)

---

## Ciencia de datos: cómo le va y cómo aprende

Los gráficos de esta sección los regenera `scripts/charts.mjs` **cada hora**, con las partidas reales de la Arena (`data/arena.json`).

### 1. Resultados contra cada rival

Cada rival juega cada apertura **con los dos colores** y piensa el mismo tiempo que La Cabra, para que la comparación sea justa. **No hay adjudicaciones:** se gana sólo por jaque mate, y las tablas son únicamente las del reglamento (ahogado, triple repetición, 50 jugadas o material insuficiente). Una partida que no termina a tiempo se descarta.

![Resultados por rival](docs/img/results.svg)

### 2. Elo estimado, con intervalo de confianza

No es un número puesto a mano. Es su **Elo de rendimiento** contra los rivales que tienen Elo conocido en la lista CCRL 40/15 (Stockfish 17.1 ≈ 4080, Stormphrax 8 ≈ 4070, Halogen 16 ≈ 3895):

```
puntaje S = (victorias + tablas/2) / partidas
Elo = Elo medio de los rivales + 400 · log10( S / (1 − S) )
IC 95 % = ± 1,96 · √(S(1−S)/n) · 400 / (ln 10 · S(1−S))
```

Las partidas de la Arena son mucho más rápidas que las de CCRL, así que es una estimación, con el intervalo a la vista.

![Elo estimado](docs/img/elo.svg)

### 3. Qué aperturas le funcionan (y las usa)

Las estadísticas por apertura vuelven al bot: su repertorio prefiere las aperturas en las que mejor puntúa contra motores, sumadas a un repertorio "anti-motor" de estructuras cerradas.

![Puntaje por apertura](docs/img/openings.svg)

### 4. ¿Incomodar funciona? Un experimento

La inteligencia Presión elige jugadas que dejan al rival con pocas respuestas buenas. ¿Eso hace que se equivoque más? Cada partida registra, después de cada jugada de La Cabra, si el rival se equivocó: la evaluación de La Cabra sube 60 cp o más para su jugada siguiente. Después se compara la tasa de errores tras jugadas de presión con la tasa tras jugadas normales, con un **test z de dos proporciones**. Recién se declara que funciona con p < 0,05.

![Efecto de la Presión](docs/img/pressure.svg)

### 5. Los modelos detrás de cada decisión

| Modelo | Para qué |
|---|---|
| **Logística de Lichess** `P(ganar) = 1/(1+e^(−0,00368·cp))` | Barra de ventaja, precisión y clasificación de jugadas |
| **WDL de Stockfish** (victoria/tablas/derrota en ‰) | Entre jugadas casi iguales, elegir la de más chances de **ganar**, no de empatar |
| **Monte Carlo** (Presión) | Imaginar la partida varias veces, en paralelo, con un rival que se equivoca como uno real, y medir cuánto le cuesta acertar |
| **Búsqueda evolutiva** (autoajuste) | Cada hora juega contra un "mutante" de sí misma con parámetros distintos; si el mutante gana con claridad, adopta sus parámetros |
| **Elo con intervalo de confianza** | Medir su fuerza real contra referencias externas |
| **Frecuencias de 1,4 M de partidas de maestros** | Saber qué se juega y con qué resultado en cada posición |

---

## Cómo decide cada jugada

![El panel "por qué esta jugada": qué opinó cada inteligencia y qué fuentes consultó](docs/img/jugar-razones.jpg)

| Inteligencia | Qué hace |
|---|---|
| **Calculador** | Stockfish, una sola línea lo más profunda posible (60 % del tiempo) |
| **Profeta** | Verifica las candidatas a la misma profundidad; sólo las verificadas pueden ganar |
| **Memoria** | 3.866 aperturas con nombre y la base de maestros de Lichess |
| **Lector** | Tu intención: amenazas (jugada nula), plan típico de tu apertura, predicción de tu jugada |
| **Atacante** | Presión sobre el rey y sacrificios de pieza |
| **Estratega** | Patrones: columnas abiertas, peones pasados, pareja de alfiles, finales |
| **Absorbidos** | Nube de Lichess (profundidad 40–70), ChessDB (~50), tablas Syzygy (perfectas con 7 piezas o menos) y los modelos absorbidos |
| **Presión** | Monte Carlo en un segundo motor, en paralelo: jugadas que dejan al rival con una sola respuesta buena |
| **Boa** | La estrategia de Karpov y del bot Mittens: con ventaja, restringir, no apurarse a comer peones, alargar |

**Aprende de sus derrotas.** Cada vez que pierde (o empata una partida que tenía ganada), el servidor vuelve a analizar con Stockfish 19 los momentos donde se le cayó la evaluación y anota la jugada mala y la buena en `data/errors.json`. La Cabra consulta ese libro de errores en cada jugada, en la Arena y cuando juega contra vos: no repite una jugada que ya le hizo perder. También arma un **repertorio propio** con el puntaje de cada jugada de apertura (promedio bayesiano).

**La regla del árbitro.** Las inteligencias sólo **desempatan**: nunca elige una jugada más de 0,08 peones peor que la mejor. Las excepciones están acotadas: hasta 0,15 si sube claramente las chances de ganar, si es un sacrificio sano o si deja al rival con una sola respuesta buena; hasta 0,30 si la nube de Lichess, con análisis mucho más profundos, la prefiere. Si no está peor, **castiga repetir posiciones** para no conformarse con tablas.

**Brillantes con el criterio de chess.com.** Un **sacrificio de pieza** (no de peones), que sea la mejor jugada o casi, que no te deje en mala posición y que sin ella no estuvieras ya ganado. Fuera del modo análisis sólo se muestran los brillantes.

---

## La Arena: el cambiaformas

`.github/workflows/arena.yml` corre **todas las horas** con 17 tareas en paralelo. Primero baja y compila los motores una sola vez; después, en cada tarea, La Cabra (sobre Stockfish 19 nativo) juega 45 minutos contra:

- **motores (los más fuertes de la lista CCRL):** Stockfish de desarrollo (la compilación más nueva), Stockfish 19, 18 y 17.1, PlentyChess 8, Reckless 0.10, Alexandria 9.1, Integral 8, Stormphrax 8, Halogen 16.8, Viridithas 20, Berserk 14 y Obsidian 16;
- **APIs:** nube de Lichess, ChessDB y tablas de finales;
- **su mutante**, con parámetros cambiados al azar.

Los motores rivales piensan el mismo tiempo que La Cabra, con la misma memoria (256 MB) y también hacen **ponder** (siguen calculando durante el turno de La Cabra). Los rivales a los que ya les gana con claridad (Stockfish 16, Koivisto 9, Halogen 16, Turbulence y Maia) se retiraron de la matriz; su historial sigue en las estadísticas.

Al terminar, `scripts/arena-merge.mjs` junta todo y lo sube al repo solo:

- **Absorción con SPRT** (el test secuencial que usa Stockfish): si se demuestra que un motor es al menos 15 Elo más fuerte, pasa a ser **su motor** (La Cabra cambia de forma); si es una API, pasa a votar en cada jugada.
- **Autoajuste bayesiano + SPRT:** un candidato con otros parámetros juega muchas partidas a lo largo de varias corridas; SPRT decide si es mejor, y un modelo bayesiano propone el siguiente candidato según lo que ya funcionó.
- **Novedades:** contra la nube de Lichess y ChessDB busca jugadas poco jugadas para sacarlos de su base de datos.
- **Versiones:** cada absorción, ajuste, cambio de motor o cada 200 partidas suma versión (empezó en la **v0.43**). El historial queda en la página de la Arena.
- **Elo y estadísticas** recalculados, y los gráficos de este README regenerados.

La web carga lo aprendido (`data/arena.json`, `data/params.json`), así que cuando jugás vos, jugás contra la última versión.

---

## La página

- **Jugar:** elegís blancas, negras o al azar; barra de ventaja; stickers de clasificación; revisión al final; rotar tablero; descarga en PGN (con `[%eval]` y NAGs), FEN o directo a Lichess.
- **Modo análisis** (botón del ojo): mejor jugada, lo que espera que juegues, tu amenaza, su plan, las líneas del motor y todas las clasificaciones. Sin él, no te sugiere nada.
- **Arena:** resultados globales, progreso de cada rival hacia la absorción, historial de versiones y las últimas partidas, cada una con **Revisar** (se abre con el analista completo) y su PGN.
- **Aprender:** cómo piensa, la estadística detrás (Elo, probabilidad de ganar, precisión), principios de ajedrez, cómo jugarle y bibliografía.

Para correrla localmente:

```bash
python3 -m http.server 8000
```

---

## Sumá tu navegador al entrenamiento

Si abrís la página de la Arena y la dejás jugando, tu navegador también entrena a La Cabra, **sin hacer nada más**:

1. Cada partida terminada se manda sola a un canal público de [ntfy.sh](https://ntfy.sh). Sólo viajan las jugadas y el resultado.
2. En la corrida horaria, la Action lee el canal desde el último mensaje procesado y **valida cada partida jugada por jugada**: jugadas legales, y que haya terminado en el tablero (jaque mate o tablas del reglamento).
3. Las partidas válidas se suman a las estadísticas, al Elo y a la versión, igual que las de GitHub Actions.

Si no hay conexión, las partidas esperan en el navegador y se mandan después.

---

## Archivos

```
index.html, arena.html, learn.html, style.css
src/app.js             tablero, turnos, paneles, revisión y descargas
src/ensemble.js        las nueve inteligencias, el Monte Carlo y el árbitro
src/analyst.js         segundo motor: barra, clasificación de jugadas y precisión
src/features.js        rasgos de la posición y detector de sacrificios de pieza
src/knowledge.js       planes de aperturas, patrones y repertorio anti-motor
src/oracles.js         nube de Lichess, ChessDB, tablas de finales y absorbidos
src/openings*.js       libro de aperturas
src/explorer.js        partidas de maestros (Lichess)
src/arena.js           Arena del navegador y aportes a la global
scripts/arena-node.mjs corredor de la Arena en GitHub Actions (motores nativos)
scripts/arena-merge.mjs absorción, autoajuste, versiones, Elo y estadísticas
scripts/web-games.mjs  lee y valida las partidas que mandan los navegadores
scripts/charts.mjs     gráficos del README
scripts/get-engines.sh motores para la Arena
data/                  arena.json, params.json y el libro de aperturas
```

---

## Privacidad y licencias

- Las posiciones de la partida (FEN) se consultan en `explorer.lichess.ovh`, `lichess.org` (nube), `chessdb.cn` y `tablebase.lichess.ovh`. No se manda nada más.
- El récord contra vos y tus preferencias quedan en tu navegador. Las partidas de la Arena del navegador (sólo jugadas y resultado, sin datos de quien juega) se publican en el canal de ntfy.sh para sumarse a la Arena global.

GPL-3.0 (incluye Stockfish). Piezas cburnett de Colin M. L. Burnett (GPLv2+). chess.js es BSD-2 y la base de aperturas de lichess-org/chess-openings es CC0. Los motores de la Arena se bajan de sus repositorios oficiales y no se redistribuyen.
