CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, at INTEGER NOT NULL);

CREATE TABLE users (id TEXT PRIMARY KEY, login TEXT NOT NULL, email TEXT, google TEXT, created TEXT, data TEXT NOT NULL, github TEXT);

CREATE UNIQUE INDEX users_login ON users (lower(login));

CREATE INDEX users_email ON users (email);

CREATE INDEX users_google ON users (google);

CREATE TABLE sessions (h TEXT PRIMARY KEY, uid TEXT NOT NULL, exp INTEGER NOT NULL);

CREATE INDEX sessions_uid ON sessions (uid);

CREATE TABLE payments (id TEXT PRIMARY KEY, tx TEXT, uid TEXT, status TEXT, at INTEGER, data TEXT NOT NULL);

CREATE INDEX payments_tx ON payments (tx);

CREATE INDEX payments_status ON payments (status);

CREATE INDEX payments_at ON payments (at);

CREATE INDEX payments_uid ON payments (uid);

CREATE TABLE chats (uid TEXT NOT NULL, cid TEXT NOT NULL, v INTEGER NOT NULL, at INTEGER NOT NULL, data TEXT, PRIMARY KEY (uid, cid));

CREATE INDEX chats_v ON chats (uid, v);

CREATE TABLE chatmeta (uid TEXT PRIMARY KEY, rev INTEGER NOT NULL, mv INTEGER NOT NULL, meta TEXT);

CREATE INDEX users_github ON users (github);

CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, hint TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER,
    last_used INTEGER, last_ip TEXT, last_client TEXT, models TEXT, ips TEXT,
    allow_ultra INTEGER NOT NULL DEFAULT 1, req_cap INTEGER, ultra_cap INTEGER);

CREATE INDEX api_tokens_uid ON api_tokens(uid);

CREATE TABLE api_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key_id TEXT, at INTEGER NOT NULL,
    model TEXT, proto TEXT, client TEXT, stream INTEGER, status INTEGER, ms INTEGER, ttft INTEGER,
    in_tok INTEGER, out_tok INTEGER, cost REAL, err TEXT, credits REAL);

CREATE INDEX api_log_uid_at ON api_log(uid, at);

CREATE INDEX api_log_at ON api_log(at);

CREATE TABLE referrals (id TEXT PRIMARY KEY, ref TEXT NOT NULL, ip TEXT, fp TEXT, status TEXT NOT NULL DEFAULT 'pending', msg INTEGER NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, bonus INTEGER NOT NULL DEFAULT 0);

CREATE INDEX idx_referrals_ref ON referrals(ref);

CREATE INDEX idx_referrals_ip ON referrals(ip, at);

CREATE INDEX idx_referrals_fp ON referrals(fp, at);

CREATE TABLE modelstats (id INTEGER PRIMARY KEY AUTOINCREMENT, model TEXT NOT NULL, kind TEXT NOT NULL, ok INTEGER NOT NULL, ms INTEGER, first INTEGER, err TEXT, at INTEGER NOT NULL);

