const config = require('./config');
const { createKrikbuzzApp } = require('./app');

async function main() {
  const ctx = await createKrikbuzzApp(config);
  const { server, db, pubsub, aiService } = ctx;

  server.listen(config.port, '0.0.0.0', () => {
    console.log(
      `[Krikbuzz Live] Listening on http://localhost:${config.port} (instance=${config.instanceId}, db=${db.dialect}, pubsub=${pubsub.mode}, ai=${aiService.getActiveProvider()})`
    );
  });

  let closing = false;
  const gracefulShutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`[Krikbuzz Live] Received ${signal}, shutting down...`);
    await ctx.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[Krikbuzz Live] Fatal boot error:', err);
  process.exit(1);
});
