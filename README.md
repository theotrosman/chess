# Ensemble Chess

Un bot de ajedrez que piensa en voz alta. Vos jugás siempre con blancas; a la derecha ves la "mente" del bot trabajando: una red de cinco inteligencias que leen la posición, leen tu intención y discuten cada jugada candidata antes de que un árbitro decida.

Todo corre en el navegador (Stockfish 17.1 compilado a WebAssembly), sin servidor.

## Cómo jugar

```bash
python3 -m http.server 8000
```

Abrí <http://localhost:8000>. Hace falta un servidor porque el motor corre en un Web Worker, y eso no funciona abriendo el archivo directamente (`file://`). Sirve también GitHub Pages.

- Click o arrastre para mover. El selector **Pensar** fija cuánto tiempo piensa el bot por jugada.
- `?fen=<FEN>` arranca desde cualquier posición. Si les toca a las negras, el bot mueve primero. Por ejemplo, el mate de Philidor: [`?fen=6k1/5ppp/8/8/3qn3/Q7/6PP/5R1K b - - 0 1`](http://localhost:8000/?fen=6k1/5ppp/8/8/3qn3/Q7/6PP/5R1K%20b%20-%20-%200%201)

## El ensemble

| Inteligencia | Qué hace |
|---|---|
| **Calculador** | Stockfish 17.1 NNUE con MultiPV 5: las cinco mejores líneas. |
| **Lector** | Lee tu intención. Hace una *jugada nula* ("si yo pasara, ¿qué harías?") para encontrar tu amenaza. Mira hacia qué flanco jugás, si avanzás peones contra mi rey, si cambiás piezas y cuánta presión ponés sobre mi enroque. Mientras pensás, analiza la posición desde tu lado y predice tu próxima jugada (flecha azul punteada); después lleva la cuenta de cuánto acierta. |
| **Profeta** | Relee más hondo las cuatro mejores candidatas (`searchmoves`), para no caer en lo que se ve a poca profundidad. |
| **Atacante** | Mide la presión sobre tu rey al final de la línea, los jaques y los sacrificios: material que entrego y no recupero enseguida. |
| **Estratega** | Centro, movilidad y seguridad de mi rey. |
| **Árbitro** | Parte de la evaluación del motor y suma el bono de las otras inteligencias. Solo puede elegir entre jugadas que están a menos de 25 centipeones de la mejor (65 si es un sacrificio sano), así que el estilo nunca regala la partida. Cuando hay mate, va por el más rápido. |

La jugada se anota **!!** cuando es un sacrificio que el motor considera tan bueno como la mejor línea, y **!** cuando es la única que sostiene la posición.

En el panel:

- **La red:** a la izquierda, los rasgos de la posición; en el medio, las cinco inteligencias; a la derecha, las candidatas. El grosor y el color de cada arista indican cuánto pesa y en qué sentido (verde a favor, rojo en contra).
- **Leyendo adelante:** las líneas que el motor está calculando en ese momento.
- **Tu intención:** el plan que el Lector cree que tenés, tu amenaza (flecha roja) y la predicción de tu jugada.
- **Candidatas:** la opinión de cada inteligencia y el bono final.

## Estructura

```
index.html, style.css
src/app.js        tablero, turnos y panel
src/ensemble.js   las inteligencias, el lector de intención y el árbitro
src/engine.js     cliente UCI para Stockfish en un Web Worker
src/features.js   rasgos de la posición (presión sobre el rey, centro, movilidad, material)
src/network.js    dibujo animado de la red
vendor/           chess.js 1.4.0 (BSD-2) y Stockfish 17.1 lite single-thread (GPL-3)
```

## Licencia

GPL-3.0, porque incluye Stockfish. chess.js mantiene su licencia BSD (`vendor/chess.js.LICENSE`).
