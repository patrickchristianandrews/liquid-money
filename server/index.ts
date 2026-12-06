import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { apiRouter } from './routes/api.js';
import { startBackgroundScheduler } from './engines/scheduler.js';

const PORT = Number(process.env.PORT || 4173);
// Default to localhost for private single-machine mode; set HOST=0.0.0.0 when self-hosting behind HTTPS (Tailscale / Cloudflare Tunnel / Caddy)
const HOST = process.env.HOST || '127.0.0.1';

const app = express();
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.plaid.com', 'https://*.plaid.com', 'https://cdn.teller.io'],
        frameSrc: ["'self'", 'https://cdn.plaid.com', 'https://*.plaid.com', 'https://teller.io', 'https://*.teller.io'],
        connectSrc: ["'self'", 'https://*.plaid.com', 'https://*.teller.io'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'https://*.plaid.com'],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(cookieParser());
app.use(express.json({ limit: '15mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', app: 'Liquid Money', multiUser: true, pwa: true, bind: HOST });
});

app.use('/api', apiRouter);

const hereDir = path.dirname(fileURLToPath(import.meta.url));
const clientDist = fs.existsSync(path.resolve(process.cwd(), 'client', 'dist'))
  ? path.resolve(process.cwd(), 'client', 'dist')
  : path.resolve(hereDir, '..', '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

startBackgroundScheduler();

app.listen(PORT, HOST, () => {
  console.log(`Liquid Money secure local/multi-user PWA listening at http://${HOST}:${PORT}`);
});
