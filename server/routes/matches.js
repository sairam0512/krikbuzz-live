const express = require('express');
const { normalizeBallRow, computeMatchScorecard } = require('../services/cricketEngine');

function createMatchesRouter({ db, wsHub, simulator, requireAdmin }) {
  const router = express.Router();

  async function buildMatchPayload(matchRow) {
    const cycleRows = await db.query(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
      [matchRow.id, matchRow.current_cycle]
    );
    const cycleBalls = cycleRows.map(normalizeBallRow);
    const scorecard = computeMatchScorecard(matchRow, cycleBalls);

    const summaryRows = await db.query(
      `SELECT innings, batting_team, total_runs, total_wickets, overs_text, summary, highlights_json, source, created_at
       FROM innings_summaries
       WHERE match_id = $1 AND cycle = $2
       ORDER BY innings ASC`,
      [matchRow.id, matchRow.current_cycle]
    );

    const inningsSummaries = summaryRows.map((s) => {
      let highlights = [];
      try {
        highlights = JSON.parse(s.highlights_json || '[]');
      } catch {}
      return {
        innings: Number(s.innings),
        battingTeam: s.batting_team,
        score: `${s.total_runs}/${s.total_wickets}`,
        overs: s.overs_text,
        summary: s.summary,
        highlights,
        source: s.source,
        createdAt: s.created_at,
      };
    });

    return {
      id: matchRow.id,
      title: matchRow.title,
      teamA: matchRow.team_a,
      teamB: matchRow.team_b,
      venue: matchRow.venue,
      format: matchRow.format,
      oversLimit: Number(matchRow.overs_limit),
      status: matchRow.status,
      cycle: Number(matchRow.current_cycle),
      currentInnings: Number(matchRow.current_innings),
      battingTeam: matchRow.batting_team,
      bowlingTeam: matchRow.bowling_team,
      target: matchRow.target != null ? Number(matchRow.target) : null,
      latestSeq: Number(matchRow.latest_seq || 0),
      connectedFans: wsHub.getConnectedCount(matchRow.id),
      scorecard,
      inningsSummaries,
    };
  }

  // GET /api/matches
  router.get('/', async (_req, res) => {
    try {
      const rows = await db.query('SELECT * FROM matches ORDER BY id ASC');
      const matches = [];
      for (const row of rows) {
        matches.push(await buildMatchPayload(row));
      }
      return res.status(200).json({ matches });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to load matches.', detail: err.message });
    }
  });

  // GET /api/matches/:id
  router.get('/:id', async (req, res) => {
    try {
      const row = await db.get('SELECT * FROM matches WHERE id = $1', [req.params.id]);
      if (!row) {
        return res.status(404).json({ error: 'Match not found.' });
      }
      const match = await buildMatchPayload(row);
      return res.status(200).json({ match });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to load match.', detail: err.message });
    }
  });

  // GET /api/matches/:id/balls?since=<seq>
  router.get('/:id/balls', async (req, res) => {
    try {
      const matchRow = await db.get('SELECT id, latest_seq FROM matches WHERE id = $1', [req.params.id]);
      if (!matchRow) {
        return res.status(404).json({ error: 'Match not found.' });
      }

      const rawSince = req.query.since;
      const since =
        rawSince !== undefined && rawSince !== '' && Number.isFinite(Number.parseInt(rawSince, 10))
          ? Number.parseInt(rawSince, 10)
          : 0;

      const rows = await db.query(
        'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
        [req.params.id, since]
      );

      return res.status(200).json({
        matchId: req.params.id,
        since,
        latestSeq: Number(matchRow.latest_seq || 0),
        balls: rows.map(normalizeBallRow),
      });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to fetch balls.', detail: err.message });
    }
  });

  // POST /api/matches/:id/simulate (admin only)
  router.post('/:id/simulate', requireAdmin, async (req, res) => {
    try {
      const matchRow = await db.get('SELECT id FROM matches WHERE id = $1', [req.params.id]);
      if (!matchRow) {
        return res.status(404).json({ error: 'Match not found.' });
      }

      const body = req.body && Object.keys(req.body).length > 0 ? req.body : null;
      const ball = await simulator.deliverBall(req.params.id, body);
      return res.status(201).json({ ball });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to simulate delivery.', detail: err.message });
    }
  });

  return router;
}

module.exports = { createMatchesRouter };
