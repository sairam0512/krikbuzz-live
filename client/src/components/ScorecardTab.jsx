import React from 'react';
import { Sparkles } from 'lucide-react';

function InningsBlock({ inningsNum, data }) {
  if (!data || (data.legalBalls === 0 && data.batting.length === 0)) return null;
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h3 className="text-sm font-bold text-white">
            Innings {inningsNum} · {data.team}
          </h3>
          <p className="text-xs text-slate-400">
            Extras: {data.extras.total} (wd {data.extras.wide}, nb {data.extras.noball}, b {data.extras.bye}, lb {data.extras.legbye})
          </p>
        </div>
        <div className="text-right">
          <div className="text-lg font-extrabold text-emerald-400">
            {data.totalRuns}/{data.totalWickets}{' '}
            <span className="text-xs font-semibold text-slate-300">({data.overs} ov)</span>
          </div>
          <div className="text-[11px] text-slate-400">RR {data.runRate.toFixed(2)}</div>
        </div>
      </div>

      {/* Batting table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
              <th className="py-1.5 pr-2">Batter</th>
              <th className="py-1.5 pr-2 text-right">R</th>
              <th className="py-1.5 pr-2 text-right">B</th>
              <th className="py-1.5 pr-2 text-right">4s</th>
              <th className="py-1.5 pr-2 text-right">6s</th>
              <th className="py-1.5 text-right">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {data.batting.map((b) => (
              <tr key={b.name}>
                <td className="py-2 pr-2">
                  <div className="font-semibold text-slate-100">
                    {b.name} {!b.out && <span className="text-emerald-400">*</span>}
                  </div>
                  <div className="text-[10px] text-slate-400">{b.dismissal}</div>
                </td>
                <td className="py-2 pr-2 text-right font-mono font-bold text-white">{b.runs}</td>
                <td className="py-2 pr-2 text-right font-mono text-slate-300">{b.balls}</td>
                <td className="py-2 pr-2 text-right font-mono text-slate-300">{b.fours}</td>
                <td className="py-2 pr-2 text-right font-mono text-slate-300">{b.sixes}</td>
                <td className="py-2 text-right font-mono text-slate-400">{b.strikeRate.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Bowling table */}
      <div className="overflow-x-auto pt-1">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
              <th className="py-1.5 pr-2">Bowler</th>
              <th className="py-1.5 pr-2 text-right">O</th>
              <th className="py-1.5 pr-2 text-right">R</th>
              <th className="py-1.5 pr-2 text-right">W</th>
              <th className="py-1.5 text-right">Econ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {data.bowling.map((bw) => (
              <tr key={bw.name}>
                <td className="py-2 pr-2 font-semibold text-slate-100">{bw.name}</td>
                <td className="py-2 pr-2 text-right font-mono text-slate-300">{bw.overs}</td>
                <td className="py-2 pr-2 text-right font-mono text-slate-300">{bw.runs}</td>
                <td className="py-2 pr-2 text-right font-mono font-bold text-emerald-400">{bw.wickets}</td>
                <td className="py-2 text-right font-mono text-slate-400">{bw.economy.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Fall of wickets */}
      {data.fallOfWickets && data.fallOfWickets.length > 0 && (
        <div className="border-t border-slate-800 pt-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Fall of Wickets
          </div>
          <p className="text-xs text-slate-300">
            {data.fallOfWickets.map((w) => `${w.score} (${w.batter}, ${w.over})`).join(' · ')}
          </p>
        </div>
      )}
    </div>
  );
}

export default function ScorecardTab({ match, isOffline }) {
  if (!match || !match.scorecard) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-xs text-slate-400">
        Loading scorecard…
      </div>
    );
  }

  const summaries = match.inningsSummaries || [];

  return (
    <div className="space-y-4">
      {isOffline && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2.5 text-xs text-amber-200">
          Offline PWA mode active — displaying cached scorecard from your device. Live sync resumes automatically when back online.
        </div>
      )}

      {/* G2: AI Innings Summaries with 3 highlights */}
      {summaries.length > 0 && (
        <div className="space-y-3">
          {summaries.map((s) => (
            <section
              key={`${s.innings}-${s.score}`}
              className="rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-emerald-950/40 to-slate-900 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-emerald-300">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  AI Innings {s.innings} Summary · {s.battingTeam} ({s.score})
                </h3>
                <span className="text-[10px] uppercase tracking-wider text-slate-400">{s.overs} ov</span>
              </div>
              <p className="mt-1.5 text-xs text-slate-200">{s.summary}</p>
              <ul className="mt-2.5 space-y-1.5 text-xs text-slate-300">
                {(s.highlights || []).map((h, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-[10px] font-bold text-emerald-300">
                      {i + 1}
                    </span>
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <InningsBlock inningsNum={1} data={match.scorecard.innings1} />
      <InningsBlock inningsNum={2} data={match.scorecard.innings2} />
    </div>
  );
}
