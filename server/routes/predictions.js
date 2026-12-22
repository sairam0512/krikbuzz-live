const express = require('express');
const { VALID_BUCKETS } = require('../services/cricketEngine');

function createPredictionsRouter({ db, simulator, requireAuth }) {
  const router = express.Router();

  // POST /api/matches/:id/predictions { innings, over, bucket }
  router.post('/:id/predictions', requireAuth, async (req, res) => {
    try {
      const matchId = req.params.id;
      const matchRow = await db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
      if (!matchRow) {
        return res.status(404).json({ error: 'Match not found.' });
      }

      const innings = Number.parseInt(req.body?.innings, 10);
      const over = Number.parseInt(req.body?.over, 10);
      const bucket = String(req.body?.bucket || '').trim();

      if (!VALID_BUCKETS.includes(bucket)) {
        return res.status(400).json({
          error: `Invalid bucket "${bucket}". Must be one of: ${VALID_BUCKETS.join(', ')}.`,
        });
      }
      if (!Number.isInteger(innings) || innings < 1 || innings > 2) {
        return res.status(400).json({ error: 'innings must be 1 or 2.' });
      }
      if (!Number.isInteger(over) || over < 1 || over > Number(matchRow.overs_limit)) {
        return res.status(400).json({
          error: `over must be between 1 and ${matchRow.overs_limit}.`,
        });
      }

      const currentCycle = Number(matchRow.current_cycle);
      const currentInnings = Number(matchRow.current_innings);

      // Lock check: cannot predict an innings that has already finished
      if (innings < currentInnings) {
        return res.status(409).json({
          error: `Innings ${innings} has already finished; predictions are locked.`,
        });
      }

      // Lock check: once any ball has been bowled in (cycle, innings, over), that over is locked
      if (innings === currentInnings) {
        const startedRow = await db.get(
          `SELECT COUNT(*) AS cnt FROM balls
           WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num >= $4`,
          [matchId, currentCycle, innings, over]
        );
        if (Number(startedRow?.cnt || 0) > 0) {
          return res.status(409).json({
            error: `Over ${over} of innings ${innings} has already started; predictions are locked.`,
          });
        }
      }

      // Duplicate check: one prediction per fan per over (also enforced by DB UNIQUE constraint)
      const existing = await db.get(
        `SELECT id FROM predictions
         WHERE match_id = $1 AND cycle = $2 AND user_id = $3 AND innings = $4 AND over_num = $5`,
        [matchId, currentCycle, req.user.id, innings, over]
      );
      if (existing) {
        return res.status(409).json({
          error: `You have already placed a prediction for innings ${innings}, over ${over}.`,
        });
      }

      const now = new Date().toISOString();
      const inserted = await db.run(
        `INSERT INTO predictions (match_id, cycle, user_id, innings, over_num, bucket, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, match_id, cycle, user_id, innings, over_num, bucket, created_at`,
        [matchId, currentCycle, req.user.id, innings, over, bucket, now]
      );
      const row = inserted.rows[0];

      return res.status(201).json({
        prediction: {
          id: Number(row.id),
          matchId: row.match_id,
          cycle: Number(row.cycle),
          userId: Number(row.user_id),
          innings: Number(row.innings),
          over: Number(row.over_num),
          bucket: row.bucket,
          points: null,
          createdAt: row.created_at,
        },
      });
    } catch (err) {
      if (String(err.message || '').toLowerCase().includes('unique')) {
        return res.status(409).json({ error: 'Duplicate prediction for this over is not allowed.' });
      }
      return res.status(500).json({ error: 'Failed to submit prediction.', detail: err.message });
    }
  });

  // GET /api/matches/:id/predictions/me
  router.get('/:id/predictions/me', requireAuth, async (req, res) => {
    try {
      const matchRow = await db.get('SELECT id, current_cycle FROM matches WHERE id = $1', [req.params.id]);
      if (!matchRow) {
        return res.status(404).json({ error: 'Match not found.' });
      }
      const rows = await db.query(
        `SELECT id, cycle, innings, over_num, bucket, actual_runs, actual_bucket, points, scored_at, created_at
         FROM predictions
         WHERE match_id = $1 AND user_id = $2
         ORDER BY id DESC
         LIMIT 30`,
        [req.params.id, req.user.id]
      );
      return res.status(200).json({
        predictions: rows.map((r) => ({
          id: Number(r.id),
          cycle: Number(r.cycle),
          innings: Number(r.innings),
          over: Number(r.over_num),
          bucket: r.bucket,
          actualRuns: r.actual_runs != null ? Number(r.actual_runs) : null,
          actualBucket: r.actual_bucket || null,
          points: r.points != null ? Number(r.points) : null,
          scoredAt: r.scored_at || null,
          createdAt: r.created_at,
        })),
      });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to fetch your predictions.' });
    }
  });

  // GET /api/matches/:id/leaderboard
  router.get('/:id/leaderboard', async (req, res) => {
    try {
      const matchRow = await db.get('SELECT id, current_cycle, current_innings FROM matches WHERE id = $1', [
        req.params.id,
      ]);
      if (!matchRow) {
        return res.status(404).json({ error: 'Match not found.' });
      }

      const leaderboard = await simulator.getMatchLeaderboard(req.params.id);
      return res.status(200).json({
        matchId: req.params.id,
        cycle: Number(matchRow.current_cycle),
        currentInnings: Number(matchRow.current_innings),
        leaderboard,
      });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to fetch leaderboard.', detail: err.message });
    }
  });

  return router;
}

module.exports = { createPredictionsRouter };
