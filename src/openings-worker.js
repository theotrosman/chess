// Construye el índice de aperturas fuera del hilo principal.
import { buildIndex } from './openings-index.js';

onmessage = async (e) => {
  const text = await (await fetch(e.data)).text();
  const { names, book, through, count } = buildIndex(text);
  postMessage({ names, book, through, count });
};
