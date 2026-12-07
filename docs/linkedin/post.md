I built a chess bot that eats other chess engines.

It's called Gruff. It has no neural net of its own: it sits on top of Stockfish and adds 9 "intelligences" that vote on every move. One remembers 1.4M master games, one reads your threats, one runs Monte Carlo simulations looking for moves that leave the opponent a single good reply. Stockfish keeps the final word: nothing gets played unless it's verified within 0.08 pawns of the best move.

Then I let it loose. Every hour, GitHub Actions throws it at Stockfish 19, 18 and 17.1, the Lichess cloud, ChessDB, Stormphrax, Halogen, Viridithas and more. No adjudication: checkmate or a rulebook draw only. If an engine proves stronger (SPRT, the same test the Stockfish team uses), Gruff absorbs it. When it loses, it re-analyzes the game and writes the mistake into a book it never repeats.

~1,900 games in:
- ahead on score against every engine it has played 80+ games against
- opponents blunder 2.1× more often after its "pressure" moves (p < 0.0001, 114k moves)
- performance Elo 4076 ± 34 against CCRL-rated engines (fast games, so treat it as an estimate)

The honest part: most games are draws, and against Stockfish 19 it's 21 wins to 18. Basically even. But it's the first thing I've built that I can't beat, and it keeps getting better while I sleep.

Play it in your browser: https://theotrosman.github.io/chess/
Code: https://github.com/theotrosman/chess
