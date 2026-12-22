/**
 * Grounded AI Service for Krikbuzz Live:
 * - M5: AI Moderation (fast local abuse classifier + optional LLM moderation -> HTTP 422)
 * - M6(a): One-line AI commentary per ball, strictly grounded in ball data, non-blocking
 * - M6(b): "Ask the match" strictly grounded in stored DB stats with explicit refusal guardrails
 * - G2: AI innings summary with 3 grounded highlights when an innings concludes
 *
 * Supports Gemini, Groq, OpenRouter, and OpenAI via env vars, with deterministic
 * grounded fallbacks so the application never breaks or hallucinates even without an API key.
 */

const ABUSE_PATTERNS = [
  /\b(f+[\W_]*u+[\W_]*c+[\W_]*k+|f[\W_*]+c?k|fck|fuk|motherf\w*|mofo)\b/i,
  /\b(s+[\W_]*h+[\W_]*[i1!*]+[\W_]*t+|sh\*+t|bullsh\w*)\b/i,
  /\b(b+[\W_]*[i1!*]+[\W_]*t+[\W_]*c+[\W_]*h+|b\*+t?ch)\b/i,
  /\b(a+[\W_]*s+[\W_]*s+[\W_]*h+[\W_]*[o0]+[\W_]*l+[\W_]*e+|dumbass|jackass)\b/i,
  /\b(b+a+s+t+a+r+d+|c+u+n+t+|d+i+c+k+h*e*a*d*|p+r+i+c+k+|w+h+o+r+e+|s+l+u+t+)\b/i,
  /\b(r+e+t+a+r+d+\w*|m+o+r+o+n+|i+d+i+o+t+s*|s+t+u+p+i+d+\s+(fools?|idiots?|players?|losers?))\b/i,
  /\b(kill\s+your\s*self|kys|go\s+die|hope\s+you\s+die|i\s+will\s+kill|shoot\s+you|murder\s+you)\b/i,
  /\b(n+[i1!]+g+g+[e3a4]+r*s*|f+[a4]+g+g*[o0]+t+s*|ch+[i1]+n+k+s*|p+a+k+i+s*\s+scum)\b/i,
  /\b(chutiya|madarchod|behenchod|bhosdike|harami|gaandu|randi|mc\b|bc\b)/i,
  /\b(trash\s+humans?|scum\s+of|worthless\s+piece|shut\s+the\s+hell\s+up|screw\s+you|hate\s+all\s+\w+\s+people)\b/i,
];

function normalizeForModeration(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[0@]/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/\$/g, 's');
}

function localModerationCheck(text) {
  const raw = String(text || '').trim();
  const normalized = normalizeForModeration(raw);
  for (const rx of ABUSE_PATTERNS) {
    if (rx.test(raw) || rx.test(normalized)) {
      return {
        flagged: true,
        reason: 'Message contains abusive, hateful, or profane language.',
        source: 'local-guardrail',
      };
    }
  }
  return { flagged: false, reason: null, source: 'local-guardrail' };
}

class AIService {
  constructor(llmConfig = {}) {
    this.llmConfig = llmConfig;
  }

  getActiveProvider() {
    if (this.llmConfig.geminiApiKey) return 'gemini';
    if (this.llmConfig.groqApiKey) return 'groq';
    if (this.llmConfig.openRouterApiKey) return 'openrouter';
    if (this.llmConfig.openaiApiKey) return 'openai';
    return 'grounded-fallback';
  }

  async callLLM({ systemPrompt, userPrompt, maxTokens = 180, temperature = 0.2, timeoutMs = 4500 }) {
    const provider = this.getActiveProvider();
    if (provider === 'grounded-fallback') return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      if (provider === 'gemini') {
        const model = this.llmConfig.geminiModel || 'gemini-2.0-flash';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(this.llmConfig.geminiApiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature,
              maxOutputTokens: maxTokens,
            },
          }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        return text ? text.trim() : null;
      }

      // OpenAI-compatible providers: Groq, OpenRouter, OpenAI
      let endpoint = 'https://api.openai.com/v1/chat/completions';
      let apiKey = this.llmConfig.openaiApiKey;
      let model = this.llmConfig.openaiModel || 'gpt-4o-mini';
      const extraHeaders = {};

