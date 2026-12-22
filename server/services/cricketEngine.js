const VALID_BUCKETS = ['0-5', '6-10', '11+'];

/**
 * Formats legal ball count into standard cricket overs notation (e.g., 7 -> "1.1", 12 -> "2.0").
 */
function formatOvers(legalBalls) {
  const n = Math.max(0, Number(legalBalls) || 0);
  const completedOvers = Math.floor(n / 6);
  const ballsInCurrentOver = n % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Computes current run rate from total runs and legal balls bowled.
 */
function computeRunRate(totalRuns, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((totalRuns / legalBalls) * 6).toFixed(2));
}

/**
 * Maps runs scored in an over to its prediction bucket.
 */
function getBucketForRuns(runs) {
  const r = Number(runs) || 0;
  if (r <= 5) return '0-5';
  if (r <= 10) return '6-10';
  return '11+';
}

/**
 * Scores a prediction against actual runs in that over:
 * - Exact bucket match: 10 points
 * - Adjacent bucket: 3 points
 * - Opposite bucket: 0 points
 */
function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  const predIdx = VALID_BUCKETS.indexOf(predictedBucket);
  const actualIdx = VALID_BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actualIdx === -1) {
    return { actualBucket, points: 0 };
  }
  const diff = Math.abs(predIdx - actualIdx);
  const points = diff === 0 ? 10 : diff === 1 ? 3 : 0;
  return { actualBucket, points };
}

/**
 * Normalizes a database ball row into the public API / WebSocket ball shape.
 */
function normalizeBallRow(row) {
  if (!row) return null;
  return {
    seq: Number(row.seq),
    matchId: row.match_id,
    cycle: Number(row.cycle || 1),
    innings: Number(row.innings),
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    overLabel: row.over_label,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runs: Number(row.runs),
    batterRuns: Number(row.batter_runs),
    extraRuns: Number(row.extra_runs),
    extraType: row.extra_type || null,
    isLegal: Boolean(row.is_legal),
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type || null,
    dismissedBatter: row.dismissed_batter || null,
    shot: row.shot || null,
    totalRuns: Number(row.total_runs),
    totalWickets: Number(row.total_wickets),
    overs: row.overs_text,
    runRate: Number(row.run_rate),
    commentary: row.commentary,
    commentarySource: row.commentary_source || 'template',
    timestamp: row.created_at,
  };
}

/**
 * Computes complete cricket scorecard, batting table, bowling table, over breakdown,
 * fall of wickets, extras, and live state from ordered balls of an innings.
 */
