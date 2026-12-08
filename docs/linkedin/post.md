I built a chess bot that hunts other chess engines.

It's called Gruff. On every move, 9 different minds vote on what to play. One remembers 1.4 million master games, one reads your threats, and one looks for the moves that make opponents crack under pressure.

Every hour it plays the strongest engines in the world on its own, including Stockfish, the Lichess cloud and ChessDB. When it loses, it learns from the mistake. When an engine beats it, it absorbs it.

After almost 1,900 games it's ahead of every engine it has faced, opponents blunder twice as often against it, and its rating is around 4000 Elo. For reference, the world champion is around 2800.

You can try to beat it for free in your browser: https://theotrosman.github.io/chess/
The code is open source: https://github.com/theotrosman/chess
