// npm run phi4: run Phi-4 Mini on this machine's CPU with llama-server, for AI teams.
// Then start the game with AI_BASE_URL pointing at it (printed below). Ctrl+C stops it.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLlm } from '../hub/llm.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.LLM_PORT ?? 8089);
const llm = await startLlm({ root, port });
if (!llm) process.exit(1);
console.log(`\n  Start the game with:  AI_BASE_URL=${llm.url} npm start`);
if (!llm.started) process.exit(0);
console.log('  Press Ctrl+C to stop the model.\n');
const stop = () => { llm.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
