const express = require('express');
const { normalizeBallRow, computeMatchScorecard } = require('../services/cricketEngine');

function createAskRouter({ db, aiService }) {
  const router = express.Router();

  // POST /api/matches/:id/ask { question } -> { answer }
  router.post('/:id/ask', async (req, res) => {
    try {
      const matchId = req.params.id;
      const question = String(req.body?.question || '').trim();
      if (!question) {
        return res.status(400).json({ error: 'A question string is required.' });
      }
      if (question.length > 500) {
        return res.status(400).json({ error: 'Question must be 500 characters or fewer.' });
      }

      const matchRow = await db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
      if (!matchRow) {
        return res.status(404).json({ error: 'Match not found.' });
      }

      const rows = await db.query(
        'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
        [matchId, matchRow.current_cycle]
      );
      const cycleBalls = rows.map(normalizeBallRow);
      const scorecard = computeMatchScorecard(matchRow, cycleBalls);

      const result = await aiService.askMatch(question, scorecard, cycleBalls);
      return res.status(200).json({
        answer: result.answer,
        grounded: Boolean(result.grounded),
        refused: Boolean(result.refused),
        source: result.source,
        asOfSeq: result.asOfSeq ?? scorecard.latestSeq,
      });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to answer question.', detail: err.message });
    }
  });

  return router;
}

module.exports = { createAskRouter };
