const {
  formatOvers,
  computeRunRate,
  scorePrediction,
  normalizeBallRow,
  computeInningsStats,
  computeMatchScorecard,
} = require('./cricketEngine');

const SQUADS = {
  India: {
    batters: [
      'R. Sharma',
      'Y. Jaiswal',
      'V. Kohli',
      'S. Yadav',
      'R. Pant',
      'H. Pandya',
      'R. Jadeja',
      'A. Patel',
      'K. Yadav',
      'J. Bumrah',
      'A. Singh',
    ],
    bowlers: ['J. Bumrah', 'A. Singh', 'H. Pandya', 'K. Yadav', 'A. Patel', 'R. Jadeja'],
  },
  Australia: {
    batters: [
      'T. Head',
      'M. Marsh',
      'G. Maxwell',
      'M. Stoinis',
      'T. David',
      'J. Inglis',
      'P. Cummins',
      'M. Starc',
      'A. Zampa',
      'J. Hazlewood',
      'N. Ellis',
    ],
    bowlers: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'M. Stoinis', 'G. Maxwell'],
  },
};

const SHOTS = {
  0: ['solid forward defense', 'left outside off', 'beaten on the outside edge', 'tapped back to the bowler'],
  1: ['nudged to mid-wicket', 'punched into the off-side gap', 'glanced fine to leg', 'worked to long-on'],
  2: ['driven through extra cover', 'whipped wide of deep square', 'tucked behind square'],
  3: ['timed cleanly into the deep outfield', 'placed wide of third man'],
  4: ['crisp cover drive', 'ferocious pull shot', 'elegant straight drive', 'late cut past point', 'lofted inside-out drive'],
  6: ['towering slog sweep', 'clean lofted straight drive', 'monstrous pull over deep mid-wicket', 'effortless flick over square leg'],
};

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught behind', 'run out'];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Generates a realistic cricket delivery with proper probabilities for dots,
 * singles, boundaries, wides, no-balls, and wickets.
 */
function generateRandomDelivery() {
  const r = Math.random();
  if (r < 0.045) {
    return { batterRuns: 0, extraRuns: 1, extraType: 'wide', isLegal: false, isWicket: false, shot: 'wide down leg' };
  }
  if (r < 0.065) {
    const batRuns = Math.random() < 0.4 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return {
      batterRuns: batRuns,
      extraRuns: 1,
      extraType: 'noball',
      isLegal: false,
      isWicket: false,
      shot: batRuns >= 4 ? pick(SHOTS[4]) : 'overstepped front foot',
    };
  }
  if (r < 0.145) {
    return {
      batterRuns: 0,
      extraRuns: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketType: pick(WICKET_TYPES),
      shot: 'mistimed stroke',
    };
  }
  if (r < 0.42) return { batterRuns: 0, extraRuns: 0, extraType: null, isLegal: true, isWicket: false, shot: pick(SHOTS[0]) };
  if (r < 0.72) return { batterRuns: 1, extraRuns: 0, extraType: null, isLegal: true, isWicket: false, shot: pick(SHOTS[1]) };
  if (r < 0.81) return { batterRuns: 2, extraRuns: 0, extraType: null, isLegal: true, isWicket: false, shot: pick(SHOTS[2]) };
  if (r < 0.93) return { batterRuns: 4, extraRuns: 0, extraType: null, isLegal: true, isWicket: false, shot: pick(SHOTS[4]) };
  return { batterRuns: 6, extraRuns: 0, extraType: null, isLegal: true, isWicket: false, shot: pick(SHOTS[6]) };
}

class MatchSimulator {
  constructor({ db, pubsub, aiService, config }) {
    this.db = db;
    this.pubsub = pubsub;
    this.aiService = aiService;
    this.config = config;
    this.timer = null;
    this.locks = new Map(); // matchId -> Promise chain for atomic seq generation
    this.matchStates = new Map(); // matchId -> in-memory crease state
    this.running = false;
  }

