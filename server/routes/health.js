const express = require('express');

function createHealthRouter({ db, pubsub, wsHub, simulator, aiService, config }) {
  const router = express.Router();

  router.get('/health', async (_req, res) => {
    try {
      await db.get('SELECT 1 AS ok');
      res.status(200).json({
        status: 'ok',
        service: 'krikbuzz-live',
        instanceId: config.instanceId,
        database: db.dialect,
        pubsub: pubsub.mode,
        aiProvider: aiService.getActiveProvider(),
        simulatorRunning: simulator.running,
        connectedFans: wsHub.getConnectedCount(),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({ status: 'error', error: err.message });
    }
  });

  return router;
}

module.exports = { createHealthRouter };
