const express = require('express');

function createChatRouter({ db, pubsub, aiService, rateLimiter, requireAuth }) {
  const router = express.Router();

  // GET /api/matches/:id/chat
  router.get('/:id/chat', async (req, res) => {
    try {
      const matchRow = await db.get('SELECT id FROM matches WHERE id = $1', [req.params.id]);
      if (!matchRow) {
        return res.status(404).json({ error: 'Match not found.' });
      }
      const rows = await db.query(
        `SELECT id, match_id, user_id, user_name, text, created_at
         FROM chat_messages
         WHERE match_id = $1
         ORDER BY id DESC
         LIMIT 60`,
        [req.params.id]
      );

      const messages = rows.reverse().map((r) => ({
        id: Number(r.id),
        matchId: r.match_id,
        userId: Number(r.user_id),
        userName: r.user_name,
        text: r.text,
        createdAt: r.created_at,
      }));
      return res.status(200).json({ messages });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to load chat history.' });
    }
  });

  // POST /api/matches/:id/chat { text }
  router.post('/:id/chat', requireAuth, async (req, res) => {
    try {
      const matchId = req.params.id;
      const matchRow = await db.get('SELECT id FROM matches WHERE id = $1', [matchId]);
      if (!matchRow) {
        return res.status(404).json({ error: 'Match not found.' });
      }

      const text = String(req.body?.text || '').trim();
      if (!text) {
        return res.status(400).json({ error: 'Message text cannot be empty.' });
      }
      if (text.length > 500) {
        return res.status(400).json({ error: 'Message text must be 500 characters or fewer.' });
      }

      // 1. AI Moderation check (M5: returns HTTP 422 on abusive text without consuming rate-limit budget)
      const mod = await aiService.moderateChatMessage(text);
      if (mod.flagged) {
        return res.status(422).json({
          error: 'Message blocked by AI moderation.',
          reason: mod.reason || 'Abusive or inappropriate content detected.',
        });
      }

      // 2. Sliding-window rate limit (M5: 5 messages per 10 seconds per user)
      const rl = await rateLimiter.consume(`chat:${matchId}:${req.user.id}`);
      if (!rl.allowed) {
        res.setHeader('Retry-After', Math.ceil(rl.retryAfterMs / 1000));
        return res.status(429).json({
          error: 'Rate limit exceeded: maximum 5 messages per 10 seconds.',
          retryAfterMs: rl.retryAfterMs,
        });
      }

      const now = new Date().toISOString();
      const inserted = await db.run(
        `INSERT INTO chat_messages (match_id, user_id, user_name, text, created_at)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, match_id, user_id, user_name, text, created_at`,
        [matchId, req.user.id, req.user.name, text, now]
      );
      const row = inserted.rows[0];

      const message = {
        id: Number(row.id),
        matchId: row.match_id,
        userId: Number(row.user_id),
        userName: row.user_name,
        text: row.text,
        createdAt: row.created_at,
      };

      await pubsub.publish(`match:${matchId}`, {
        type: 'chat',
        ...message,
      });

      return res.status(201).json({ message, rateLimitRemaining: rl.remaining });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to send chat message.', detail: err.message });
    }
  });

  return router;
}

module.exports = { createChatRouter };
