require('dotenv').config();
const path = require('path');

function toInt(val, fallback) {
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const config = {
  port: toInt(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-live-dev-secret-change-in-prod-2026',
  instanceId: process.env.INSTANCE_ID || `inst-${Math.random().toString(36).slice(2, 8)}`,
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  sqlitePath: process.env.SQLITE_PATH
    ? (process.env.SQLITE_PATH === ':memory:' ? ':memory:' : path.resolve(process.env.SQLITE_PATH))
    : path.resolve(__dirname, '..', 'data', 'krikbuzz.db'),
  redisUrl: (process.env.REDIS_URL || '').trim(),
  simulatorIntervalMs: Math.min(toInt(process.env.SIMULATOR_INTERVAL_MS, 2500), 2900),
  simulatorOversPerInnings: toInt(process.env.SIMULATOR_OVERS_PER_INNINGS, 10),
  enableSimulator: process.env.DISABLE_SIMULATOR !== 'true',
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@1234',
  demoFanEmail: (process.env.DEMO_FAN_EMAIL || 'fan@krikbuzz.live').toLowerCase(),
  demoFanPassword: process.env.DEMO_FAN_PASSWORD || 'Fan@1234',
  llm: {
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    groqApiKey: (process.env.GROQ_API_KEY || '').trim(),
    groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    openRouterApiKey: (process.env.OPENROUTER_API_KEY || '').trim(),
    openRouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
    openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  },
};

module.exports = config;