function computeInningsStats(balls, { oversLimit = 5, target = null } = {}) {
  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  const extras = { total: 0, wide: 0, noball: 0, bye: 0, legbye: 0 };
  const battingMap = new Map();
  const bowlingMap = new Map();
  const fallOfWickets = [];
  const oversBreakdown = new Map();

  const ensureBatter = (name) => {
    if (!battingMap.has(name)) {
      battingMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: 'not out',
      });
    }
    return battingMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!bowlingMap.has(name)) {
      bowlingMap.set(name, {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noballs: 0,
      });
    }
    return bowlingMap.get(name);
  };

  for (const b of balls) {
    totalRuns += b.runs;
    if (b.isLegal) legalBalls += 1;
    if (b.isWicket) totalWickets += 1;

    // Over breakdown
    if (!oversBreakdown.has(b.over)) {
      oversBreakdown.set(b.over, { over: b.over, runs: 0, wickets: 0, legalBalls: 0, balls: [] });
    }
    const ov = oversBreakdown.get(b.over);
    ov.runs += b.runs;
    if (b.isWicket) ov.wickets += 1;
    if (b.isLegal) ov.legalBalls += 1;
    ov.balls.push(b);

    // Batter stats
    const batter = ensureBatter(b.batter);
    ensureBatter(b.nonStriker);
    // In cricket, batter faces a ball unless it is a wide
    if (b.extraType !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += b.batterRuns;
    if (b.batterRuns === 4) {
      batter.fours += 1;
      fours += 1;
    } else if (b.batterRuns === 6) {
      batter.sixes += 1;
      sixes += 1;
    }
    batter.strikeRate = batter.balls > 0 ? Number(((batter.runs / batter.balls) * 100).toFixed(1)) : 0;

    // Extras
    if (b.extraRuns > 0 && b.extraType) {
      extras.total += b.extraRuns;
      if (extras[b.extraType] !== undefined) {
        extras[b.extraType] += b.extraRuns;
      }
    }

    // Bowler stats
    const bowler = ensureBowler(b.bowler);
    if (b.isLegal) bowler.legalBalls += 1;
    // Byes and leg-byes are not charged to the bowler
    const bowlerRuns =
      b.extraType === 'bye' || b.extraType === 'legbye' ? b.batterRuns : b.runs;
    bowler.runs += bowlerRuns;
    if (b.extraType === 'wide') bowler.wides += 1;
    if (b.extraType === 'noball') bowler.noballs += 1;
    if (b.isWicket && b.wicketType !== 'run out') {
      bowler.wickets += 1;
    }
    bowler.overs = formatOvers(bowler.legalBalls);
    bowler.economy = computeRunRate(bowler.runs, bowler.legalBalls);

    // Wicket details
    if (b.isWicket) {
      const dismissedName = b.dismissedBatter || b.batter;
      const dismissed = ensureBatter(dismissedName);
      dismissed.out = true;
      dismissed.dismissal =
        b.wicketType === 'run out'
          ? 'run out'
          : `${b.wicketType || 'out'} b ${b.bowler}`;
      fallOfWickets.push({
        wicketNumber: totalWickets,
        batter: dismissedName,
        score: `${totalRuns}/${totalWickets}`,
        over: b.overLabel,
        dismissal: dismissed.dismissal,
      });
    }
  }

  const overs = formatOvers(legalBalls);
  const runRate = computeRunRate(totalRuns, legalBalls);
  const maxLegalBalls = oversLimit * 6;
  const remainingBalls = Math.max(0, maxLegalBalls - legalBalls);
  const runsNeeded = target != null ? Math.max(0, target - totalRuns) : null;
  const requiredRunRate =
    target != null && remainingBalls > 0 && runsNeeded > 0
      ? Number(((runsNeeded / remainingBalls) * 6).toFixed(2))
      : null;

  // Current over index (1-based) and whether it has started
  const currentOver = Math.min(oversLimit, Math.floor(legalBalls / 6) + 1);
  const ballsInCurrentOver = legalBalls % 6;
  // Determine which overs have at least 1 ball (including illegal deliveries)
  const startedOvers = Array.from(oversBreakdown.keys());
  const highestStartedOver = startedOvers.length > 0 ? Math.max(...startedOvers) : 0;

  const lastBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const batting = Array.from(battingMap.values());
  const bowling = Array.from(bowlingMap.values());
  const activeBatters = batting.filter((p) => !p.out);

  const sortedBatters = [...batting].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const sortedBowlers = [...bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

  return {
    totalRuns,
    totalWickets,
    legalBalls,
    overs,
    runRate,
    target,
    runsNeeded,
    remainingBalls,
    requiredRunRate,
    fours,
    sixes,
    extras,
    currentOver,
    ballsInCurrentOver,
    highestStartedOver,
    batting,
    bowling,
    activeBatters,
    topScorer: sortedBatters[0] || null,
    topBowler: sortedBowlers[0] || null,
    fallOfWickets,
    oversBreakdown: Array.from(oversBreakdown.values()).map((ov) => ({
      over: ov.over,
      runs: ov.runs,
      wickets: ov.wickets,
      legalBalls: ov.legalBalls,
      bucket: getBucketForRuns(ov.runs),
      complete: ov.legalBalls >= 6,
    })),
    recentBalls: balls.slice(-12),
    currentBowler: lastBall ? lastBall.bowler : null,
    lastBall,
  };
}

/**
 * Computes full match state across innings 1 and 2 for the active cycle.
 */
function computeMatchScorecard(matchRow, cycleBalls) {
  const innings1Balls = cycleBalls.filter((b) => b.innings === 1);
  const innings2Balls = cycleBalls.filter((b) => b.innings === 2);

  const inn1 = computeInningsStats(innings1Balls, {
    oversLimit: matchRow.overs_limit,
    target: null,
  });

  const target = matchRow.target != null ? Number(matchRow.target) : null;
  const inn2 = computeInningsStats(innings2Balls, {
    oversLimit: matchRow.overs_limit,
    target,
  });

  const currentInnings = Number(matchRow.current_innings || 1);
  const active = currentInnings === 1 ? inn1 : inn2;

  return {
    matchId: matchRow.id,
    title: matchRow.title,
    teamA: matchRow.team_a,
    teamB: matchRow.team_b,
    venue: matchRow.venue,
    format: matchRow.format,
    oversLimit: Number(matchRow.overs_limit),
    status: matchRow.status,
    cycle: Number(matchRow.current_cycle || 1),
    currentInnings,
    battingTeam: matchRow.batting_team,
    bowlingTeam: matchRow.bowling_team,
    target,
    latestSeq: Number(matchRow.latest_seq || 0),
    runs: active.totalRuns,
    wickets: active.totalWickets,
    overs: active.overs,
    legalBalls: active.legalBalls,
    runRate: active.runRate,
    requiredRunRate: active.requiredRunRate,
    runsNeeded: active.runsNeeded,
    remainingBalls: active.remainingBalls,
    currentOver: active.currentOver,
    ballsInCurrentOver: active.ballsInCurrentOver,
    highestStartedOver: active.highestStartedOver,
    innings1: {
      team: matchRow.team_a,
      ...inn1,
    },
    innings2: {
      team: matchRow.team_b,
      ...inn2,
    },
  };
}

module.exports = {
  VALID_BUCKETS,
  formatOvers,
  computeRunRate,
  getBucketForRuns,
  scorePrediction,
  normalizeBallRow,
  computeInningsStats,
  computeMatchScorecard,
};
