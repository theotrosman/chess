# Maia weights

`maia-1100.pb.gz`, `maia-1500.pb.gz` and `maia-1900.pb.gz` are the Maia Chess networks by
Reid McIlroy-Young, Siddhartha Sen, Jon Kleinberg and Ashton Anderson (CSSLab, University of Toronto),
downloaded unchanged from https://github.com/CSSLab/maia-chess (GPL-3.0).

Paper: *Aligning Superhuman AI with Human Behavior: Chess as a Model System*, KDD 2020.

Gruff reads them in the browser with `src/maia.js` (lc0 protobuf format, 6 residual blocks with
squeeze-and-excitation, 64 filters, convolutional policy head).