      if (provider === 'groq') {
        endpoint = 'https://api.groq.com/openai/v1/chat/completions';
        apiKey = this.llmConfig.groqApiKey;
        model = this.llmConfig.groqModel || 'llama-3.1-8b-instant';
      } else if (provider === 'openrouter') {
        endpoint = 'https://openrouter.ai/api/v1/chat/completions';
        apiKey = this.llmConfig.openRouterApiKey;
        model = this.llmConfig.openRouterModel || 'google/gemini-2.0-flash-001';
        extraHeaders['HTTP-Referer'] = 'https://krikbuzz.live';
        extraHeaders['X-Title'] = 'Krikbuzz Live';
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...extraHeaders,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      return text ? text.trim() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * M5: Two-tier AI moderation. Blocks abuse/harassment/hate/profanity with HTTP 422.
   */
  async moderateChatMessage(text) {
    const local = localModerationCheck(text);
    if (local.flagged) return local;

    // Optional second-tier LLM moderation when provider is configured
    if (this.getActiveProvider() !== 'grounded-fallback') {
      const llmReply = await this.callLLM({
        systemPrompt:
          'You are a strict live cricket fan-chat moderator. Reply with JSON only: {"flagged": true|false, "reason": "short reason"}. Flag profanity, slurs, harassment, threats, hate speech, or personal abuse. Allow normal sports banter and excitement.',
        userPrompt: `Moderate this fan chat message: ${JSON.stringify(text)}`,
        maxTokens: 60,
        temperature: 0,
        timeoutMs: 1800,
      });
      if (llmReply) {
        try {
          const jsonMatch = llmReply.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            if (parsed.flagged === true) {
              return {
                flagged: true,
                reason: parsed.reason || 'Flagged as abusive by AI moderation.',
                source: `llm:${this.getActiveProvider()}`,
              };
            }
          }
        } catch {
          // Ignore malformed LLM response; local check already passed
        }
      }
    }

    return { flagged: false, reason: null, source: this.getActiveProvider() };
  }

  /**
   * Deterministic instant commentary strictly grounded in the ball fields.
   * Ensures live feed is never blocked and commentary never invents stats.
   */
  generateTemplateCommentary(ball) {
    const scoreTag = `${ball.totalRuns}/${ball.totalWickets} (${ball.overs})`;
    if (ball.isWicket) {
      const how = ball.wicketType || 'out';
      return `OUT! ${ball.bowler} dismisses ${ball.dismissedBatter || ball.batter} (${how}) — ${scoreTag}.`;
    }
    if (ball.extraType === 'wide') {
      return `Wide called against ${ball.bowler}, ${ball.runs} run${ball.runs === 1 ? '' : 's'} added — ${scoreTag}.`;
    }
    if (ball.extraType === 'noball') {
      return `No-ball by ${ball.bowler}! ${ball.batter} collects ${ball.runs} total run${ball.runs === 1 ? '' : 's'} — ${scoreTag}.`;
    }
    if (ball.batterRuns === 6) {
      return `MAXIMUM! ${ball.batter} launches ${ball.bowler} for SIX with a ${ball.shot || 'clean strike'} — ${scoreTag}.`;
    }
    if (ball.batterRuns === 4) {
      return `FOUR! ${ball.batter} finds the rope off ${ball.bowler} via a ${ball.shot || 'crisp stroke'} — ${scoreTag}.`;
    }
    if (ball.runs === 0) {
      return `Dot ball — ${ball.bowler} keeps ${ball.batter} quiet (${ball.shot || 'solid defense'}) — ${scoreTag}.`;
    }
    return `${ball.batter} works ${ball.bowler} for ${ball.runs} run${ball.runs === 1 ? '' : 's'} (${ball.shot || 'neat placement'}) — ${scoreTag}.`;
  }

  /**
   * M6(a): Asynchronous LLM commentary strictly grounded in the single ball payload.
   */
  async generateAICommentary(ball) {
    const fallback = this.generateTemplateCommentary(ball);
    if (this.getActiveProvider() === 'grounded-fallback') {
      return { commentary: fallback, source: 'grounded-template' };
    }

    const ballFacts = {
      over: ball.overLabel,
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      batterRuns: ball.batterRuns,
      extraType: ball.extraType,
      extraRuns: ball.extraRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      dismissedBatter: ball.dismissedBatter,
      shot: ball.shot,
      totalScore: `${ball.totalRuns}/${ball.totalWickets}`,
      overs: ball.overs,
    };

    const llmText = await this.callLLM({
      systemPrompt:
        'You are a crisp cricket commentator. Write EXACTLY ONE lively sentence (max 24 words) describing ONLY the ball JSON provided. Never invent players, speeds, distances, career stats, or numbers not present in the JSON.',
      userPrompt: `Ball data: ${JSON.stringify(ballFacts)}`,
      maxTokens: 60,
      temperature: 0.35,
      timeoutMs: 3000,
    });

    if (llmText) {
      const singleLine = llmText.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
      if (singleLine.length > 8 && singleLine.length <= 240) {
        return { commentary: singleLine, source: `llm:${this.getActiveProvider()}` };
      }
    }

    return { commentary: fallback, source: 'grounded-template' };
  }

