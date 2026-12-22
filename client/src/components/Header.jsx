import React from 'react';
import { Bell, BellOff, LogIn, LogOut, Radio, Shield, Wifi, WifiOff } from 'lucide-react';

export default function Header({
  wsStatus,
  isOffline,
  user,
  wicketAlertsEnabled,
  onToggleWicketAlerts,
  onOpenAuth,
  onLogout,
  connectedFans,
}) {
  const statusColor =
    isOffline || wsStatus === 'disconnected'
      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
      : wsStatus === 'reconnecting'
        ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
        : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';

  const statusLabel = isOffline
    ? 'Offline (Cached)'
    : wsStatus === 'connected'
      ? 'Live · WS'
      : wsStatus === 'reconnecting'
        ? 'Catching up…'
        : 'Connecting…';

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 shadow-lg shadow-emerald-950/60">
            <Radio className="h-5 w-5 text-white" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-base font-extrabold tracking-tight text-white">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </span>
              <span className="hidden rounded-full bg-red-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-red-400 sm:inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />
                Always Live
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {connectedFans > 0 ? `${connectedFans} fan${connectedFans === 1 ? '' : 's'} watching` : 'Real-Time AI Match Centre'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <span
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-semibold ${statusColor}`}
          >
            {isOffline ? (
              <WifiOff className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Wifi className="h-3 w-3" aria-hidden="true" />
            )}
            <span className="hidden xs:inline sm:inline">{statusLabel}</span>
          </span>

          <button
            type="button"
            onClick={onToggleWicketAlerts}
            aria-pressed={wicketAlertsEnabled}
            aria-label={wicketAlertsEnabled ? 'Disable wicket notifications' : 'Enable wicket notifications'}
            title={wicketAlertsEnabled ? 'Wicket alerts ON' : 'Enable wicket push notifications'}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
              wicketAlertsEnabled
                ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {wicketAlertsEnabled ? (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden md:inline">Wickets</span>
          </button>

          {user ? (
            <div className="flex items-center gap-1.5">
              <span className="hidden items-center gap-1 rounded-lg bg-slate-800/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 sm:inline-flex">
                {user.role === 'admin' && <Shield className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />}
                {user.name}
              </span>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Log out"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              Sign in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
