import { EXPLAIN } from './scoring.js';

const strip = (s, word) => s.replace(new RegExp(`^${word} \\([^)]*\\) `), '');
document.getElementById('ea').textContent = strip(EXPLAIN.accuracy, 'Accuracy');
document.getElementById('er').textContent = strip(EXPLAIN.reliability, 'Reliability');
document.getElementById('es').textContent = EXPLAIN.status;
