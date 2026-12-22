const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const { createKrikbuzzApp } = require('../server/app');

describe('Krikbuzz Live Full Contract Integration Tests (M1-M7 & G2)', () => {
  let ctx;
  let baseUrl;
  let wsBaseUrl;
  let adminToken;
  let fanToken;
  let fan2Token;

  before(async () => {
    ctx = await createKrikbuzzApp({
      databaseUrl: '',
      sqlitePath: ':memory:',
      redisUrl: '',
      enableSimulator: false, // Drive balls deterministically via admin simulate in contract tests
      simulatorOversPerInnings: 2,
      llm: { geminiApiKey: '', groqApiKey: '', openRouterApiKey: '', openaiApiKey: '' },
    });

    await new Promise((resolve) => {
      ctx.server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = ctx.server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  after(async () => {
    await ctx.shutdown();
  });

  async function req(path, { method = 'GET', body, token } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  it('GET /api/health returns { status: "ok" }', async () => {
    const { status, data } = await req('/api/health');
    assert.equal(status, 200);
    assert.equal(data.status, 'ok');
  });

  it('M1: signup, login, Bearer auth, and server-side fan vs admin role enforcement', async () => {
    // Public signup must force role='fan' even if client attempts role='admin'
    const s1 = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'testfan1@example.com', password: 'Password123', name: 'Fan One', role: 'admin' },
    });
    assert.equal(s1.status, 201);
    assert.ok(s1.data.token);
    assert.equal(s1.data.user.role, 'fan');
    fanToken = s1.data.token;

    // Duplicate email rejected
    const dup = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'testfan1@example.com', password: 'Password123', name: 'Fan One' },
    });
    assert.equal(dup.status, 409);

    // Second fan signup
    const s2 = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: 'testfan2@example.com', password: 'Password123', name: 'Fan Two' },
    });
    assert.equal(s2.status, 201);
    fan2Token = s2.data.token;

    // Login seeded admin
    const adminLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: ctx.config.adminEmail, password: ctx.config.adminPassword },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    adminToken = adminLogin.data.token;

    // POST /api/matches/demo/simulate must be admin only
    const noAuth = await req('/api/matches/demo/simulate', { method: 'POST', body: { runs: 1 } });
    assert.equal(noAuth.status, 401);

    const fanTry = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: fanToken,
      body: { runs: 1 },
    });
    assert.equal(fanTry.status, 403);

    const adminTry = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs: 4 },
    });
    assert.equal(adminTry.status, 201);
    assert.equal(adminTry.data.ball.runs, 4);
  });

  it('M2: GET /api/matches and GET /api/matches/demo/balls?since=<seq> return sequenced deliveries', async () => {
    const matchesRes = await req('/api/matches');
    assert.equal(matchesRes.status, 200);
    assert.ok(matchesRes.data.matches.some((m) => m.id === 'demo'));

    const allBalls = await req('/api/matches/demo/balls?since=0');
    assert.equal(allBalls.status, 200);
    assert.ok(allBalls.data.balls.length >= 2);

    const firstSeq = allBalls.data.balls[0].seq;
    const afterFirst = await req(`/api/matches/demo/balls?since=${firstSeq}`);
    assert.equal(afterFirst.status, 200);
    assert.ok(afterFirst.data.balls.every((b) => b.seq > firstSeq));
  });

  it('M4: predictions lock once over starts, reject duplicates, and score accurately on leaderboard', async () => {
    // Over 1 already has balls bowled -> must be locked (409)
    const locked = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    assert.equal(locked.status, 409);

    // Invalid bucket -> 400
    const badBucket = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '99+' },
    });
    assert.equal(badBucket.status, 400);

    // Fan 1 predicts '11+' for Innings 1, Over 2
    const p1 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '11+' },
    });
    assert.equal(p1.status, 201);

    // Duplicate prediction by Fan 1 for same over -> 409
    const p1Dup = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '0-5' },
    });
    assert.equal(p1Dup.status, 409);

    // Fan 2 predicts '6-10' (adjacent to '11+') for Innings 1, Over 2
    const p2 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fan2Token,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(p2.status, 201);

    // Finish Over 1 (up to 6 legal balls)
    let matchInfo = (await req('/api/matches/demo')).data.match;
    while (matchInfo.scorecard.legalBalls < 6) {
      await req('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { runs: 1 } });
      matchInfo = (await req('/api/matches/demo')).data.match;
    }

    // Bowl Over 2 scoring 14 runs (6 + 4 + 4 + 0 + 0 + 0 = 14 -> bucket '11+')
    const over2Runs = [6, 4, 4, 0, 0, 0];
    for (const r of over2Runs) {
      await req('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { runs: r } });
    }

    const lb = await req('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    const fan1Row = lb.data.leaderboard.find((r) => r.name === 'Fan One');
    const fan2Row = lb.data.leaderboard.find((r) => r.name === 'Fan Two');
    assert.equal(fan1Row.points, 10, 'Exact bucket must award 10 points');
    assert.equal(fan2Row.points, 3, 'Adjacent bucket must award 3 points');
  });

  it('M5: fan chat broadcasts in realtime, enforces 422 moderation and 5 msg / 10s rate limit', async () => {
    // Abusive message -> HTTP 422
    const abused = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are a fucking idiot' },
    });
    assert.equal(abused.status, 422);

    // Connect a WS listener to confirm realtime chat fan-out
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo`);
    await new Promise((resolve) => ws.once('open', resolve));
    const receivedChat = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'chat') receivedChat.push(msg);
    });

    // Send 5 clean messages rapidly -> all succeed (201)
    for (let i = 1; i <= 5; i++) {
      const r = await req('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `Go India cheer #${i}!` },
      });
      assert.equal(r.status, 201);
    }

    // 6th message within 10s -> HTTP 429
    const sixth = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'Sixth message should be rate limited' },
    });
    assert.equal(sixth.status, 429);

    await new Promise((r) => setTimeout(r, 100));
    assert.equal(receivedChat.length, 5);
    ws.close();
  });

  it('M6(b) & G2: Ask the match returns grounded answers, refuses out-of-scope queries, and innings summary exists', async () => {
    const askTop = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(askTop.status, 200);
    assert.ok(typeof askTop.data.answer === 'string' && askTop.data.answer.length > 10);
    assert.equal(askTop.data.refused, false);

    const askOos = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the ticket price and weather forecast?' },
    });
    assert.equal(askOos.status, 200);
    assert.equal(askOos.data.refused, true);

    // Wait briefly for async G2 innings summary (innings 1 finished after 2 overs above)
    await new Promise((r) => setTimeout(r, 150));
    const matchRes = await req('/api/matches/demo');
    assert.ok(matchRes.data.match.inningsSummaries.length >= 1);
    assert.equal(matchRes.data.match.inningsSummaries[0].highlights.length, 3);
  });
});
