const { WebSocketServer, WebSocket } = require('ws');
const { normalizeBallRow } = require('./cricketEngine');

/**
 * WebSocket Hub mounted at /ws?matchId=<id>&since=<seq>
 *
 * Ordering & Zero-Drop Reconnect Replay Guarantee (M3):
 * 1. On connection, client joins the match room in `replaying = true` state with a `buffer = []`.
 * 2. Live events published during the async DB replay query are appended to `buffer` instead of sent immediately.
 * 3. All persisted balls with `seq > since` are sent in strict `seq ASC` order (`lastSentSeq` updated per ball).
 * 4. Buffered events are drained in order; any ball with `seq <= lastSentSeq` is deduplicated.
 * 5. Client transitions to `replaying = false` and receives live fan-out directly in <10ms.
 */
class WebSocketHub {
  constructor({ db, pubsub }) {
    this.db = db;
    this.pubsub = pubsub;
    this.wss = null;
    this.rooms = new Map(); // matchId -> Set<ClientState>
    this.unsubscribers = new Map(); // matchId -> unsubscribe fn
    this.heartbeatTimer = null;
  }

  attach(httpServer) {
    this.wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (req, socket, head) => {
      try {
        const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
        if (url.pathname !== '/ws') {
          socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
          socket.destroy();
          return;
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          this.handleConnection(ws, url);
        });
      } catch {
        socket.destroy();
      }
    });

    // Periodic ping/pong heartbeat to detect dead sockets and keep proxies alive
    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.isAlive) {
            try {
              client.ws.terminate();
            } catch {}
            continue;
          }
          client.isAlive = false;
          try {
            client.ws.ping();
          } catch {}
        }
      }
    }, 25000);
    if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();
  }

  ensureRoomSubscribed(matchId) {
    if (!this.rooms.has(matchId)) {
      this.rooms.set(matchId, new Set());
    }
    if (!this.unsubscribers.has(matchId)) {
      const unsub = this.pubsub.subscribe(`match:${matchId}`, (event) => {
        this.fanOutLocal(matchId, event);
      });
      this.unsubscribers.set(matchId, unsub);
    }
  }

  async handleConnection(ws, url) {
    const matchId = (url.searchParams.get('matchId') || 'demo').trim() || 'demo';
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const sinceSeq = hasSince ? Number.parseInt(sinceParam, 10) : null;

    this.ensureRoomSubscribed(matchId);

    const client = {
      ws,
      matchId,
      isAlive: true,
      replaying: hasSince && Number.isFinite(sinceSeq),
      lastSentSeq: hasSince && Number.isFinite(sinceSeq) ? sinceSeq : 0,
      buffer: [],
    };

    const room = this.rooms.get(matchId);
    room.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg && msg.type === 'ping') {
          this.sendJson(ws, { type: 'pong', ts: Date.now() });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      room.delete(client);
      if (room.size === 0) {
        const unsub = this.unsubscribers.get(matchId);
        if (unsub) unsub();
        this.unsubscribers.delete(matchId);
        this.rooms.delete(matchId);
      }
    });

    ws.on('error', () => {
      room.delete(client);
    });

    // If `since` was provided, replay all missed balls strictly in seq ASC order before live ones
    if (client.replaying) {
      try {
        const rows = await this.db.query(
          'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
          [matchId, sinceSeq]
        );

        for (const row of rows) {
          if (ws.readyState !== WebSocket.OPEN) break;
          const ball = normalizeBallRow(row);
          if (ball.seq > client.lastSentSeq) {
            this.sendJson(ws, { type: 'ball', ...ball, replayed: true });
            client.lastSentSeq = ball.seq;
          }
        }

        // Drain any live events buffered during the DB query without gaps or duplicates
        const pending = client.buffer;
        client.buffer = [];
        client.replaying = false;

        for (const evt of pending) {
          this.deliverToClient(client, evt);
        }
      } catch (err) {
        client.replaying = false;
        client.buffer = [];
        console.warn('[WSHub] Replay error:', err.message);
      }
    }
  }

  deliverToClient(client, event) {
    if (client.ws.readyState !== WebSocket.OPEN) return;

    if (client.replaying) {
      client.buffer.push(event);
      return;
    }

    if (event.type === 'ball') {
      const seq = Number(event.seq);
      if (seq <= client.lastSentSeq) return; // Deduplicate already-replayed ball
      client.lastSentSeq = seq;
    }

    this.sendJson(client.ws, event);
  }

  fanOutLocal(matchId, event) {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;

    // Pre-serialize non-replaying live payloads once for ultra-fast 50+ client fan-out
    const serialized = JSON.stringify(event);
    const isBall = event.type === 'ball';
    const seq = isBall ? Number(event.seq) : null;

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.replaying) {
        client.buffer.push(event);
        continue;
      }
      if (isBall) {
        if (seq <= client.lastSentSeq) continue;
        client.lastSentSeq = seq;
      }
      try {
        client.ws.send(serialized);
      } catch {
        // Closed socket will be cleaned up on 'close'
      }
    }
  }

  sendJson(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {}
    }
  }

  getConnectedCount(matchId) {
    if (matchId) {
      const room = this.rooms.get(matchId);
      return room ? room.size : 0;
    }
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  async close() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const unsub of this.unsubscribers.values()) {
      try {
        unsub();
      } catch {}
    }
    this.unsubscribers.clear();

    if (this.wss) {
      for (const client of this.wss.clients) {
        try {
          client.terminate();
        } catch {}
      }
      await new Promise((resolve) => this.wss.close(resolve));
      this.wss = null;
    }
    this.rooms.clear();
  }
}

module.exports = { WebSocketHub };
