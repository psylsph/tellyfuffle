// Stands in for llama-server: takes the same arguments, answers /health and chats, no model.
// FAKE_ENGINE: "crash" exits at once; "die" answers one chat, then exits.
import http from 'node:http';

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
if (process.env.FAKE_ENGINE === 'crash') { console.error('cannot load model'); process.exit(3); }
http.createServer((req, res) => {
  if (req.url === '/health') return res.end('{"status":"ok"}');
  req.resume();
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: `auth:${req.headers.authorization ?? 'none'}` } }] }),
      () => { if (process.env.FAKE_ENGINE === 'die') process.exit(0); });
  });
}).listen(Number(arg('--port')), '127.0.0.1');
