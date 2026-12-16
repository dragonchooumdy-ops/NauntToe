import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {createApiRouter} from './server/routes/api.ts';
import {ensureStorageDirectories} from './server/storage/projectStorage.ts';

const PORT = 3000;

async function startServer(): Promise<void> {
  ensureStorageDirectories();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({limit: '2mb'}));

  app.use('/api', createApiRouter());

  const isProduction = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProduction) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NT Recap server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start NT Recap server:', error);
  process.exit(1);
});
