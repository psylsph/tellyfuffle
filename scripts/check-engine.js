// Used by .github/workflows/engine.yml: start the built-in model as the game does, ask it a
// question, and fail if the answer is wrong or slow (a build without AVX2 would be very slow).

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BuiltinModel } from '../hub/llm.js';

const MIN_TOKENS_PER_SECOND = 5;
const model = new BuiltinModel({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), log: console.log });
try {
  const url = await model.start();
  const res = await fetch(`${url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'List the days of the week in order, separated by commas.' }],
      max_tokens: 40, temperature: 0, chat_template_kwargs: { enable_thinking: false },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const reply = await res.json();
  const text = reply.choices[0].message.content;
  const speed = reply.timings.predicted_per_second;
  console.log(`  Reply: ${text.trim()}\n  Speed: ${speed.toFixed(1)} tokens per second`);
  if (!/monday.*wednesday.*sunday/is.test(text)) throw new Error('That is not the right answer.');
  if (!(speed >= MIN_TOKENS_PER_SECOND)) throw new Error(`Too slow: expected at least ${MIN_TOKENS_PER_SECOND}.`);
} catch (e) {
  console.error(`  Failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  model.stop();
}
