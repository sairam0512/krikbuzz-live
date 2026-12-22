import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, MessageSquare, Radio, Sparkles, Trophy } from 'lucide-react';
import {
  apiRequest,
  buildWsUrl,
  getStoredAuth,
  loadOfflineSnapshot,
  saveAuth,
  saveOfflineSnapshot,
} from './api';
import Header from './components/Header';
import Scoreboard from './components/Scoreboard';
import BallFeed from './components/BallFeed';
import PredictionsPanel from './components/PredictionsPanel';
import FanChat from './components/FanChat';
import AskMatch from './components/AskMatch';
import ScorecardTab from './components/ScorecardTab';
import AuthModal from './components/AuthModal';
import AdminBar from './components/AdminBar';

const MATCH_ID = 'demo';

const TABS = [
  { id: 'feed', label: 'Live Feed', icon: Radio },
  { id: 'scorecard', label: 'Scorecard', icon: BarChart3 },
  { id: 'predictions', label: 'Predict', icon: Trophy },
  { id: 'chat', label: 'Fan Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask AI', icon: Sparkles },
];

export default function App() {
  const initialAuth = getStoredAuth();
  const [token, setToken] = useState(initialAuth.token);
  const [user, setUser] = useState(initialAuth.user);
  const [authOpen, setAuthOpen] = useState(false);

  const [activeTab, setActiveTab] = useState('feed');
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [wsStatus, setWsStatus] = useState('connecting');
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(false);
  const [wicketBanner, setWicketBanner] = useState(null);
  const [lastReplayCount, setLastReplayCount] = useState(0);

  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const wicketAlertsRef = useRef(false);
  const hasConnectedOnceRef = useRef(false);
  const replayBatchCountRef = useRef(0);

  useEffect(() => {
    wicketAlertsRef.current = wicketAlertsEnabled;
  }, [wicketAlertsEnabled]);

  const fireWicketNotification = useCallback((ball) => {
    const headline = `${ball.dismissedBatter || ball.batter} out (${ball.wicketType || 'out'})! ${ball.totalRuns}/${ball.totalWickets} (${ball.overs})`;
    setWicketBanner(headline);
    setTimeout(() => setWicketBanner(null), 5500);

    if (!wicketAlertsRef.current || typeof Notification === 'undefined') return;
    if (Notification.permission !== 'granted') return;

    const title = `WICKET! ${ball.totalRuns}/${ball.totalWickets}`;
    const opts = {
      body: headline,
      icon: '/icon.svg',
      tag: `wicket-${ball.seq}`,
    };

    if ('serviceWorker' in navigator && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, opts))
        .catch(() => {
          try {
            new Notification(title, opts);
          } catch {}
        });
    } else {
      try {
        new Notification(title, opts);
      } catch {}
    }
  }, []);

  const refreshMatch = useCallback(async () => {
    try {
      const data = await apiRequest(`/api/matches/${MATCH_ID}`);
      if (data.match) {
        setMatch(data.match);
        if (data.match.latestSeq > lastSeqRef.current) {
          lastSeqRef.current = data.match.latestSeq;
        }
        saveOfflineSnapshot({ match: data.match });
      }
    } catch {}
  }, []);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const data = await apiRequest(`/api/matches/${MATCH_ID}/leaderboard`);
      setLeaderboard(data.leaderboard || []);
    } catch {}
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [matchRes, ballsRes, lbRes, chatRes] = await Promise.all([
        apiRequest(`/api/matches/${MATCH_ID}`),
        apiRequest(`/api/matches/${MATCH_ID}/balls?since=0`),
        apiRequest(`/api/matches/${MATCH_ID}/leaderboard`),
        apiRequest(`/api/matches/${MATCH_ID}/chat`),
      ]);

      const loadedMatch = matchRes.match;
      const loadedBalls = (ballsRes.balls || []).slice(-80);
      setMatch(loadedMatch);
      setBalls(loadedBalls);
      setLeaderboard(lbRes.leaderboard || []);
      setChatMessages(chatRes.messages || []);

      const maxSeq = Math.max(
        Number(loadedMatch?.latestSeq || 0),
        loadedBalls.length > 0 ? loadedBalls[loadedBalls.length - 1].seq : 0
      );
      lastSeqRef.current = maxSeq;
      saveOfflineSnapshot({ match: loadedMatch, balls: loadedBalls });
      setIsOffline(false);
    } catch (err) {
      // Offline PWA fallback
      const cached = loadOfflineSnapshot();
      if (cached && cached.match) {
        setMatch(cached.match);
        if (cached.balls) setBalls(cached.balls);
        setIsOffline(true);
      } else {
        setError(err.message || 'Unable to connect to Krikbuzz Live server.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // Verify stored token on startup
  useEffect(() => {
    if (!token) return;
    apiRequest('/api/auth/me', { token })
      .then((res) => {
        if (res.user) {
          setUser(res.user);
          saveAuth(token, res.user);
        }
      })
      .catch(() => {
        setToken(null);
        setUser(null);
        saveAuth(null, null);
      });
  }, []);

  // Online/offline listeners
  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      refreshMatch();
    };
    const onOffline = () => {
      setIsOffline(true);
      setWsStatus('disconnected');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshMatch]);

  // Initial load + resilient WebSocket with ?since=<lastSeq> replay
  useEffect(() => {
    let disposed = false;

    const connectWs = () => {
      if (disposed) return;
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {}
      }

      const isReconnect = hasConnectedOnceRef.current;
      setWsStatus(isReconnect ? 'reconnecting' : 'connecting');
      replayBatchCountRef.current = 0;

      const wsUrl = buildWsUrl(MATCH_ID, lastSeqRef.current);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        hasConnectedOnceRef.current = true;
        setWsStatus('connected');
        setIsOffline(false);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ball') {
            if (msg.replayed) {
              replayBatchCountRef.current += 1;
              setLastReplayCount(replayBatchCountRef.current);
              setTimeout(() => setLastReplayCount(0), 5000);
            }

            if (msg.seq > lastSeqRef.current) {
              lastSeqRef.current = msg.seq;
            }

            setBalls((prev) => {
              if (prev.some((b) => b.seq === msg.seq)) return prev;
              const next = [...prev, msg].slice(-80);
              return next;
            });

            if (msg.isWicket && !msg.replayed) {
              fireWicketNotification(msg);
            }

            // Refresh full match scorecard to keep batting/bowling tables exact to the ball
            refreshMatch();
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.seq
                  ? { ...b, commentary: msg.commentary, commentarySource: msg.commentarySource }
                  : b
              )
            );
          } else if (msg.type === 'chat') {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              return [...prev, msg].slice(-80);
            });
          } else if (msg.type === 'leaderboard') {
            if (Array.isArray(msg.leaderboard)) {
              setLeaderboard(msg.leaderboard);
            }
          } else if (msg.type === 'innings_summary') {
            refreshMatch();
          }
        } catch {}
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsStatus('reconnecting');
        reconnectTimerRef.current = setTimeout(connectWs, 1800);
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {}
      };
    };

    loadInitialData().then(() => {
      if (!disposed) connectWs();
    });

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {}
      }
    };
  }, [loadInitialData, refreshMatch, fireWicketNotification]);

  const handleToggleWicketAlerts = async () => {
    if (wicketAlertsEnabled) {
      setWicketAlertsEnabled(false);
      return;
    }
    if (typeof Notification === 'undefined') {
      setWicketAlertsEnabled(true);
      return;
    }
    if (Notification.permission === 'granted') {
      setWicketAlertsEnabled(true);
    } else if (Notification.permission !== 'denied') {
      const perm = await Notification.requestPermission();
      setWicketAlertsEnabled(perm === 'granted');
    } else {
      setWicketAlertsEnabled(true); // Visual banners still work even if browser blocks OS popups
    }
  };

  const handleAuthSuccess = (newToken, newUser) => {
    setToken(newToken);
    setUser(newUser);
    saveAuth(newToken, newUser);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    saveAuth(null, null);
  };

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-20 sm:pb-8">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-emerald-600 focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-white"
      >
        Skip to match content
      </a>

      <Header
        wsStatus={wsStatus}
        isOffline={isOffline}
        user={user}
        wicketAlertsEnabled={wicketAlertsEnabled}
        onToggleWicketAlerts={handleToggleWicketAlerts}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        connectedFans={match?.connectedFans || 0}
      />

      <main id="main-content" className="mx-auto max-w-5xl space-y-4 px-3 pt-4 sm:px-4">
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-3 text-xs text-red-200"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={loadInitialData}
              className="rounded-lg bg-red-600 px-3 py-1 font-semibold text-white hover:bg-red-500"
            >
              Retry
            </button>
          </div>
        )}

        <Scoreboard
          match={match}
          latestBall={latestBall}
          wicketBanner={wicketBanner}
          lastReplayCount={lastReplayCount}
        />

        {user && user.role === 'admin' && <AdminBar matchId={MATCH_ID} token={token} />}

        {/* Desktop / Tablet horizontal tabs */}
        <nav
          role="tablist"
          aria-label="Match centre sections"
          className="flex gap-1.5 overflow-x-auto no-scrollbar rounded-2xl border border-slate-800 bg-slate-900/70 p-1.5"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                aria-controls={`panel-${tab.id}`}
                id={`tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Active tab panel */}
        <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`}>
          {activeTab === 'feed' && <BallFeed balls={balls} loading={loading} />}
          {activeTab === 'scorecard' && <ScorecardTab match={match} isOffline={isOffline} />}
          {activeTab === 'predictions' && (
            <PredictionsPanel
              matchId={MATCH_ID}
              scorecard={match?.scorecard}
              user={user}
              token={token}
              leaderboard={leaderboard}
              onOpenAuth={() => setAuthOpen(true)}
              onRefreshLeaderboard={refreshLeaderboard}
            />
          )}
          {activeTab === 'chat' && (
            <FanChat
              matchId={MATCH_ID}
              messages={chatMessages}
              user={user}
              token={token}
              onOpenAuth={() => setAuthOpen(true)}
            />
          )}
          {activeTab === 'ask' && <AskMatch matchId={MATCH_ID} token={token} />}
        </div>
      </main>

      {/* Mobile bottom tab bar for thumb-friendly stadium usage */}
      <nav
        aria-label="Mobile quick navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-800 bg-slate-950/95 px-2 py-1.5 backdrop-blur-md sm:hidden"
      >
        <div className="grid grid-cols-5 gap-1">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex flex-col items-center justify-center rounded-xl py-1.5 text-[10px] font-semibold transition ${
                  active ? 'bg-emerald-600/20 text-emerald-400' : 'text-slate-400'
                }`}
              >
                <Icon className="h-4 w-4 mb-0.5" aria-hidden="true" />
                <span>{tab.label.split(' ')[0]}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}
