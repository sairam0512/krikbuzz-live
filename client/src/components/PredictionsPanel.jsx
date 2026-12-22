import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Lock, Trophy } from 'lucide-react';
import { apiRequest } from '../api';

const BUCKETS = [
  { id: '0-5', label: '0–5 runs', desc: 'Tight over / wickets' },
  { id: '6-10', label: '6–10 runs', desc: 'Balanced scoring' },
  { id: '11+', label: '11+ runs', desc: 'Big boundary over' },
];

export default function PredictionsPanel({
  matchId,
  scorecard,
  user,
  token,
  leaderboard,
  onOpenAuth,
  onRefreshLeaderboard,
}) {
  const currentInnings = scorecard?.currentInnings || 1;
  const highestStarted = scorecard?.highestStartedOver || 0;
  const oversLimit = scorecard?.oversLimit || 5;

  // Next open predictable over
  const nextOpenOver = Math.min(oversLimit, highestStarted + 1);
  const canPredictCurrentInnings = highestStarted < oversLimit;
  const targetInnings = canPredictCurrentInnings ? currentInnings : currentInnings === 1 ? 2 : currentInnings;
  const targetOver = canPredictCurrentInnings ? nextOpenOver : 1;

  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [myPredictions, setMyPredictions] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const loadMine = async () => {
    if (!token) {
      setMyPredictions([]);
      return;
    }
    try {
      const data = await apiRequest(`/api/matches/${matchId}/predictions/me`, { token });
      setMyPredictions(data.predictions || []);
    } catch {}
  };

  useEffect(() => {
    loadMine();
  }, [token, matchId, leaderboard]);

  const alreadyPredictedTarget = myPredictions.some(
    (p) =>
      p.cycle === scorecard?.cycle &&
      p.innings === targetInnings &&
      p.over === targetOver
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!token) {
      onOpenAuth();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token,
        body: {
          innings: targetInnings,
          over: targetOver,
          bucket: selectedBucket,
        },
      });
      setFeedback({
        type: 'success',
        text: `Locked in "${selectedBucket}" for Innings ${targetInnings}, Over ${targetOver}!`,
      });
      await loadMine();
      onRefreshLeaderboard();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Prediction Card */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">Predict Next Over Runs</h2>
            <p className="text-xs text-slate-400">
              10 pts exact bucket · 3 pts adjacent bucket · locks when over starts
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300">
            Inn {targetInnings} · Over {targetOver}
          </span>
        </div>

        {!canPredictCurrentInnings && currentInnings === 2 ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            Final over in progress! New cycle opens automatically in a few seconds.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3">
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Select runs bucket">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setSelectedBucket(b.id)}
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-emerald-400 bg-emerald-500/20 text-white shadow-sm'
                        : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="text-sm font-extrabold">{b.label}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{b.desc}</div>
                  </button>
                );
              })}
            </div>

            {feedback && (
              <div
                role="alert"
                className={`rounded-xl border px-3 py-2 text-xs font-medium ${
                  feedback.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                    : 'border-red-500/40 bg-red-500/15 text-red-200'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || alreadyPredictedTarget}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {alreadyPredictedTarget ? (
                <>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Prediction Submitted for Over {targetOver}
                </>
              ) : !user ? (
                'Sign in to Place Prediction'
              ) : submitting ? (
                'Submitting…'
              ) : (
                `Submit "${selectedBucket}" for Over ${targetOver}`
              )}
            </button>
          </form>
        )}

        {/* User's recent predictions */}
        <div className="mt-5 border-t border-slate-800 pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Your Predictions
          </h3>
          {!user ? (
            <p className="text-xs text-slate-500">Sign in to track your over predictions and earn leaderboard points.</p>
          ) : myPredictions.length === 0 ? (
            <p className="text-xs text-slate-500">No predictions placed yet. Pick a bucket above!</p>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {myPredictions.slice(0, 10).map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-200">
                      Inn {p.innings} · Over {p.over}
                    </span>
                    <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
                      {p.bucket}
                    </span>
                  </div>
                  <div className="text-right">
                    {p.points != null ? (
                      <span
                        className={`font-bold ${
                          p.points === 10
                            ? 'text-emerald-400'
                            : p.points === 3
                              ? 'text-amber-300'
                              : 'text-slate-400'
                        }`}
                      >
                        +{p.points} pts{' '}
                        <span className="font-normal text-slate-500">({p.actualRuns}r)</span>
                      </span>
                    ) : (
                      <span className="text-[11px] text-sky-400">Pending</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Live Leaderboard */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white">Live Fan Leaderboard</h2>
          </div>
          <span className="text-[11px] text-slate-400">Auto-updates after every over</span>
        </div>

        {!leaderboard || leaderboard.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-800 p-6 text-center">
            <Award className="mx-auto h-7 w-7 text-slate-600" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium text-slate-300">No scored predictions yet.</p>
            <p className="mt-1 text-[11px] text-slate-500">
              Be the first to predict the next over and claim #1!
            </p>
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-2">#</th>
                  <th className="py-2 pr-2">Fan</th>
                  <th className="py-2 pr-2 text-right">Exact</th>
                  <th className="py-2 pr-2 text-right">Picks</th>
                  <th className="py-2 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {leaderboard.map((row) => {
                  const isMe = user && Number(user.id) === Number(row.userId);
                  return (
                    <tr key={row.userId} className={isMe ? 'bg-emerald-500/10' : ''}>
                      <td className="py-2.5 pr-2 font-mono font-bold text-slate-300">
                        {row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : row.rank}
                      </td>
                      <td className="py-2.5 pr-2 font-semibold text-slate-100">
                        {row.name} {isMe && <span className="text-[10px] text-emerald-400">(You)</span>}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono text-slate-300">{row.exactHits}</td>
                      <td className="py-2.5 pr-2 text-right font-mono text-slate-400">{row.predictionsCount}</td>
                      <td className="py-2.5 text-right font-mono text-sm font-extrabold text-emerald-400">
                        {row.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
