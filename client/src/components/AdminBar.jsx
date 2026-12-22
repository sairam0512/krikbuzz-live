import React, { useState } from 'react';
import { Shield, Zap } from 'lucide-react';
import { apiRequest } from '../api';

const PRESETS = [
  { label: 'Dot', payload: { runs: 0 } },
  { label: '1 Run', payload: { runs: 1 } },
  { label: 'FOUR!', payload: { runs: 4, shot: 'crisp cover drive' } },
  { label: 'SIX!', payload: { runs: 6, shot: 'towering lofted drive' } },
  { label: 'WICKET!', payload: { isWicket: true, wicketType: 'bowled' }, danger: true },
  { label: 'Wide', payload: { extraType: 'wide', extraRuns: 1 } },
  { label: 'No-Ball', payload: { extraType: 'noball', extraRuns: 1, batterRuns: 4 } },
];

export default function AdminBar({ matchId, token }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);

  const trigger = async (preset) => {
    setBusy(true);
    setStatus(null);
    try {
      const data = await apiRequest(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        token,
        body: preset.payload,
      });
      setStatus(`Simulated ball #${data.ball.seq} (${preset.label})`);
    } catch (err) {
      setStatus(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Admin ball simulator controls"
      className="rounded-2xl border border-amber-500/35 bg-amber-950/20 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
          <Shield className="h-4 w-4" aria-hidden="true" />
          Admin Match Control (POST /api/matches/{matchId}/simulate)
        </div>
        {status && <span className="text-[11px] text-amber-200">{status}</span>}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            disabled={busy}
            onClick={() => trigger(p)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition disabled:opacity-50 ${
              p.danger
                ? 'border-red-500/50 bg-red-600/20 text-red-200 hover:bg-red-600/35'
                : 'border-amber-500/40 bg-slate-900 text-amber-100 hover:bg-amber-500/20'
            }`}
          >
            <Zap className="h-3 w-3" aria-hidden="true" />
            {p.label}
          </button>
        ))}
      </div>
    </section>
  );
}
