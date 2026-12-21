/** Idempotent schema (runs on every boot). `over` is a reserved word in SQL, hence `over_no`. */
export const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'live',
    current_game INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS games (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    game INT NOT NULL,
    team1 TEXT NOT NULL,
    team2 TEXT NOT NULL,
    venue TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'live',
    result TEXT,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at TIMESTAMPTZ,
    PRIMARY KEY (match_id, game)
  )`,
  `CREATE TABLE IF NOT EXISTS balls (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    seq INT NOT NULL,
    game INT NOT NULL,
    innings SMALLINT NOT NULL,
    over_no SMALLINT NOT NULL,
    ball_in_over SMALLINT NOT NULL,
    is_legal BOOLEAN NOT NULL,
    total_runs SMALLINT NOT NULL,
    is_wicket BOOLEAN NOT NULL DEFAULT false,
    payload JSONB NOT NULL,
    commentary TEXT,
    commentary_source TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (match_id, seq)
  )`,
  `CREATE INDEX IF NOT EXISTS balls_game_idx ON balls (match_id, game, seq)`,
  `CREATE INDEX IF NOT EXISTS balls_over_idx ON balls (match_id, game, innings, over_no)`,
  `CREATE TABLE IF NOT EXISTS predictions (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    game INT NOT NULL,
    innings SMALLINT NOT NULL,
    over_no SMALLINT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
    status TEXT NOT NULL DEFAULT 'pending',
    points INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    scored_at TIMESTAMPTZ,
    UNIQUE (match_id, game, innings, over_no, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS predictions_user_idx ON predictions (match_id, user_id)`,
  `CREATE INDEX IF NOT EXISTS predictions_over_idx ON predictions (match_id, game, innings, over_no)`,
  `CREATE TABLE IF NOT EXISTS leaderboard (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    points INT NOT NULL DEFAULT 0,
    correct INT NOT NULL DEFAULT 0,
    close_calls INT NOT NULL DEFAULT 0,
    played INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS leaderboard_rank_idx ON leaderboard (match_id, points DESC, correct DESC, updated_at ASC)`,
  `CREATE TABLE IF NOT EXISTS over_results (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    game INT NOT NULL,
    innings SMALLINT NOT NULL,
    over_no SMALLINT NOT NULL,
    runs INT NOT NULL,
    bucket TEXT NOT NULL,
    wickets INT NOT NULL DEFAULT 0,
    scored INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, game, innings, over_no)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS chat_match_idx ON chat_messages (match_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS moderation_log (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    text TEXT NOT NULL,
    category TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS innings_summaries (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    game INT NOT NULL,
    innings SMALLINT NOT NULL,
    headline TEXT NOT NULL,
    summary TEXT NOT NULL,
    highlights JSONB NOT NULL,
    source TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, game, innings)
  )`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    user_id TEXT,
    subscription JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL
  )`,
];
