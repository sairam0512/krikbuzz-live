const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');

const defaultConfig = require('./config');
const { Database } = require('./db');
const { PubSubBus } = require('./services/pubsub');
const { WebSocketHub } = require('./services/wsHub');
const { AIService } = require('./services/aiService');
const { SlidingWindowRateLimiter } = require('./services/rateLimiter');
const { MatchSimulator } = require('./services/simulator');
const { createAuthMiddleware, seedDefaultUsers } = require('./services/auth');

const { createHealthRouter } = require('./routes/health');
const { createAuthRouter } = require('./routes/auth');
const { createMatchesRouter } = require('./routes/matches');
const { createPredictionsRouter } = require('./routes/predictions');
const { createChatRouter } = require('./routes/chat');
const { createAskRouter } = require('./routes/ask');

async function createKrikbuzzApp(overrides = {}) {
  const config = {
    ...defaultConfig,
    ...overrides,
    llm: { ...defaultConfig.llm, ...(overrides.llm || {}) },
  };

  const db = new Database({
    databaseUrl: config.databaseUrl,
    sqlitePath: config.sqlitePath,
  });
  await db.init();
  await seedDefaultUsers(db, config);

  const pubsub = new PubSubBus({
    redisUrl: config.redisUrl,
    instanceId: config.instanceId,
  });
  await pubsub.init();

  const aiService = new AIService(config.llm);
  const rateLimiter = new SlidingWindowRateLimiter({
    maxRequests: 5,
    windowMs: 10000,
    redisClient: pubsub.getRedisClient(),
  });
  const wsHub = new WebSocketHub({ db, pubsub });
  const simulator = new MatchSimulator({ db, pubsub, aiService, config });
  await simulator.ensureDemoMatch();

  const app = express();
  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json({ limit: '256kb' }));

  const { attachUser, requireAuth, requireAdmin } = createAuthMiddleware(db, config.jwtSecret);
  app.use(attachUser);

  // API routes matching the required contract exactly
  app.use('/api', createHealthRouter({ db, pubsub, wsHub, simulator, aiService, config }));
  app.use('/api/auth', createAuthRouter({ db, config, requireAuth }));
  app.use('/api/matches', createMatchesRouter({ db, wsHub, simulator, requireAdmin }));
  app.use('/api/matches', createPredictionsRouter({ db, simulator, requireAuth }));
  app.use('/api/matches', createChatRouter({ db, pubsub, aiService, rateLimiter, requireAuth }));
  app.use('/api/matches', createAskRouter({ db, aiService }));

  // Handle unknown /api routes cleanly as JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve built React PWA client when available (single-origin deployment)
  const clientDistDir = path.resolve(__dirname, '..', 'client', 'dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(
      express.static(clientDistDir, {
        maxAge: '1h',
        setHeaders(res, filePath) {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).json({
        name: 'Krikbuzz Live API',
        status: 'ok',
        hint: 'Run "npm run build" to serve the React PWA client on this port.',
      });
    });
  }

  const server = http.createServer(app);
  wsHub.attach(server);

  if (config.enableSimulator) {
    simulator.start();
  }

  async function shutdown() {
    simulator.stop();
    await wsHub.close();
    await new Promise((resolve) => {
      if (server.listening) {
        server.close(() => resolve());
      } else {
        resolve();
      }
    });
    await pubsub.close();
    await db.close();
  }

  return { app, server, db, pubsub, wsHub, simulator, aiService, config, shutdown };
}

module.exports = { createKrikbuzzApp };
