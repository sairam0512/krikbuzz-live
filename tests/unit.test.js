const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  formatOvers,
  computeRunRate,
  getBucketForRuns,
  scorePrediction,
  computeInningsStats,
} = require('../server/services/cricketEngine');
const { AIService, localModerationCheck } = require('../server/services/aiService');
const { translateToSqlite } = require('../server/db');

describe('Cricket Engine Unit Tests', () => {
  it('formats legal balls into exact cricket overs notation', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(7), '1.1');
    assert.equal(formatOvers(12), '2.0');
  });

  it('computes run rate accurately', () => {
    assert.equal(computeRunRate(0, 0), 0);
    assert.equal(computeRunRate(12, 6), 12);
    assert.equal(computeRunRate(25, 12), 12.5);
    assert.equal(computeRunRate(10, 7), 8.57);
  });

  it('counts only legal balls in overs while adding wide/noball extras to total runs', () => {
    const balls = [
      { seq: 1, over: 1, overLabel: '0.1', batter: 'V. Kohli', nonStriker: 'R. Sharma', bowler: 'M. Starc', runs: 4, batterRuns: 4, extraRuns: 0, extraType: null, isLegal: true, isWicket: false },
      { seq: 2, over: 1, overLabel: '0.1wd', batter: 'V. Kohli', nonStriker: 'R. Sharma', bowler: 'M. Starc', runs: 1, batterRuns: 0, extraRuns: 1, extraType: 'wide', isLegal: false, isWicket: false },
      { seq: 3, over: 1, overLabel: '0.1nb', batter: 'V. Kohli', nonStriker: 'R. Sharma', bowler: 'M. Starc', runs: 5, batterRuns: 4, extraRuns: 1, extraType: 'noball', isLegal: false, isWicket: false },
      { seq: 4, over: 1, overLabel: '0.2', batter: 'V. Kohli', nonStriker: 'R. Sharma', bowler: 'M. Starc', runs: 0, batterRuns: 0, extraRuns: 0, extraType: null, isLegal: true, isWicket: true, wicketType: 'bowled', dismissedBatter: 'V. Kohli' },
    ];
    const stats = computeInningsStats(balls, { oversLimit: 5 });
    assert.equal(stats.totalRuns, 10);
    assert.equal(stats.totalWickets, 1);
    assert.equal(stats.legalBalls, 2);
    assert.equal(stats.overs, '0.2');
    assert.equal(stats.extras.wide, 1);
    assert.equal(stats.extras.noball, 1);
    assert.equal(stats.topScorer.name, 'V. Kohli');
    assert.equal(stats.topScorer.runs, 8);
    assert.equal(stats.topScorer.balls, 3); // 2 legal + 1 noball (wide does not count as ball faced)
    assert.equal(stats.topBowler.wickets, 1);
  });

  it('maps runs to buckets and scores predictions (10 exact, 3 adjacent, 0 far)', () => {
    assert.equal(getBucketForRuns(0), '0-5');
    assert.equal(getBucketForRuns(5), '0-5');
    assert.equal(getBucketForRuns(6), '6-10');
    assert.equal(getBucketForRuns(10), '6-10');
    assert.equal(getBucketForRuns(11), '11+');
    assert.equal(getBucketForRuns(24), '11+');

    assert.deepEqual(scorePrediction('0-5', 4), { actualBucket: '0-5', points: 10 });
    assert.deepEqual(scorePrediction('0-5', 8), { actualBucket: '6-10', points: 3 });
    assert.deepEqual(scorePrediction('0-5', 14), { actualBucket: '11+', points: 0 });
    assert.deepEqual(scorePrediction('6-10', 2), { actualBucket: '0-5', points: 3 });
    assert.deepEqual(scorePrediction('6-10', 12), { actualBucket: '11+', points: 3 });
    assert.deepEqual(scorePrediction('11+', 16), { actualBucket: '11+', points: 10 });
    assert.deepEqual(scorePrediction('11+', 3), { actualBucket: '0-5', points: 0 });
  });
});

describe('Moderation, Grounded AI, and DB Helper Unit Tests', () => {
  it('blocks abusive/profane messages and allows normal cricket cheers', () => {
    assert.equal(localModerationCheck('What a brilliant cover drive by Kohli!').flagged, false);
    assert.equal(localModerationCheck('Go India! 6 runs incoming!').flagged, false);
    assert.equal(localModerationCheck('You are a fucking idiot').flagged, true);
    assert.equal(localModerationCheck('go die loser').flagged, true);
    assert.equal(localModerationCheck('f*ck this bowler').flagged, true);
  });

  it('grounds Ask the Match answers in stored stats and refuses out-of-scope questions', async () => {
    const ai = new AIService({});
    const mockBalls = [
      { seq: 1, over: 1, overLabel: '0.1', batter: 'V. Kohli', nonStriker: 'R. Sharma', bowler: 'M. Starc', runs: 6, batterRuns: 6, extraRuns: 0, extraType: null, isLegal: true, isWicket: false, commentary: 'SIX!' },
    ];
    const inn1 = computeInningsStats(mockBalls, { oversLimit: 5 });
    const scorecard = {
      title: 'India vs Australia',
      teamA: 'India',
      teamB: 'Australia',
      venue: 'Wankhede',
      status: 'live',
      currentInnings: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      runs: 6,
      wickets: 0,
      overs: '0.1',
      oversLimit: 5,
      runRate: 36,
      target: null,
      latestSeq: 1,
      innings1: { team: 'India', ...inn1 },
      innings2: { team: 'Australia', ...computeInningsStats([], { oversLimit: 5 }) },
    };

    const topRes = await ai.askMatch('Who is the top scorer?', scorecard, mockBalls);
    assert.match(topRes.answer, /V\. Kohli/);
    assert.match(topRes.answer, /6 runs/);
    assert.equal(Boolean(topRes.refused), false);

    const refusalRes = await ai.askMatch('What is the weather forecast in Mumbai tomorrow?', scorecard, mockBalls);
    assert.equal(refusalRes.refused, true);
    assert.match(refusalRes.answer, /not in this match|can't answer/i);
  });

  it('translates PostgreSQL $N parameters cleanly to SQLite ?', () => {
    const res = translateToSqlite('SELECT * FROM t WHERE a = $1 AND b = $2 OR c = $1', ['x', true]);
    assert.equal(res.sql, 'SELECT * FROM t WHERE a = ? AND b = ? OR c = ?');
    assert.deepEqual(res.params, ['x', 1, 'x']);
  });
});
