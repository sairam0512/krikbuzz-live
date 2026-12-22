import React from 'react';
import { Flame, Sparkles, Target, TrendingUp } from 'lucide-react';

function ballBadgeStyle(ball) {
  if (ball.isWicket) return 'bg-red-600 text-white border-red-400 font-bold';
  if (ball.batterRuns === 6) return 'bg-purple-600 text-white border-purple-400 font-bold';
  if (ball.batterRuns === 4) return 'bg-emerald-600 text-white border-emerald-400 font-bold';
  if (ball.extraType === 'wide' || ball.extraType === 'noball') {
    return 'bg-amber-500/25 text-amber-300 border-amber-500/50 font-semibold';
  }
  if (ball.runs === 0) return 'bg-slate-800 text-slate-400 border-slate-700';
  return 'bg-slate-800 text-slate-100 border-slate-600 font-semibold';
}

function ballShortLabel(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.runs}wd`;
  if (ball.extraType === 'noball') return `${ball.runs}nb`;
  return String(ball.runs);
}

export default function Scoreboard({ match, latestBall, wicketBanner, lastReplayCount }) {
  if (!match || !match.scorecard) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 animate-pulse">
        <div className="h-4 w-48 rounded bg-slate-800 mb-3" />
        <div className="h-10 w-36 rounded bg-slate-800 mb-4" />
        <div className="h-4 w-full rounded bg-slate-800" />
      </section>
    );
  }

  const sc = match.scorecard;
  const activeInn = sc.currentInnings === 1 ? sc.innings1 : sc.innings2;
  const recent = activeInn?.recentBalls || [];
  const activeBatters = activeInn?.activeBatters?.slice(0, 2) || [];
  const currentBowlerName = activeInn?.currentBowler;
  const currentBowler = activeInn?.bowling?.find((b) => b.name === currentBowlerName) || null;

  return (
    <section
      aria-label="Live cricket scoreboard"
      className="relative overflow-hidden rounded-2xl border border-emerald-800/40 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/60 p-4 shadow-xl sm:p-5"
    >
      {/* Top match strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 px-2 py-0.5 text-[11px] font-bold text-red-400">
            <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-ping" />
            LIVE
          </span>
          <span className="font-semibold text-slate-200">{match.title}</span>
        </div>
        <span className="text-[11px] text-slate-400">
          {match.venue} · Cycle #{sc.cycle} · Seq #{sc.latestSeq}
        </span>
      </div>

      {/* Wicket flash banner */}
      {wicketBanner && (
        <div
          role="alert"
          className="mt-3 flex items-center justify-between rounded-xl border border-red-500/50 bg-red-600/20 px-3 py-2 text-xs font-bold text-red-200"
        >
          <span className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-red-400" aria-hidden="true" />
            WICKET! {wicketBanner}
          </span>
        </div>
      )}

      {/* Reconnect catchup notice */}
      {lastReplayCount > 0 && (
        <div
          role="status"
          className="mt-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs text-sky-200"
        >
          Reconnected seamlessly — replayed {lastReplayCount} missed ball{lastReplayCount === 1 ? '' : 's'} in order.
        </div>
      )}

      {/* Primary score display */}
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
            <span>{sc.battingTeam}</span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-400">Innings {sc.currentInnings} of 2</span>
          </div>
          <div className="mt-1 flex items-baseline gap-2.5" aria-live="polite">
            <span className="text-4xl font-black tracking-tight text-white sm:text-5xl">
              {sc.runs}/{sc.wickets}
            </span>
            <span className="text-lg font-semibold text-slate-300">
              ({sc.overs} / {sc.oversLimit} ov)
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
            <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-400">
              <TrendingUp className="h-3 w-3 text-emerald-400" aria-hidden="true" />
              CRR
            </div>
            <div className="mt-0.5 text-base font-bold text-white">{sc.runRate.toFixed(2)}</div>
          </div>

          {sc.target != null && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-3 py-2">
              <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-amber-300">
                <Target className="h-3 w-3" aria-hidden="true" />
                Target {sc.target}
              </div>
              <div className="mt-0.5 text-xs font-bold text-amber-100">
                Need {sc.runsNeeded} off {sc.remainingBalls}b
                {sc.requiredRunRate != null ? ` · RRR ${sc.requiredRunRate.toFixed(2)}` : ''}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Crease batters & current bowler */}
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 px-3 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
            At the crease
          </div>
          {activeBatters.length === 0 ? (
            <p className="text-xs text-slate-500">Waiting for batters…</p>
          ) : (
            <div className="space-y-1">
              {activeBatters.map((b, idx) => (
                <div key={b.name} className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-100">
                    {b.name} {idx === 0 ? <span className="text-emerald-400">*</span> : ''}
                  </span>
                  <span className="font-mono text-slate-300">
                    <strong className="text-white">{b.runs}</strong> ({b.balls}) · 4s:{b.fours} 6s:{b.sixes}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 px-3 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
            Current bowler
          </div>
          {currentBowler ? (
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-100">{currentBowler.name}</span>
              <span className="font-mono text-slate-300">
                {currentBowler.overs} ov · <strong className="text-white">{currentBowler.wickets}/{currentBowler.runs}</strong> · Econ {currentBowler.economy.toFixed(2)}
              </span>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Waiting for first ball…</p>
          )}
          {latestBall && (
            <p className="mt-2 line-clamp-2 flex items-start gap-1.5 text-[11px] text-emerald-200/90">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>{latestBall.commentary}</span>
            </p>
          )}
        </div>
      </div>

      {/* Recent balls ticker */}
      <div className="mt-3 flex items-center gap-2 overflow-x-auto no-scrollbar pt-1">
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Recent:
        </span>
        {recent.length === 0 ? (
          <span className="text-xs text-slate-500">Waiting for deliveries…</span>
        ) : (
          recent.map((b) => (
            <span
              key={b.seq}
              title={`Over ${b.overLabel}: ${b.commentary}`}
              className={`inline-flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-full border px-2 text-xs ${ballBadgeStyle(b)}`}
            >
              {ballShortLabel(b)}
            </span>
          ))
        )}
      </div>
    </section>
  );
}