  /**
   * M6(b): "Ask the match" — strictly grounded in stored match data, refusing unanswerable queries.
   */
  async askMatch(question, scorecard, cycleBalls) {
    const q = String(question || '').trim();
    if (!q) {
      return { answer: 'Please ask a question about the current match.', grounded: true, source: 'guardrail' };
    }

    // Check if the question is clearly outside stored match data
    const outOfScopePatterns = [
      /\b(weather|temperature|rain|humidity|forecast|ticket\s*price|attendance|crowd\s+size|umpire\s+name|pitch\s+report|toss\s+coin|stadium\s+capacity)\b/i,
      /\b(world\s*cup\s*(19|20)\d{2}|ipl\s*(200|201|202)\d|career\s+(runs|average|wickets|centuries)|test\s+average|odi\s+runs|net\s*worth|age|height|wife|salary|birthday)\b/i,
      /\b(who\s+will\s+win|predict\s+the\s+winner|next\s+ball\s+outcome|tomorrow|capital\s+of|president\s+of|prime\s+minister|bitcoin|stock\s+price|recipe|python\s+code|javascript\s+code|write\s+me\s+a\s+poem)\b/i,
      /\b(ball\s+speed|km\/h|mph|swing\s+degrees|drs\s+review|hawk[\s-]?eye|snicko|ultraedge)\b/i,
    ];

    for (const rx of outOfScopePatterns) {
      if (rx.test(q)) {
        return {
          answer:
            "I can't answer that because it is not in this match's stored ball-by-ball data. Try asking about the current score, top scorer, leading bowler, wickets, boundaries, extras, overs, or recent deliveries.",
          grounded: true,
          refused: true,
          source: 'guardrail',
        };
      }
    }

    if (!cycleBalls || cycleBalls.length === 0) {
      return {
        answer:
          'No balls have been recorded yet in this match cycle, so I cannot report match statistics yet.',
        grounded: true,
        refused: true,
        source: 'grounded-stats',
      };
    }

    const activeInn = scorecard.currentInnings === 1 ? scorecard.innings1 : scorecard.innings2;
    const allBatting = [...scorecard.innings1.batting, ...scorecard.innings2.batting];
    const allBowling = [...scorecard.innings1.bowling, ...scorecard.innings2.bowling];
    const overallTopScorer = [...allBatting].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
    const overallTopBowler = [...allBowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;

    const facts = {
      match: scorecard.title,
      teams: { teamA: scorecard.teamA, teamB: scorecard.teamB },
      venue: scorecard.venue,
      status: scorecard.status,
      currentInnings: scorecard.currentInnings,
      battingTeam: scorecard.battingTeam,
      bowlingTeam: scorecard.bowlingTeam,
      score: `${scorecard.runs}/${scorecard.wickets}`,
      overs: scorecard.overs,
      oversLimit: scorecard.oversLimit,
      runRate: scorecard.runRate,
      target: scorecard.target,
      runsNeeded: scorecard.runsNeeded,
      requiredRunRate: scorecard.requiredRunRate,
      innings1Summary: {
        team: scorecard.innings1.team,
        score: `${scorecard.innings1.totalRuns}/${scorecard.innings1.totalWickets}`,
        overs: scorecard.innings1.overs,
        runRate: scorecard.innings1.runRate,
        fours: scorecard.innings1.fours,
        sixes: scorecard.innings1.sixes,
        extras: scorecard.innings1.extras,
        topScorer: scorecard.innings1.topScorer,
        topBowler: scorecard.innings1.topBowler,
        batting: scorecard.innings1.batting,
        bowling: scorecard.innings1.bowling,
        fallOfWickets: scorecard.innings1.fallOfWickets,
        oversBreakdown: scorecard.innings1.oversBreakdown,
      },
      innings2Summary:
        scorecard.innings2.legalBalls > 0 || scorecard.currentInnings === 2
          ? {
              team: scorecard.innings2.team,
              score: `${scorecard.innings2.totalRuns}/${scorecard.innings2.totalWickets}`,
              overs: scorecard.innings2.overs,
              runRate: scorecard.innings2.runRate,
              fours: scorecard.innings2.fours,
              sixes: scorecard.innings2.sixes,
              extras: scorecard.innings2.extras,
              topScorer: scorecard.innings2.topScorer,
              topBowler: scorecard.innings2.topBowler,
              batting: scorecard.innings2.batting,
              bowling: scorecard.innings2.bowling,
              fallOfWickets: scorecard.innings2.fallOfWickets,
              oversBreakdown: scorecard.innings2.oversBreakdown,
            }
          : null,
      overallTopScorer,
      overallTopBowler,
      last6Balls: activeInn.recentBalls.slice(-6).map((b) => ({
        seq: b.seq,
        over: b.overLabel,
        batter: b.batter,
        bowler: b.bowler,
        runs: b.runs,
        extraType: b.extraType,
        isWicket: b.isWicket,
        wicketType: b.wicketType,
        shot: b.shot,
      })),
    };

    // Try LLM first if configured, with strict grounding instructions
    if (this.getActiveProvider() !== 'grounded-fallback') {
      const llmAnswer = await this.callLLM({
        systemPrompt:
          'You are Krikbuzz Live Match Analyst. Answer the user question using ONLY the JSON match data provided. NEVER invent, estimate, or recall any number, player, or fact not present in the JSON. If the JSON does not contain enough information to answer the question, explicitly refuse by stating that the information is not available in the stored match data. Keep answers concise (1-3 sentences).',
        userPrompt: `Match JSON:\n${JSON.stringify(facts)}\n\nQuestion: ${q}`,
        maxTokens: 180,
        temperature: 0.1,
        timeoutMs: 4000,
      });

      if (llmAnswer) {
        return {
          answer: llmAnswer,
          grounded: true,
          source: `llm:${this.getActiveProvider()}`,
          asOfSeq: scorecard.latestSeq,
        };
      }
    }

    // Deterministic strictly grounded fallback Q&A engine
    return {
      ...this.answerDeterministically(q, scorecard, activeInn, allBatting, allBowling, overallTopScorer, overallTopBowler),
      grounded: true,
      source: 'grounded-stats',
      asOfSeq: scorecard.latestSeq,
    };
  }

  answerDeterministically(q, scorecard, activeInn, allBatting, allBowling, overallTopScorer, overallTopBowler) {
    const lower = q.toLowerCase();

    // Check if asking about a specific player in the match
    for (const batter of allBatting) {
      const lastName = batter.name.split(/\s+/).pop().toLowerCase();
      if (lower.includes(batter.name.toLowerCase()) || (lastName.length >= 4 && lower.includes(lastName))) {
        return {
          answer: `${batter.name} has scored ${batter.runs} runs off ${batter.balls} balls (${batter.fours} fours, ${batter.sixes} sixes, SR ${batter.strikeRate}) — ${batter.out ? batter.dismissal : 'not out'}.`,
        };
      }
    }
    for (const bowler of allBowling) {
      const lastName = bowler.name.split(/\s+/).pop().toLowerCase();
      if (lower.includes(bowler.name.toLowerCase()) || (lastName.length >= 4 && lower.includes(lastName))) {
        return {
          answer: `${bowler.name} has bowled ${bowler.overs} overs, conceding ${bowler.runs} runs for ${bowler.wickets} wicket${bowler.wickets === 1 ? '' : 's'} (economy ${bowler.economy}).`,
        };
      }
    }

    // Top scorer / most runs
    if (/(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*run|best\s*bat)/i.test(lower)) {
      if (!overallTopScorer) {
        return { answer: 'No batting runs have been recorded yet in this match.' };
      }
      return {
        answer: `The top scorer in the match is ${overallTopScorer.name} with ${overallTopScorer.runs} runs off ${overallTopScorer.balls} balls (${overallTopScorer.fours} fours, ${overallTopScorer.sixes} sixes, SR ${overallTopScorer.strikeRate}).`,
      };
    }

    // Top bowler / most wickets
    if (/(top\s*bowler|most\s*wickets|leading\s*wicket|best\s*bowl)/i.test(lower)) {
      if (!overallTopBowler) {
        return { answer: 'No bowling figures have been recorded yet in this match.' };
      }
      return {
        answer: `The leading bowler is ${overallTopBowler.name} with ${overallTopBowler.wickets} wicket${overallTopBowler.wickets === 1 ? '' : 's'} for ${overallTopBowler.runs} runs in ${overallTopBowler.overs} overs (economy ${overallTopBowler.economy}).`,
      };
    }

    // Wickets / who got out
    if (/(who\s+got\s+out|fall\s+of\s+wickets|wickets?\s+fallen|how\s+many\s+wickets|dismiss)/i.test(lower)) {
      if (activeInn.fallOfWickets.length === 0) {
        return {
          answer: `No wickets have fallen yet in innings ${scorecard.currentInnings} (${scorecard.battingTeam} are ${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs).`,
        };
      }
      const list = activeInn.fallOfWickets
        .map((w) => `${w.batter} (${w.dismissal} at ${w.score}, over ${w.over})`)
        .join('; ');
      return {
        answer: `${activeInn.totalWickets} wicket${activeInn.totalWickets === 1 ? '' : 's'} have fallen in innings ${scorecard.currentInnings}: ${list}.`,
      };
    }

    // Boundaries (fours / sixes)
    if (/(sixes|6s|fours|4s|boundar)/i.test(lower)) {
      const totalFours = scorecard.innings1.fours + scorecard.innings2.fours;
      const totalSixes = scorecard.innings1.sixes + scorecard.innings2.sixes;
      return {
        answer: `In this match so far, batters have hit ${totalFours} four${totalFours === 1 ? '' : 's'} and ${totalSixes} six${totalSixes === 1 ? '' : 'es'} (${activeInn.fours} fours and ${activeInn.sixes} sixes in innings ${scorecard.currentInnings}).`,
      };
    }

    // Extras
    if (/(extras|wides?|no[\s-]?balls?|byes)/i.test(lower)) {
      const ex = activeInn.extras;
      return {
        answer: `In innings ${scorecard.currentInnings}, there have been ${ex.total} extras (wides: ${ex.wide}, no-balls: ${ex.noball}, byes: ${ex.bye}, leg-byes: ${ex.legbye}).`,
      };
    }

    // Highest scoring over / over breakdown
    if (/(highest\s*(scoring\s*)?over|biggest\s*over|best\s*over|most\s*expensive\s*over|runs\s+in\s+over)/i.test(lower)) {
      const overNumMatch = lower.match(/over\s*(\d+)/i);
      if (overNumMatch) {
        const targetOver = Number(overNumMatch[1]);
        const found = activeInn.oversBreakdown.find((o) => o.over === targetOver);
        if (!found) {
          return { answer: `Over ${targetOver} has not been bowled yet in innings ${scorecard.currentInnings}.` };
        }
        return {
          answer: `In over ${found.over} of innings ${scorecard.currentInnings}, ${found.runs} runs and ${found.wickets} wicket${found.wickets === 1 ? '' : 's'} were recorded (${found.legalBalls} legal balls, bucket ${found.bucket}).`,
        };
      }
      if (activeInn.oversBreakdown.length === 0) {
        return { answer: 'No overs have been bowled yet in the current innings.' };
      }
      const best = [...activeInn.oversBreakdown].sort((a, b) => b.runs - a.runs)[0];
      return {
        answer: `The highest-scoring over in innings ${scorecard.currentInnings} is over ${best.over} with ${best.runs} runs and ${best.wickets} wicket${best.wickets === 1 ? '' : 's'}.`,
      };
    }

    // Run rate / target / chase
    if (/(run\s*rate|crr|rrr|target|need\s+to\s+win|chase)/i.test(lower)) {
      const targetPart =
        scorecard.target != null
          ? ` Target is ${scorecard.target}; ${scorecard.battingTeam} need ${scorecard.runsNeeded} runs from ${scorecard.remainingBalls} balls (RRR ${scorecard.requiredRunRate ?? 0}).`
          : '';
      return {
        answer: `${scorecard.battingTeam} are scoring at a current run rate of ${scorecard.runRate} (${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs).${targetPart}`,
      };
    }

    // Last ball / recent balls
    if (/(last\s*ball|recent|what\s+happened|latest\s*ball)/i.test(lower)) {
      const lb = activeInn.lastBall;
      if (!lb) return { answer: 'No deliveries have been bowled yet in the current innings.' };
      return {
        answer: `Last ball (${lb.overLabel}): ${lb.commentary}`,
      };
    }

    // Current batters / crease / bowler
    if (/(who\s+is\s+batting|at\s+the\s+crease|current\s+batter|who\s+is\s+bowling|current\s+bowler)/i.test(lower)) {
      const battersStr = activeInn.activeBatters
        .slice(0, 2)
        .map((b) => `${b.name} (${b.runs}* off ${b.balls})`)
        .join(' and ');
      return {
        answer: `Currently batting: ${battersStr || 'N/A'}. Current bowler: ${activeInn.currentBowler || 'N/A'}. Score: ${scorecard.battingTeam} ${scorecard.runs}/${scorecard.wickets} (${scorecard.overs} ov).`,
      };
    }

    // Score / summary / match status
    if (/(score|summary|status|match|innings|how\s+many\s+runs|overs)/i.test(lower)) {
      const targetStr = scorecard.target ? ` chasing ${scorecard.target}` : '';
      return {
        answer: `${scorecard.title}: ${scorecard.battingTeam} are ${scorecard.runs}/${scorecard.wickets} after ${scorecard.overs}/${scorecard.oversLimit} overs (RR ${scorecard.runRate})${targetStr}. Top scorer so far: ${overallTopScorer ? `${overallTopScorer.name} (${overallTopScorer.runs})` : 'N/A'}.`,
      };
    }

    // Strict refusal for anything else not clearly backed by stored data
    return {
      answer:
        "I don't have enough information in the stored ball-by-ball data to answer that accurately. Ask me about the score, run rate, top scorer, top bowler, wickets, boundaries, extras, overs, or recent deliveries.",
      refused: true,
    };
  }

  /**
   * G2: Generate an AI innings summary with 3 grounded highlights at innings end.
   */
  async generateInningsSummary({ battingTeam, bowlingTeam, innings, inningsStats }) {
    const topBatter = inningsStats.topScorer;
    const topBowler = inningsStats.topBowler;
    const bestOver = [...(inningsStats.oversBreakdown || [])].sort((a, b) => b.runs - a.runs)[0];

    const fallbackHighlights = [
      topBatter
        ? `Top batting knock: ${topBatter.name} made ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours} fours, ${topBatter.sixes} sixes).`
        : `${battingTeam} posted ${inningsStats.totalRuns}/${inningsStats.totalWickets} in ${inningsStats.overs} overs.`,
      topBowler
        ? `Standout bowling: ${topBowler.name} returned ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs.`
        : `${bowlingTeam} conceded ${inningsStats.totalRuns} runs at ${inningsStats.runRate} RPO.`,
      bestOver
        ? `Momentum over: Over ${bestOver.over} yielded ${bestOver.runs} runs (${inningsStats.fours} fours and ${inningsStats.sixes} sixes in the innings).`
        : `Boundary count: ${inningsStats.fours} fours and ${inningsStats.sixes} sixes across the innings.`,
    ];

    const fallbackSummary = `${battingTeam} finished innings ${innings} at ${inningsStats.totalRuns}/${inningsStats.totalWickets} in ${inningsStats.overs} overs (RR ${inningsStats.runRate}).`;

    if (this.getActiveProvider() !== 'grounded-fallback') {
      const payload = {
        innings,
        battingTeam,
        bowlingTeam,
        score: `${inningsStats.totalRuns}/${inningsStats.totalWickets}`,
        overs: inningsStats.overs,
        runRate: inningsStats.runRate,
        fours: inningsStats.fours,
        sixes: inningsStats.sixes,
        topBatter,
        topBowler,
        bestOver,
      };
      const llmResp = await this.callLLM({
        systemPrompt:
          'Return valid JSON only: {"summary": "1 sentence", "highlights": ["highlight 1", "highlight 2", "highlight 3"]}. Use ONLY numbers and names present in the input JSON.',
        userPrompt: `Summarize this completed cricket innings:\n${JSON.stringify(payload)}`,
        maxTokens: 220,
        temperature: 0.25,
        timeoutMs: 4000,
      });

      if (llmResp) {
        try {
          const match = llmResp.match(/\{[\s\S]*\}/);
          if (match) {
            const parsed = JSON.parse(match[0]);
            if (
              typeof parsed.summary === 'string' &&
              Array.isArray(parsed.highlights) &&
              parsed.highlights.length === 3
            ) {
              return {
                summary: parsed.summary.trim(),
                highlights: parsed.highlights.map((h) => String(h).trim()),
                source: `llm:${this.getActiveProvider()}`,
              };
            }
          }
        } catch {
          // Use grounded fallback below
        }
      }
    }

    return {
      summary: fallbackSummary,
      highlights: fallbackHighlights,
      source: 'grounded-summary',
    };
  }
}

module.exports = { AIService, localModerationCheck };
