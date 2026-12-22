import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api';

export default function FanChat({ matchId, messages, user, token, onOpenAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const handleSend = async (e) => {
    e.preventDefault();
    if (!token) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      await apiRequest(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        token,
        body: { text: trimmed },
      });
      setText('');
    } catch (err) {
      if (err.status === 422) {
        setError(`Blocked by AI Moderation (422): ${err.data?.reason || err.message}`);
      } else if (err.status === 429) {
        setError('Slow down! Rate limit is 5 messages per 10 seconds.');
      } else {
        setError(err.message);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Live fan chat"
      className="flex h-[480px] flex-col rounded-2xl border border-slate-800 bg-slate-900/70"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-bold text-white">Live Fan Chat</h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          AI Moderated · 5 msg/10s
        </span>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-4" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <p className="text-sm font-medium text-slate-300">Chat is quiet right now</p>
            <p className="mt-1 text-xs text-slate-500">Cheer for your team — messages fan out in real time!</p>
          </div>
        ) : (
          messages.map((m) => {
            const isMine = user && Number(user.id) === Number(m.userId);
            return (
              <div key={m.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${
                    isMine
                      ? 'rounded-br-sm bg-emerald-600 text-white'
                      : 'rounded-bl-sm border border-slate-800 bg-slate-950/80 text-slate-100'
                  }`}
                >
                  <div className="mb-0.5 flex items-center gap-2 text-[10px] opacity-75">
                    <span className="font-bold">{m.userName}</span>
                    <span>
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="break-words">{m.text}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <div
          role="alert"
          className="mx-3 mb-2 flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-slate-800 p-3">
        <label htmlFor="chat-input" className="sr-only">
          Fan chat message
        </label>
        <input
          id="chat-input"
          type="text"
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Drop a cheer for the match…' : 'Sign in to join fan chat…'}
          className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending}
          aria-label="Send chat message"
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">{user ? 'Send' : 'Sign in'}</span>
        </button>
      </form>
    </section>
  );
}
