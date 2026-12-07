import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Vite plugin, dev server only: POST /__ai-log saves the body (the AI cars' traces, see
 * Game.saveAiLog) as ai-logs/ai-<time>.json in the project, and answers with the file's path.
 * @returns {import('vite').Plugin}
 */
export function aiLogs() {
  return {
    name: 'ai-logs',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__ai-log', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
          const dir = resolve(server.config.root, 'ai-logs');
          mkdirSync(dir, { recursive: true });
          const name = `ai-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
          writeFileSync(resolve(dir, name), Buffer.concat(chunks));
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ file: `ai-logs/${name}` }));
        });
      });
    },
  };
}