  async withMatchLock(matchId, fn) {
    const prev = this.locks.get(matchId) || Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.locks.set(matchId, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(matchId) === chained) {
        this.locks.delete(matchId);
      }
    }
  }

  async ensureDemoMatch() {
    const existing = await this.db.get('SELECT * FROM matches WHERE id = $1', ['demo']);
    const now = new Date().toISOString();
    if (!existing) {
      await this.db.run(
        `INSERT INTO matches
          (id, title, team_a, team_b, venue, format, overs_limit, status, current_cycle, current_innings, batting_team, bowling_team, target, latest_seq, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          'demo',
          'India vs Australia · Live T20 Centre',
          'India',
          'Australia',
          'Wankhede Stadium, Mumbai',
          'T20',
          this.config.simulatorOversPerInnings || 5,
          'live',
          1,
          1,
          'India',
          'Australia',
          null,
          0,
          now,
          now,
        ]
      );
    }

    await this.hydrateMatchCreaseState('demo');

    // Seed an opening delivery if the demo match has 0 balls so first visitors see live action immediately
    const matchRow = await this.db.get('SELECT latest_seq FROM matches WHERE id = $1', ['demo']);
    if (matchRow && Number(matchRow.latest_seq) === 0) {
      await this.deliverBall('demo');
    }
  }

  async hydrateMatchCreaseState(matchId) {
    const matchRow = await this.db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
    if (!matchRow) return null;

    const cycleBallsRows = await this.db.query(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 ORDER BY seq ASC',
      [matchId, matchRow.current_cycle, matchRow.current_innings]
    );
    const balls = cycleBallsRows.map(normalizeBallRow);
    const battingSquad = SQUADS[matchRow.batting_team] || SQUADS.India;
    const bowlingSquad = SQUADS[matchRow.bowling_team] || SQUADS.Australia;

    let strikerIdx = 0;
    let nonStrikerIdx = 1;
    let nextBatterIdx = 2;
    let legalBalls = 0;
    let totalRuns = 0;
    let totalWickets = 0;

    if (balls.length > 0) {
      const stats = computeInningsStats(balls, { oversLimit: matchRow.overs_limit, target: matchRow.target });
      legalBalls = stats.legalBalls;
      totalRuns = stats.totalRuns;
      totalWickets = stats.totalWickets;
      const outNames = new Set(stats.batting.filter((b) => b.out).map((b) => b.name));
      const availableIndices = battingSquad.batters
        .map((name, idx) => ({ name, idx }))
        .filter((p) => !outNames.has(p.name));
      strikerIdx = availableIndices[0]?.idx ?? 0;
      nonStrikerIdx = availableIndices[1]?.idx ?? 1;
      nextBatterIdx = Math.min(battingSquad.batters.length, outNames.size + 2);
    }

    const state = {
      strikerIdx,
      nonStrikerIdx,
      nextBatterIdx,
      legalBalls,
      totalRuns,
      totalWickets,
      bowlingOrder: bowlingSquad.bowlers,
      battingOrder: battingSquad.batters,
    };
    this.matchStates.set(matchId, state);
    return state;
  }

  async getMatchLeaderboard(matchId) {
    const rows = await this.db.query(
      `SELECT
         u.id AS user_id,
         u.name AS name,
         COALESCE(SUM(p.points), 0) AS points,
         COUNT(p.id) AS predictions_count,
         SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
         SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS close_hits
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
       GROUP BY u.id, u.name
       ORDER BY points DESC, exact_hits DESC, predictions_count ASC, u.name ASC
       LIMIT 50`,
      [matchId]
    );

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: Number(r.user_id),
      name: r.name,
      points: Number(r.points || 0),
      predictionsCount: Number(r.predictions_count || 0),
      exactHits: Number(r.exact_hits || 0),
      closeHits: Number(r.close_hits || 0),
    }));
  }

  async scoreCompletedOver(matchId, cycle, innings, overNum) {
    const overBalls = await this.db.query(
      'SELECT runs FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4',
      [matchId, cycle, innings, overNum]
    );
    if (overBalls.length === 0) return false;

    const runsInOver = overBalls.reduce((sum, r) => sum + Number(r.runs || 0), 0);
    const pending = await this.db.query(
      `SELECT id, bucket FROM predictions
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND scored_at IS NULL`,
      [matchId, cycle, innings, overNum]
    );

    if (pending.length === 0) return false;

    const now = new Date().toISOString();
    for (const pred of pending) {
      const { actualBucket, points } = scorePrediction(pred.bucket, runsInOver);
      await this.db.run(
        `UPDATE predictions
         SET actual_runs = $1, actual_bucket = $2, points = $3, scored_at = $4
         WHERE id = $5`,
        [runsInOver, actualBucket, points, now, pred.id]
      );
    }

    const leaderboard = await this.getMatchLeaderboard(matchId);
    await this.pubsub.publish(`match:${matchId}`, {
      type: 'leaderboard',
      matchId,
      cycle,
      innings,
      scoredOver: overNum,
      actualRuns: runsInOver,
      leaderboard,
    });
    return true;
  }

  async handleInningsTransition(matchRow, inningsBalls) {
    const matchId = matchRow.id;
    const cycle = Number(matchRow.current_cycle);
    const finishedInnings = Number(matchRow.current_innings);
    const stats = computeInningsStats(inningsBalls, {
      oversLimit: matchRow.overs_limit,
      target: matchRow.target,
    });

    // Generate G2 AI innings summary asynchronously (does not block ball fan-out)
    const battingTeam = matchRow.batting_team;
    const bowlingTeam = matchRow.bowling_team;
    setImmediate(async () => {
      try {
        const aiSum = await this.aiService.generateInningsSummary({
          battingTeam,
          bowlingTeam,
          innings: finishedInnings,
          inningsStats: stats,
        });
        const now = new Date().toISOString();
        await this.db.run(
          `INSERT INTO innings_summaries
            (match_id, cycle, innings, batting_team, total_runs, total_wickets, overs_text, summary, highlights_json, source, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (match_id, cycle, innings) DO UPDATE SET
             summary = EXCLUDED.summary,
             highlights_json = EXCLUDED.highlights_json,
             source = EXCLUDED.source`,
          [
            matchId,
            cycle,
            finishedInnings,
            battingTeam,
            stats.totalRuns,
            stats.totalWickets,
            stats.overs,
            aiSum.summary,
            JSON.stringify(aiSum.highlights),
            aiSum.source,
            now,
          ]
        );
        await this.pubsub.publish(`match:${matchId}`, {
          type: 'innings_summary',
          matchId,
          cycle,
          innings: finishedInnings,
          battingTeam,
          score: `${stats.totalRuns}/${stats.totalWickets}`,
          overs: stats.overs,
          summary: aiSum.summary,
          highlights: aiSum.highlights,
          source: aiSum.source,
        });
      } catch (err) {
        console.warn('[Simulator] Innings summary error:', err.message);
      }
    });

    const now = new Date().toISOString();
    if (finishedInnings === 1) {
      const target = stats.totalRuns + 1;
      await this.db.run(
        `UPDATE matches
         SET current_innings = 2,
             batting_team = $1,
             bowling_team = $2,
             target = $3,
             updated_at = $4
         WHERE id = $5`,
        [matchRow.team_b, matchRow.team_a, target, now, matchId]
      );
      await this.hydrateMatchCreaseState(matchId);
    } else {
      // Loop forever for always-live demo match: increment cycle while keeping `seq` strictly monotonic!
      const nextCycle = cycle + 1;
      await this.db.run(
        `UPDATE matches
         SET current_cycle = $1,
             current_innings = 1,
             batting_team = $2,
             bowling_team = $3,
             target = NULL,
             status = 'live',
             updated_at = $4
         WHERE id = $5`,
        [nextCycle, matchRow.team_a, matchRow.team_b, now, matchId]
      );
      await this.hydrateMatchCreaseState(matchId);
    }
  }

  /**
   * Atomically generates, persists, and fans out the next delivery for a match.
   * Accepts an optional override object (used by admin POST /api/matches/:id/simulate).
   */
  async deliverBall(matchId = 'demo', override = null) {
    return this.withMatchLock(matchId, async () => {
      const matchRow = await this.db.get('SELECT * FROM matches WHERE id = $1', [matchId]);
      if (!matchRow) return null;

      let state = this.matchStates.get(matchId);
      if (!state) {
        state = await this.hydrateMatchCreaseState(matchId);
      }

      const maxLegalBalls = Number(matchRow.overs_limit) * 6;
      const cycle = Number(matchRow.current_cycle);
      const innings = Number(matchRow.current_innings);
      const nextSeq = Number(matchRow.latest_seq || 0) + 1;

      const delivery = override
        ? this.normalizeOverride(override)
        : generateRandomDelivery();

      const overNum = Math.floor(state.legalBalls / 6) + 1;
      const bowler =
        (override && override.bowler) ||
        state.bowlingOrder[(overNum - 1) % state.bowlingOrder.length];
      const batter =
        (override && override.batter) ||
        state.battingOrder[state.strikerIdx % state.battingOrder.length];
      const nonStriker =
        state.battingOrder[state.nonStrikerIdx % state.battingOrder.length];

      const runs = delivery.batterRuns + delivery.extraRuns;
      const newLegalBalls = state.legalBalls + (delivery.isLegal ? 1 : 0);
      const newTotalRuns = state.totalRuns + runs;
      const newTotalWickets = state.totalWickets + (delivery.isWicket ? 1 : 0);
      const ballInOver = delivery.isLegal ? ((newLegalBalls - 1) % 6) + 1 : (state.legalBalls % 6);
      const oversText = formatOvers(newLegalBalls);
      const overLabel = delivery.isLegal
        ? `${Math.floor((newLegalBalls - 1) / 6)}.${ballInOver}`
        : `${Math.floor(state.legalBalls / 6)}.${state.legalBalls % 6}${delivery.extraType === 'wide' ? 'wd' : 'nb'}`;
      const runRate = computeRunRate(newTotalRuns, newLegalBalls);
      const now = new Date().toISOString();

      const ballObj = {
        seq: nextSeq,
        matchId,
        cycle,
        innings,
        over: overNum,
        ballInOver,
        overLabel,
        batter,
        nonStriker,
        bowler,
        runs,
        batterRuns: delivery.batterRuns,
        extraRuns: delivery.extraRuns,
        extraType: delivery.extraType,
        isLegal: delivery.isLegal,
        isWicket: delivery.isWicket,
        wicketType: delivery.isWicket ? delivery.wicketType || 'caught' : null,
        dismissedBatter: delivery.isWicket ? batter : null,
        shot: delivery.shot || null,
        totalRuns: newTotalRuns,
        totalWickets: newTotalWickets,
        overs: oversText,
        runRate,
        commentary: '',
        commentarySource: 'template',
        timestamp: now,
      };
      ballObj.commentary = this.aiService.generateTemplateCommentary(ballObj);

      // Persist ball & increment match latest_seq
      await this.db.run(
        `INSERT INTO balls (
          match_id, seq, cycle, innings, over_num, ball_in_over, over_label,
          batter, non_striker, bowler, runs, batter_runs, extra_runs, extra_type,
          is_legal, is_wicket, wicket_type, dismissed_batter, shot,
          total_runs, total_wickets, overs_text, run_rate, commentary, commentary_source, created_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12, $13, $14,
          $15, $16, $17, $18, $19,
          $20, $21, $22, $23, $24, $25, $26
        )`,
        [
          ballObj.matchId,
          ballObj.seq,
          ballObj.cycle,
          ballObj.innings,
          ballObj.over,
          ballObj.ballInOver,
          ballObj.overLabel,
          ballObj.batter,
          ballObj.nonStriker,
          ballObj.bowler,
          ballObj.runs,
          ballObj.batterRuns,
          ballObj.extraRuns,
          ballObj.extraType,
          ballObj.isLegal,
          ballObj.isWicket,
          ballObj.wicketType,
          ballObj.dismissedBatter,
          ballObj.shot,
          ballObj.totalRuns,
          ballObj.totalWickets,
          ballObj.overs,
          ballObj.runRate,
          ballObj.commentary,
          ballObj.commentarySource,
          ballObj.timestamp,
        ]
      );

      await this.db.run('UPDATE matches SET latest_seq = $1, updated_at = $2 WHERE id = $3', [
        nextSeq,
        now,
        matchId,
      ]);

      // Update crease state
      state.legalBalls = newLegalBalls;
      state.totalRuns = newTotalRuns;
      state.totalWickets = newTotalWickets;

      if (delivery.isWicket) {
        if (state.nextBatterIdx < state.battingOrder.length) {
          state.strikerIdx = state.nextBatterIdx;
          state.nextBatterIdx += 1;
        }
      } else if (delivery.batterRuns % 2 === 1) {
        const tmp = state.strikerIdx;
        state.strikerIdx = state.nonStrikerIdx;
        state.nonStrikerIdx = tmp;
      }

      const overCompleted = delivery.isLegal && newLegalBalls % 6 === 0;
      if (overCompleted) {
        // Rotate strike at end of over
        const tmp = state.strikerIdx;
        state.strikerIdx = state.nonStrikerIdx;
        state.nonStrikerIdx = tmp;
      }

      const targetChased = innings === 2 && matchRow.target != null && newTotalRuns >= Number(matchRow.target);
      const allOut = newTotalWickets >= 10;
      const oversDone = newLegalBalls >= maxLegalBalls;
      const inningsFinished = targetChased || allOut || oversDone;

      // Immediately publish ball to WebSocket hub via PubSub (M3: <1s, NEVER blocked by LLM!)
      await this.pubsub.publish(`match:${matchId}`, {
        type: 'ball',
        ...ballObj,
        battingTeam: matchRow.batting_team,
        bowlingTeam: matchRow.bowling_team,
        target: matchRow.target != null ? Number(matchRow.target) : null,
      });

      // M6(a): Fire asynchronous LLM commentary upgrade without blocking the live feed
      if (this.aiService.getActiveProvider() !== 'grounded-fallback') {
        setImmediate(async () => {
          try {
            const { commentary, source } = await this.aiService.generateAICommentary(ballObj);
            if (commentary && source.startsWith('llm:')) {
              await this.db.run(
                'UPDATE balls SET commentary = $1, commentary_source = $2 WHERE match_id = $3 AND seq = $4',
                [commentary, source, matchId, nextSeq]
              );
              await this.pubsub.publish(`match:${matchId}`, {
                type: 'commentary',
                matchId,
                seq: nextSeq,
                commentary,
                commentarySource: source,
              });
            }
          } catch {
            // Never disrupt live feed on LLM error
          }
        });
      }

      // M4: Score predictions when an over finishes (or innings ends mid-over)
      if (overCompleted || inningsFinished) {
        await this.scoreCompletedOver(matchId, cycle, innings, overNum);
      }

      // G2 & Infinite Loop: transition innings or cycle when innings completes
      if (inningsFinished) {
        const innRows = await this.db.query(
          'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 ORDER BY seq ASC',
          [matchId, cycle, innings]
        );
        await this.handleInningsTransition(matchRow, innRows.map(normalizeBallRow));
      }

      return ballObj;
    });
  }

  normalizeOverride(ov) {
    const extraType = ['wide', 'noball', 'bye', 'legbye'].includes(ov.extraType) ? ov.extraType : null;
    const isLegal = extraType !== 'wide' && extraType !== 'noball';
    const isWicket = Boolean(ov.isWicket);
    const defaultExtraRuns = extraType === 'wide' || extraType === 'noball' ? 1 : 0;
    const extraRuns = ov.extraRuns != null ? Math.max(0, Number(ov.extraRuns)) : defaultExtraRuns;
    const batterRuns =
      ov.batterRuns != null
        ? Math.max(0, Number(ov.batterRuns))
        : ov.runs != null && !extraType
          ? Math.max(0, Number(ov.runs))
          : 0;
    return {
      batterRuns: isWicket ? 0 : batterRuns,
      extraRuns,
      extraType,
      isLegal,
      isWicket,
      wicketType: isWicket ? ov.wicketType || 'caught' : null,
      shot: ov.shot || (isWicket ? 'mistimed shot' : pick(SHOTS[Math.min(6, batterRuns)] || SHOTS[1])),
    };
  }

  start() {
    if (this.running || !this.config.enableSimulator) return;
    this.running = true;
    const interval = Math.min(2900, Math.max(500, this.config.simulatorIntervalMs || 2500));
    this.timer = setInterval(() => {
      this.deliverBall('demo').catch((err) => {
        console.warn('[Simulator] Tick error:', err.message);
      });
    }, interval);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = { MatchSimulator };
