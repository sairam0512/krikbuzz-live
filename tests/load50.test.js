const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const { createKrikbuzzApp } = require('../server/app');

describe('M3 Realtime Load & Reconnect Replay Test (50 Concurrent Clients < 1s)', () => {
  let ctx;
  let baseUrl;
  let wsBaseUrl;
  let adminToken;

  before(async () => {
    ctx = await createKrikbuzzApp({
      databaseUrl: '',
      sqlitePath: ':memory:',
      redisUrl: '',
      enableSimulator: false,
      simulatorOversPerInnings: 5,
      llm: { geminiApiKey: '', groqApiKey: '', openRouterApiKey: '', openaiApiKey: '' },
    });

    await new Promise((resolve) => {
      ctx.server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = ctx.server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}`;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: ctx.config.adminEmail,
        password: ctx.config.adminPassword,
      }),
    });
    const loginData = await loginRes.json();
    adminToken = loginData.token;
  });

  after(async () => {
    await ctx.shutdown();
  });

  async function simulateBall(runs = 1) {
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ runs }),
    });
    const data = await res.json();
    assert.equal(res.status, 201);
    return data.ball;
  }

  function connectClient(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const state = { ws, balls: [], arrivalTimes: new Map() };
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'ball') {
          state.balls.push(msg);
          state.arrivalTimes.set(msg.seq, Date.now());
        }
      });
      ws.once('open', () => resolve(state));
      ws.once('error', reject);
    });
  }

  it('fans out every ball to all 50 concurrent WS clients in under 1000ms and replays missed balls in order on reconnect', async () => {
    const CLIENT_COUNT = 50;
    const clients = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => connectClient(`${wsBaseUrl}/ws?matchId=demo`))
    );

    assert.equal(ctx.wsHub.getConnectedCount('demo'), CLIENT_COUNT);

    // Emit 3 live balls and measure fan-out latency across all 50 clients
    const liveSeqs = [];
    for (const runs of [4, 1, 6]) {
      const sentAt = Date.now();
      const ball = await simulateBall(runs);
      liveSeqs.push(ball.seq);

      // Wait until every single one of the 50 clients receives this seq (max 1000ms)
      const deadline = sentAt + 1000;
      while (Date.now() < deadline) {
        if (clients.every((c) => c.arrivalTimes.has(ball.seq))) break;
        await new Promise((r) => setTimeout(r, 5));
      }

      let maxLatencyMs = 0;
      for (const c of clients) {
        assert.ok(c.arrivalTimes.has(ball.seq), `Client missed ball seq=${ball.seq}`);
        const latency = c.arrivalTimes.get(ball.seq) - sentAt;
        if (latency > maxLatencyMs) maxLatencyMs = latency;
      }
      assert.ok(maxLatencyMs < 1000, `Fan-out latency ${maxLatencyMs}ms exceeded 1000ms`);
    }

    // Disconnect 10 clients at their last received seq
    const lastSeqBeforeDrop = liveSeqs[liveSeqs.length - 1];
    const droppedClients = clients.slice(0, 10);
    for (const c of droppedClients) {
      c.ws.close();
    }
    await new Promise((r) => setTimeout(r, 80));

    // Emit 4 balls while those 10 clients are offline
    const missedSeqs = [];
    for (const runs of [0, 2, 4, 1]) {
      const ball = await simulateBall(runs);
      missedSeqs.push(ball.seq);
    }

    // Reconnect all 10 clients with ?since=<lastSeqBeforeDrop>
    const reconnected = await Promise.all(
      Array.from({ length: 10 }, () =>
        connectClient(`${wsBaseUrl}/ws?matchId=demo&since=${lastSeqBeforeDrop}`)
      )
    );

    // Emit 1 more live ball immediately after reconnect
    const postReconnectBall = await simulateBall(6);
    const expectedOrder = [...missedSeqs, postReconnectBall.seq];

    // Wait briefly for replay + live ball delivery
    const waitUntil = Date.now() + 1000;
    while (Date.now() < waitUntil) {
      if (reconnected.every((c) => c.balls.length >= expectedOrder.length)) break;
      await new Promise((r) => setTimeout(r, 10));
    }

    for (const c of reconnected) {
      const receivedSeqs = c.balls.map((b) => b.seq);
      assert.deepEqual(
        receivedSeqs,
        expectedOrder,
        `Reconnected client must receive missed balls ${missedSeqs} strictly before live ball ${postReconnectBall.seq} with no duplicates`
      );
    }

    // Cleanup sockets
    for (const c of [...clients.slice(10), ...reconnected]) {
      c.ws.close();
    }
  });
});
