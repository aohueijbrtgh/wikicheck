import { EXPLAIN } from './scoring.js';

// Drops the leading "Accuracy (0-100)" (the heading already says it) and starts with "This score".
const strip = (s, word) => s.replace(new RegExp(`^${word} \\([^)]*\\) `), 'This score ');
document.getElementById('ea').textContent = strip(EXPLAIN.accuracy, 'Accuracy');
document.getElementById('er').textContent = strip(EXPLAIN.reliability, 'Reliability');
document.getElementById('es').textContent = EXPLAIN.status;