CREATE INDEX idx_modelstats_model_at ON modelstats(model, at);
CREATE TABLE reviews (id TEXT PRIMARY KEY, uid TEXT NOT NULL, nick TEXT NOT NULL, rating INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', at INTEGER NOT NULL);

CREATE UNIQUE INDEX idx_reviews_uid ON reviews(uid);

CREATE INDEX idx_reviews_status_at ON reviews(status, at DESC);

CREATE TABLE shares (id TEXT PRIMARY KEY, uid TEXT NOT NULL, cid TEXT NOT NULL, data TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL, views INTEGER NOT NULL DEFAULT 0, revoked INTEGER);

CREATE INDEX idx_shares_uid ON shares(uid, cid);

CREATE UNIQUE INDEX shares_active ON shares(uid, cid) WHERE revoked IS NULL;

CREATE TABLE refcodes (code TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE, at INTEGER NOT NULL);

CREATE TABLE offers (k TEXT PRIMARY KEY, uid TEXT NOT NULL, at INTEGER NOT NULL);

CREATE TABLE funnel (uid TEXT NOT NULL, step TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (uid, step));

CREATE INDEX funnel_at ON funnel (at);

CREATE TABLE IF NOT EXISTS chat_tasks (
  task_id TEXT PRIMARY KEY NOT NULL,
  uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mid TEXT, instance TEXT NOT NULL, pid INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','completed','partial','failed','cancelled','interrupted')),
  reason TEXT, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER,
  requests INTEGER NOT NULL DEFAULT 0, tools INTEGER NOT NULL DEFAULT 0,
  CHECK(updated_at >= started_at AND requests >= 0 AND tools >= 0),
  CHECK((status='running' AND finished_at IS NULL AND reason IS NULL) OR
        (status!='running' AND finished_at IS NOT NULL AND finished_at=updated_at AND reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS chat_tasks_owner ON chat_tasks(uid, started_at DESC);
CREATE INDEX IF NOT EXISTS chat_tasks_active ON chat_tasks(instance) WHERE status='running';
CREATE TABLE IF NOT EXISTS chat_task_continuations (
  parent TEXT PRIMARY KEY REFERENCES chat_tasks(task_id) ON DELETE CASCADE,
  child TEXT NOT NULL UNIQUE REFERENCES chat_tasks(task_id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chat_task_operations (
  task_id TEXT NOT NULL REFERENCES chat_tasks(task_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK(seq>0), round INTEGER NOT NULL CHECK(round>0),
  tool TEXT NOT NULL, cid TEXT,
  status TEXT NOT NULL CHECK(status IN ('completed','launched','failed','cancelled','skipped','unknown')),
  reason TEXT, exit_code INTEGER, signal TEXT,
  started_at INTEGER NOT NULL, finished_at INTEGER NOT NULL CHECK(finished_at>=started_at),
  duration_ms INTEGER NOT NULL CHECK(duration_ms>=0),
  PRIMARY KEY(task_id,seq)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chat_task_actions (
  task_id TEXT NOT NULL, seq INTEGER NOT NULL, digest TEXT NOT NULL CHECK(length(digest)=64),
  PRIMARY KEY(task_id,seq),
  FOREIGN KEY(task_id,seq) REFERENCES chat_task_operations(task_id,seq) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chat_task_checkpoints (
  task_id TEXT NOT NULL REFERENCES chat_tasks(task_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK(seq>=0), created_at INTEGER NOT NULL,
  requests INTEGER NOT NULL CHECK(requests>=0),
  file_ids TEXT NOT NULL, channels TEXT NOT NULL,
  text_bytes INTEGER NOT NULL CHECK(text_bytes>=0),
  incomplete INTEGER NOT NULL CHECK(incomplete IN (0,1)),
  PRIMARY KEY(task_id,seq)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chat_task_results (
  task_id TEXT NOT NULL REFERENCES chat_tasks(task_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('text','out','err')),
  seq INTEGER NOT NULL CHECK(seq>=0), body TEXT NOT NULL,
  truncated INTEGER NOT NULL CHECK(truncated IN (0,1)), saved_at INTEGER NOT NULL,
  PRIMARY KEY(task_id,kind,seq)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chat_task_processes (
  task_id TEXT NOT NULL, seq INTEGER NOT NULL,
  runner TEXT NOT NULL CHECK(runner IN ('local','docker','desktop')),
  pid INTEGER, identity TEXT NOT NULL,
  PRIMARY KEY(task_id,seq),
  FOREIGN KEY(task_id,seq) REFERENCES chat_task_operations(task_id,seq) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS agent_queues (
 uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 cid TEXT NOT NULL, rev TEXT NOT NULL, body TEXT NOT NULL,
 PRIMARY KEY(uid,cid)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS agent_queue_tombstone AFTER INSERT ON chats WHEN NEW.data IS NULL BEGIN
 DELETE FROM agent_queues WHERE uid=NEW.uid AND cid=NEW.cid;
END;
CREATE TRIGGER IF NOT EXISTS agent_queue_clear AFTER UPDATE OF data ON chats WHEN NEW.data IS NULL BEGIN
 DELETE FROM agent_queues WHERE uid=NEW.uid AND cid=NEW.cid;
END;
CREATE TRIGGER IF NOT EXISTS agent_queue_delete AFTER DELETE ON chats BEGIN
 DELETE FROM agent_queues WHERE uid=OLD.uid AND cid=OLD.cid;
END;
CREATE TABLE IF NOT EXISTS chat_task_plans (
  task_id TEXT PRIMARY KEY NOT NULL REFERENCES chat_tasks(task_id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK(length(body)<=32768)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chat_task_files (
  file_id TEXT PRIMARY KEY NOT NULL,
  task_id TEXT NOT NULL REFERENCES chat_tasks(task_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK(seq>=0),
  source TEXT NOT NULL CHECK(source IN ('cloud','python','image','asset')),
  locator TEXT NOT NULL, size INTEGER NOT NULL CHECK(size>=0), stamp TEXT NOT NULL,
  registered_at INTEGER NOT NULL, UNIQUE(task_id,source,locator)
);

CREATE TABLE IF NOT EXISTS tg_api_links(
 uid TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 tg TEXT UNIQUE NOT NULL, bound INTEGER NOT NULL, generation INTEGER NOT NULL DEFAULT 0,
 state TEXT NOT NULL DEFAULT 'unknown', checked INTEGER NOT NULL DEFAULT 0, missing TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS tg_api_pending(
 uid TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, tg TEXT, issued INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tg_api_exp ON tg_api_pending(expires);
CREATE TABLE IF NOT EXISTS tg_api_hold(tg TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS tg_api_delete BEFORE DELETE ON users BEGIN
 INSERT OR REPLACE INTO tg_api_hold SELECT tg,(unixepoch()+2592000)*1000 FROM tg_api_links WHERE uid=OLD.id;
END;

CREATE TABLE IF NOT EXISTS account_slots (
    h TEXT PRIMARY KEY REFERENCES sessions(h) ON UPDATE CASCADE ON DELETE CASCADE,
    device TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS account_current ON account_slots(device) WHERE active=1;
  CREATE INDEX IF NOT EXISTS account_device ON account_slots(device);
  CREATE TRIGGER IF NOT EXISTS account_close_device AFTER DELETE ON account_slots WHEN OLD.active=1 BEGIN
    DELETE FROM sessions WHERE h IN (SELECT h FROM account_slots WHERE device=OLD.device);
  END;

CREATE TABLE IF NOT EXISTS agent_runtime(uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,cid TEXT NOT NULL,run TEXT NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(uid,cid)) WITHOUT ROWID;
 CREATE TRIGGER IF NOT EXISTS runtime_removed AFTER UPDATE OF data ON chats WHEN NEW.data IS NULL BEGIN DELETE FROM agent_runtime WHERE uid=OLD.uid AND cid=OLD.cid;END;
 CREATE TRIGGER IF NOT EXISTS runtime_deleted AFTER DELETE ON chats BEGIN DELETE FROM agent_runtime WHERE uid=OLD.uid AND cid=OLD.cid;END;
