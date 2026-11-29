const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");

const { getPool } = require("./database");
const config = require("./config");

const DATA_DIR = path.join(__dirname, "..", "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
// With DATABASE_URL set (Neon/Postgres) the whole portal state is stored as one JSONB row.
// Without it, the original local JSON file is used (local development / Docker volume).
const usePostgres = () => Boolean(process.env.DATABASE_URL);
const CTX = Symbol("dbRequestContext");

// These are the college's department reference records, not student/demo data.
const departments = [
  { code: "CE", name: "Civil Engineering", studentCount: 0 },
  { code: "ME", name: "Mechanical Engineering", studentCount: 0 },
  { code: "EL", name: "Electronics Engineering", studentCount: 0 },
  { code: "CM", name: "Computer Hardware Engineering", studentCount: 0 },
  { code: "IE", name: "Instrumentation Engineering", studentCount: 0 },
  { code: "EE", name: "Electrical and Electronics Engineering", studentCount: 0 }
];

function initialAdmins() {
  const username = String(process.env.INITIAL_ADMIN_USERNAME || "").trim();
  const password = String(process.env.INITIAL_ADMIN_PASSWORD || "");
  const name = String(process.env.INITIAL_ADMIN_NAME || "Portal Administrator").trim();

  if (!username && !password) return [];
  if (!username || password.length < 12 || password.length > 72) {
    throw new Error("Set both INITIAL_ADMIN_USERNAME and INITIAL_ADMIN_PASSWORD (12–72 characters) to provision the first administrator.");
  }

  return [{
    username,
    name,
    passwordHash: bcrypt.hashSync(password, 12),
    role: "SUPER_ADMIN",
    active: true
  }];
}

function freshDb() {
  return {
    meta: {
      collegeName: "Government Polytechnic College, Palakkad",
      semester: 6,
      academicYear: "2026-27",
      preferencesOpen: false,
      allocationStatus: "NOT_STARTED"
    },
    departments,
    courses: [],
    students: [],
    admins: initialAdmins(),
    staff: [],
    preferences: [],
    allotments: [],
    profileRequests: [],
    audit: [],
    counters: { preference: 1, audit: 1, profileRequest: 1 }
  };
}

function ensureDir() { fs.mkdirSync(DATA_DIR, { recursive: true }); }
function removeLegacyDemoData(db) {
  let changed = false;
  if (db.meta && Object.prototype.hasOwnProperty.call(db.meta, "portalMode")) {
    delete db.meta.portalMode;
    changed = true;
  }
  const demoPrns = new Set((db.students || []).filter(student =>
    /^DEMO-/i.test(String(student.prn || ""))
  ).map(student => student.prn));

  if (demoPrns.size) {
    db.students = (db.students || []).filter(student => !demoPrns.has(student.prn));
    db.preferences = (db.preferences || []).filter(item => !demoPrns.has(item.prn));
    db.allotments = (db.allotments || []).filter(item => !demoPrns.has(item.prn));
    changed = true;
  }

  // NOTE: the old cleanup that deleted "demo" courses by name/ID was removed because it
  // also deleted real courses (e.g. "Introduction to IoT" or codes like OE-CE-501).

  const beforeAdmins = (db.admins || []).length;
  db.admins = (db.admins || []).filter(admin =>
    !(String(admin.username).toLowerCase() === "admin" && admin.name === "Demo Administrator")
  );
  if (db.admins.length !== beforeAdmins) changed = true;

  const beforeAudit = (db.audit || []).length;
  db.audit = (db.audit || []).filter(entry =>
    !(entry.action === "DEMO_DATABASE_INITIALIZED" || /seeded fictional demo records/i.test(entry.details || ""))
  );
  if (db.audit.length !== beforeAudit) changed = true;

  if (!db.admins.length) {
    const admins = initialAdmins();
    if (admins.length) {
      db.admins = admins;
      changed = true;
    }
  }

  return changed;
}

// Self-registration has been removed: every PRN on the admin's roster can sign in.
// Students who never got a working account (no password, or left unregistered,
// pending or rejected by the old flow) are activated with the default password.
// Active students who already have a password, and suspended accounts, are not changed.
function activateRosterStudents(db) {
  const legacyStatuses = ["NOT_REGISTERED", "PENDING", "REJECTED"];
  const waiting = (db.students || []).filter(student =>
    student.accountStatus !== "SUSPENDED" &&
    (!student.passwordHash || !student.accountStatus || legacyStatuses.includes(student.accountStatus))
  );
  if (!waiting.length) return false;
  const passwordHash = bcrypt.hashSync(config.defaultStudentPassword, 12);
  waiting.forEach(student => Object.assign(student, { passwordHash, accountStatus: "ACTIVE" }));
  return true;
}

// All students on this portal are in the same semester (see src/config.js).
function setStudentSemester(db) {
  let changed = false;
  [db.meta, ...(db.students || [])].forEach(record => {
    if (record && record.semester !== config.semester) {
      record.semester = config.semester;
      changed = true;
    }
  });
  return changed;
}

// ---------------------------------------------------------------------------
// Storage backends
// ---------------------------------------------------------------------------
// The six Open Elective courses offered by the college (65 seats each).
// Added once per database (tracked by db.meta.defaultCoursesSeeded); admins can edit or remove them afterwards.
const defaultCourses = [
  { id: "OE-CE-501", name: "Disaster Management", offeredBy: "CE" },
  { id: "OE-ME-501", name: "Renewable Energy Technologies", offeredBy: "ME" },
  { id: "OE-EL-501", name: "Concepts of IoT", offeredBy: "EL" },
  { id: "OE-CM-501", name: "Introduction to IoT", offeredBy: "CM" },
  { id: "OE-IE-501", name: "Mechatronics and Control", offeredBy: "IE" },
  { id: "OE-EE-501", name: "Electric Vehicles & Traction", offeredBy: "EE" }
];
function seedDefaultCourses(db) {
  db.meta ||= {};
  if (db.meta.defaultCoursesSeeded) return false;
  db.courses ||= [];
  for (const course of defaultCourses) {
    if (!db.courses.some(existing => existing.id === course.id)) {
      db.courses.push({ ...course, capacity: 65, description: "" });
    }
  }
  db.meta.defaultCoursesSeeded = true;
  return true;
}

const fileBackend = {
  async begin() { return {}; },
  async load() {
    ensureDir();
    if (!fs.existsSync(DB_FILE)) this.write(freshDb());
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  },
  write(db) {
    ensureDir();
    const temp = DB_FILE + ".tmp";
    fs.writeFileSync(temp, JSON.stringify(db, null, 2), "utf8");
    fs.renameSync(temp, DB_FILE);
  },
  async save(_handle, db) { this.write(db); },
  async finish() {}
};

let schemaReady;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      const pool = getPool();
      await pool.query(`CREATE TABLE IF NOT EXISTS app_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
      await pool.query(`CREATE TABLE IF NOT EXISTS user_sessions (
        sid VARCHAR NOT NULL PRIMARY KEY,
        sess JSON NOT NULL,
        expire TIMESTAMP(6) NOT NULL
      )`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_user_sessions_expire ON user_sessions (expire)");
      await pool.query("DELETE FROM user_sessions WHERE expire < NOW()");
    })().catch(error => { schemaReady = undefined; throw error; });
  }
  return schemaReady;
}

const pgBackend = {
  // Write requests run inside a transaction that locks the single state row,
  // so concurrent POSTs (e.g. many students saving preferences) queue up instead
  // of overwriting each other.
  async begin(lock) {
    await ensureSchema();
    if (!lock) return { client: null };
    const client = await getPool().connect();
    try { await client.query("BEGIN"); } catch (error) { client.release(); throw error; }
    return { client };
  },
  async load(handle) {
    const runner = handle.client || getPool();
    const suffix = handle.client ? " FOR UPDATE" : "";
    let result = await runner.query("SELECT data FROM app_state WHERE id = 1" + suffix);
    if (!result.rowCount) {
      await runner.query(
        "INSERT INTO app_state (id, data) VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING",
        [JSON.stringify(freshDb())]
      );
      result = await runner.query("SELECT data FROM app_state WHERE id = 1" + suffix);
    }
    return result.rows[0].data;
  },
  async save(handle, db) {
    const runner = handle.client || getPool();
    await runner.query("UPDATE app_state SET data = $1::jsonb, updated_at = NOW() WHERE id = 1", [JSON.stringify(db)]);
  },
  async finish(handle, ok) {
    if (!handle.client) return;
    try { await handle.client.query(ok ? "COMMIT" : "ROLLBACK"); }
    finally { handle.client.release(); handle.client = null; }
  }
};

const backend = () => (usePostgres() ? pgBackend : fileBackend);

// ---------------------------------------------------------------------------
// Per-request database access
// ---------------------------------------------------------------------------
// attachDb loads the portal state once per request. Route code keeps calling
// readDb(req) / writeDb(db) synchronously; changes are persisted (and, for Postgres,
// committed) just before the response is sent.
async function attachDb(req, res, next) {
  const b = backend();
  const ctx = { handle: null, snapshot: null, dirty: false, done: false };
  try {
    ctx.handle = await b.begin(!["GET", "HEAD", "OPTIONS"].includes(req.method));
    ctx.snapshot = await b.load(ctx.handle);
    if (removeLegacyDemoData(ctx.snapshot)) ctx.dirty = true;
    if (seedDefaultCourses(ctx.snapshot)) ctx.dirty = true;
    if (activateRosterStudents(ctx.snapshot)) ctx.dirty = true;
    if (setStudentSemester(ctx.snapshot)) ctx.dirty = true;
  } catch (error) {
    if (ctx.handle) await b.finish(ctx.handle, false).catch(() => {});
    return next(error);
  }
  req.dbCtx = ctx;

  const originalEnd = res.end;
  res.end = function patchedEnd(...args) {
    res.end = originalEnd;
    if (ctx.done) return originalEnd.apply(res, args);
    ctx.done = true;
    (async () => {
      if (ctx.dirty) await b.save(ctx.handle, ctx.snapshot);
      await b.finish(ctx.handle, true);
    })().then(
      () => originalEnd.apply(res, args),
      error => {
        console.error("Failed to save portal data:", error.message);
        b.finish(ctx.handle, false).catch(() => {});
        res.statusCode = 500;
        res.removeHeader("Location");
        res.removeHeader("Content-Length");
        res.removeHeader("ETag");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        originalEnd.call(res, "Your changes could not be saved. Please go back and try again.");
      }
    );
    return res;
  };
  // Client disconnected before we answered: release the lock without saving.
  res.on("close", () => {
    if (!ctx.done) {
      ctx.done = true;
      b.finish(ctx.handle, false).catch(() => {});
    }
  });
  next();
}

function readDb(req) {
  if (!req || !req.dbCtx) throw new Error("readDb(req) must be called inside a request after attachDb.");
  const db = structuredClone(req.dbCtx.snapshot);
  Object.defineProperty(db, CTX, { value: req.dbCtx, enumerable: false });
  return db;
}
function writeDb(db) {
  const ctx = db && db[CTX];
  if (!ctx) throw new Error("writeDb(db) needs a database object returned by readDb(req).");
  ctx.snapshot = JSON.parse(JSON.stringify(db));
  ctx.dirty = true;
}
function audit(db, actor, action, details) {
  db.audit ||= [];
  db.counters ||= {};
  db.counters.audit ||= 1;
  db.audit.unshift({ id: db.counters.audit++, actor, action, details, at: new Date().toISOString() });
  db.audit = db.audit.slice(0, 1000);
}
module.exports = { attachDb, readDb, writeDb, audit, ensureSchema, usePostgres, DB_FILE };
