import React from 'react';
import { Sparkles } from 'lucide-react';

function outcomePill(ball) {
  if (ball.isWicket) return { label: 'W', cls: 'bg-red-600 text-white' };
  if (ball.batterRuns === 6) return { label: '6', cls: 'bg-purple-600 text-white' };
  if (ball.batterRuns === 4) return { label: '4', cls: 'bg-emerald-600 text-white' };
  if (ball.extraType === 'wide') return { label: `${ball.runs}WD`, cls: 'bg-amber-500/30 text-amber-200 border border-amber-500/40' };
  if (ball.extraType === 'noball') return { label: `${ball.runs}NB`, cls: 'bg-amber-500/30 text-amber-200 border border-amber-500/40' };
  if (ball.runs === 0) return { label: '0', cls: 'bg-slate-800 text-slate-400' };
  return { label: String(ball.runs), cls: 'bg-slate-700 text-white' };
}

export default function BallFeed({ balls, loading }) {
  if (loading && balls.length === 0) {
    return (
      <div className="space-y-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-20 rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
        ))}
      </div>
    );
  }

  if (!balls || balls.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center">
        <p className="text-sm font-medium text-slate-300">No deliveries yet.</p>
        <p className="mt-1 text-xs text-slate-500">Live balls arrive every 2.5 seconds automatically.</p>
      </div>
    );
  }

  const ordered = [...balls].reverse();

  return (
    <div className="space-y-2.5" aria-label="Ball by ball commentary feed" aria-live="polite">
      {ordered.map((ball) => {
        const pill = outcomePill(ball);
        const isLlm = ball.commentarySource && ball.commentarySource.startsWith('llm:');
        return (
          <article
            key={ball.seq}
            className={`rounded-xl border p-3.5 transition ${
              ball.isWicket
                ? 'border-red-500/40 bg-red-950/20'
                : ball.batterRuns >= 4
                  ? 'border-emerald-500/30 bg-emerald-950/15'
                  : 'border-slate-800/90 bg-slate-900/60'
            }`}
          >
            <div className="flex items-start gap-3">
              <div className="flex flex-col items-center gap-1 pt-0.5">
                <span className="font-mono text-xs font-bold text-slate-300">{ball.overLabel}</span>
                <span
                  className={`inline-flex h-8 min-w-[32px] items-center justify-center rounded-lg px-2 text-xs font-extrabold ${pill.cls}`}
                >
                  {pill.label}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                  <span className="font-semibold text-slate-200">
                    {ball.bowler} to {ball.batter}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {ball.totalRuns}/{ball.totalWickets} · #{ball.seq}
                  </span>
                </div>

                <p className="mt-1.5 text-sm leading-relaxed text-slate-100">{ball.commentary}</p>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-800/90 px-2 py-0.5 text-emerald-300">
                    <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                    {isLlm ? 'AI Commentary' : 'Grounded Commentary'}
                  </span>
                  <span>Inn {ball.innings}</span>
                  <span>RR {Number(ball.runRate || 0).toFixed(2)}</span>
                </div>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
