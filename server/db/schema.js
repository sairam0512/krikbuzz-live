function getSchemaStatements(dialect) {
  const isPg = dialect === 'postgres';
  const autoId = isPg ? 'BIGSERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const boolTrue = isPg ? 'TRUE' : '1';
  const boolFalse = isPg ? 'FALSE' : '0';
  const boolType = isPg ? 'BOOLEAN' : 'INTEGER';

  return [
    `CREATE TABLE IF NOT EXISTS users (
      id ${autoId},
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      venue TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'T20',
      overs_limit INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'live',
      current_cycle INTEGER NOT NULL DEFAULT 1,
      current_innings INTEGER NOT NULL DEFAULT 1,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      target INTEGER,
      latest_seq INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS balls (
      id ${autoId},
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      over_label TEXT NOT NULL,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs INTEGER NOT NULL,
      batter_runs INTEGER NOT NULL,
      extra_runs INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      is_legal ${boolType} NOT NULL DEFAULT ${boolTrue},
      is_wicket ${boolType} NOT NULL DEFAULT ${boolFalse},
      wicket_type TEXT,
      dismissed_batter TEXT,
      shot TEXT,
      total_runs INTEGER NOT NULL,
      total_wickets INTEGER NOT NULL,
      overs_text TEXT NOT NULL,
      run_rate REAL NOT NULL,
      commentary TEXT NOT NULL,
      commentary_source TEXT NOT NULL DEFAULT 'template',
      created_at TEXT NOT NULL,
      UNIQUE(match_id, seq)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq)`,
    `CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, innings, over_num)`,
    `CREATE TABLE IF NOT EXISTS predictions (
      id ${autoId},
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      user_id INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL,
      actual_runs INTEGER,
      actual_bucket TEXT,
      points INTEGER,
      scored_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, cycle, user_id, innings, over_num)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_predictions_match_over ON predictions(match_id, cycle, innings, over_num)`,
    `CREATE INDEX IF NOT EXISTS idx_predictions_user ON predictions(match_id, user_id)`,
    `CREATE TABLE IF NOT EXISTS chat_messages (
      id ${autoId},
      match_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_chat_match_id ON chat_messages(match_id, id)`,
    `CREATE TABLE IF NOT EXISTS innings_summaries (
      id ${autoId},
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      batting_team TEXT NOT NULL,
      total_runs INTEGER NOT NULL,
      total_wickets INTEGER NOT NULL,
      overs_text TEXT NOT NULL,
      summary TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'grounded',
      created_at TEXT NOT NULL,
      UNIQUE(match_id, cycle, innings)
    )`,
  ];
}

module.exports = { getSchemaStatements };
