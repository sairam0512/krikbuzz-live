import React, { useRef, useState } from 'react';
import { Mic, MicOff, Send, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { apiRequest } from '../api';

const QUICK_PROMPTS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'How many fours and sixes so far?',
  'What is the highest scoring over?',
  'Who got out so far?',
  'What is the weather in Mumbai?', // demonstrates strict refusal guardrail!
];

export default function AskMatch({ matchId, token }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakEnabled, setSpeakEnabled] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const recognitionRef = useRef(null);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  const speakText = (text) => {
    if (!speakEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {}
  };

  const askQuestion = async (qText) => {
    const trimmed = String(qText || '').trim();
    if (!trimmed) return;
    setLoading(true);
    setVoiceError(null);
    setQuestion('');

    const entryId = Date.now();
    setHistory((prev) => [...prev, { id: entryId, question: trimmed, answer: null, pending: true }]);

    try {
      const data = await apiRequest(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        token,
        body: { question: trimmed },
      });
      setHistory((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                pending: false,
                answer: data.answer,
                source: data.source,
                refused: data.refused,
                asOfSeq: data.asOfSeq,
              }
            : item
        )
      );
      speakText(data.answer);
    } catch (err) {
      setHistory((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? { ...item, pending: false, answer: err.message, error: true }
            : item
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const toggleVoiceInput = () => {
    if (!speechSupported) {
      setVoiceError('Voice recognition is not supported in this browser (try Chrome or Edge).');
      return;
    }

    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRecognition();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setListening(true);
      setVoiceError(null);
    };
    rec.onerror = (ev) => {
      setListening(false);
      setVoiceError(`Voice input error: ${ev.error}`);
    };
    rec.onend = () => {
      setListening(false);
    };
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        askQuestion(transcript);
      }
    };

    recognitionRef.current = rec;
    rec.start();
  };

  return (
    <section
      aria-label="Ask the match AI assistant"
      className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-white">
            <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            Ask the Match (Grounded AI + Voice)
          </h2>
          <p className="text-xs text-slate-400">
            Answers strictly from stored ball-by-ball data — never invents stats, refuses unanswerable queries.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSpeakEnabled((v) => !v)}
          aria-pressed={speakEnabled}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
            speakEnabled
              ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
              : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
          }`}
        >
          {speakEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          {speakEnabled ? 'Voice Reply ON' : 'Voice Reply'}
        </button>
      </div>

      {/* Quick prompt chips */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading}
            onClick={() => askQuestion(prompt)}
            className="rounded-full border border-slate-700/80 bg-slate-950/70 px-3 py-1 text-xs text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Conversation feed */}
      <div className="mt-4 space-y-3 max-h-80 overflow-y-auto pr-1" aria-live="polite">
        {history.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center">
            <p className="text-xs text-slate-400">
              Ask anything about the live match — or tap the mic button to ask by voice!
            </p>
          </div>
        ) : (
          history.map((item) => (
            <div key={item.id} className="space-y-1.5">
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-emerald-600/90 px-3.5 py-2 text-xs font-medium text-white">
                  {item.question}
                </div>
              </div>
              <div className="flex justify-start">
                <div
                  className={`max-w-[90%] rounded-2xl rounded-bl-sm border px-3.5 py-2.5 text-sm ${
                    item.error
                      ? 'border-red-500/40 bg-red-950/30 text-red-200'
                      : item.refused
                        ? 'border-amber-500/40 bg-amber-950/25 text-amber-100'
                        : 'border-slate-700/80 bg-slate-950 text-slate-100'
                  }`}
                >
                  {item.pending ? (
                    <span className="text-xs text-slate-400 animate-pulse">Checking stored match data…</span>
                  ) : (
                    <>
                      <p className="leading-relaxed">{item.answer}</p>
                      <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-400">
                        <span>{item.refused ? 'Guardrail Refusal' : 'Grounded in DB'}</span>
                        {item.asOfSeq != null && <span>· as of ball #{item.asOfSeq}</span>}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {voiceError && (
        <p role="alert" className="mt-2 text-xs text-amber-300">
          {voiceError}
        </p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          askQuestion(question);
        }}
        className="mt-4 flex items-center gap-2"
      >
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <button
          type="button"
          onClick={toggleVoiceInput}
          aria-label={listening ? 'Stop voice question' : 'Ask by voice'}
          title={speechSupported ? 'Voice Ask the Match' : 'Voice input unsupported'}
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
            listening
              ? 'border-red-400 bg-red-500/20 text-red-300 animate-pulse'
              : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <input
          id="ask-input"
          type="text"
          value={question}
          maxLength={500}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={listening ? 'Listening… speak your match question' : 'e.g. Who is the top scorer?'}
          className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Submit question"
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Ask</span>
        </button>
      </form>
    </section>
  );
}
