/* /api/cued against an in-memory fake database. No network. The fake mimics
 * the queries' effects, so it does not prove the SQL is valid Postgres. */
import { readFileSync } from "fs";

const people = [], runs = [], signed = [];
let steal = false;          // simulate another request taking the next number

const db = {
  async query(text, p = []) {
    if (text.startsWith("CREATE TABLE")) return { rows: [] };
    if (text.startsWith("INSERT INTO cued_consent")) {
      const [session, method, adult, parent_name] = p;
      if (!signed.some((c) => c.session === session)) {
        signed.push({ session, method, adult, parent_name, agreed_at: new Date() });
      }
      return { rows: [] };
    }
    if (text.startsWith("SELECT n FROM cued_runs")) {
      return { rows: runs.filter((r) => r.session === p[0]).map((r) => ({ n: r.n })) };
    }
    if (text.startsWith("UPDATE cued_runs")) {
      const [session, json, complete, count] = p;
      const run = runs.find((r) => r.session === session);
      if (run.rows.length < count) Object.assign(run, { rows: JSON.parse(json), complete });
      return { rows: [] };
    }
    if (text.startsWith("WITH found")) {
      const [key, name, session, complete, json] = p;
      let who = people.find((x) => x.name_key === key);
      if (!who) {
        const n = Math.max(0, ...people.map((x) => x.n)) + 1;
        if (steal) {
          steal = false;
          people.push({ n, name_key: "rival", name: "Rival" });
          runs.push({ id: runs.length + 1, session: "rival", n, complete: false,
                      rows: [], created_at: new Date() });
          return { rows: [] };
        }
        people.push(who = { n, name_key: key, name });
      }
      if (!runs.some((r) => r.session === session)) {
        runs.push({ id: runs.length + 1, session, n: who.n, complete,
                    rows: JSON.parse(json), created_at: new Date() });
      }
      return { rows: [] };
    }
    if (text.startsWith("SELECT p.n")) {
      return { rows: [...people].sort((a, b) => a.n - b.n).map((x) => {
        const mine = runs.filter((r) => r.n === x.n);
        const c = signed.find((s) => mine.some((r) => r.session === s.session));
        return { n: x.n, name: x.name, first_run_at: mine[0].created_at, runs: mine.length,
                 consent: c?.method, adult: c?.adult, parent_name: c?.parent_name,
                 signed_at: c?.agreed_at };
      }) };
    }
    if (text.startsWith("SELECT DISTINCT ON")) {
      const first = new Map();
      const rank = (a, b) => (b.complete - a.complete)
        || (a.complete ? 0 : b.rows.length - a.rows.length) || a.id - b.id;
      for (const r of [...runs].sort(rank)) if (!first.has(r.n)) first.set(r.n, r);
      return { rows: [...first.values()].sort((a, b) => a.n - b.n) };
    }
    throw new Error("unexpected query: " + text);
  },
};

// Load the real handler with the database import swapped for the fake.
const api = new URL("../web/api/", import.meta.url);
const data = (code) => "data:text/javascript;base64," + Buffer.from(code).toString("base64");
const dbSource = readFileSync(new URL("_db.js", api), "utf8")
  .replace(/export async function sql\(\) \{[\s\S]*?\n\}/,
           "export async function sql() { return globalThis.fakeDb; }");
globalThis.fakeDb = db;
process.env.DATABASE_URL = "fake";
process.env.EXPORT_TOKEN = "test-token";
const { default: handler } = await import(data(
  readFileSync(new URL("cued.js", api), "utf8").replace('"./_db.js"', JSON.stringify(data(dbSource)))));

async function call(method, { body, query = {}, token } = {}) {
  const out = {};
  const res = {
    setHeader() {},
    status(s) { out.status = s; return this; },
    json(j) { out.body = j; return this; },
    send(t) { out.body = t; return this; },
  };
  await handler({ method, body, query,
                  headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
  return out;
}

let checks = 0, failed = 0;
function check(label, ok) {
  checks++;
  if (!ok) { failed++; console.log("FAIL", label); }
}

const row = (trial, extra = {}) => ({
  trial, cue: "read", expected: "focused", elapsed: 1.5, calibrated: 1, face_visible: 1,
  head_pitch: -2, head_yaw: 3, iris_delta: 0.1, eye_openness: 0.3,
  phone_present: 0, phone_score: 0, ...extra,
});
const full = (extra) => Array.from({ length: 10 }, (_, i) => row(i + 1, extra));
const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const post = (name, i, rows = full()) =>
  call("POST", { body: { name, session: uuid(i), rows, consent: { paper: true } } });

check("first code", (await post("Ada Lovelace", 1, [row(1)])).body.code === "C01");
check("second code", (await post("=Alan, Turing", 2)).body.code === "C02");
check("same name", (await post("  ada   LOVE lace ", 3, full({ elapsed: 3 }))).body.code === "C01");
await post("Ada Lovelace", 4, full({ elapsed: 4 }));
check("idempotent", (await post("Ada Lovelace", 3)).body.code === "C01" && runs.length === 4);

steal = true;
check("lost race retries", (await post("Grace Hopper", 5)).body.code === "C04");

const bad = [
  { name: "A" }, { name: "x".repeat(61) }, { name: 5 }, { session: "nope" },
  { rows: [] }, { rows: Array(3001).fill(row(1)) }, { rows: [row(1, { cue: "nap" })] },
  { rows: [row(1, { head_yaw: null })] }, { rows: [row(1, { head_yaw: Infinity })] },
  { rows: [row(1, { expected: "Ada" })] }, { rows: [row(11)] },
  { consent: null }, { consent: { paper: false } }, { consent: { paper: false, adult: false } },
  { consent: { paper: false, adult: false, parent: "" } },
];
for (const patch of bad) {
  const r = await call("POST", { body: { name: "Bob Bee", session: uuid(9), rows: full(), consent: { paper: true },
                                           ...patch } });
  check("rejects " + JSON.stringify(patch).slice(0, 60), r.status === 400);
}
check("nothing stored for bad input", runs.length === 6);

check("no token", (await call("GET")).status === 401);
check("wrong token", (await call("GET", { token: "nope" })).status === 401);

const csv = (await call("GET", { token: "test-token" })).body.trim().split("\r\n");
check("header", csv[0] === "participant,trial,cue,expected,elapsed,calibrated,face_visible,"
  + "head_pitch,head_yaw,iris_delta,eye_openness,phone_present,phone_score");
check("first complete run only", csv.filter((l) => l.startsWith("C01,")).length === 10
  && csv.filter((l) => l.startsWith("C01,")).every((l) => l.split(",")[4] === "3"));
await post("Quit Early", 7, [row(1)]);
await post("Quit Early", 7, [row(1), row(2)]);
await post("Quit Early", 7, [row(1)]);
const later = (await call("GET", { token: "test-token" })).body;
check("quitter kept, longest save wins", later.split("\r\n").filter((l) => l.startsWith("C05,")).length === 2);
check("no names", !/Ada|Turing|Grace/i.test(csv.join()));

const list = (await call("GET", { token: "test-token", query: { people: "1" } })).body;
check("people header", list.startsWith("code,name,first_run_at,runs,consent,adult,parent_name,signed_at\r\n"));
check("people runs", /C01,Ada Lovelace,[^,]+,3,paper,,,/.test(list));
check("formula guarded", list.includes(`C02,"'=Alan, Turing",`));

await call("POST", { body: { name: "Kid One", session: uuid(20), rows: [row(1)],
  consent: { paper: false, adult: false, parent: "Pat  Parent" } } });
const after = (await call("GET", { token: "test-token", query: { people: "1" } })).body;
check("parent recorded", /Kid One,[^,]+,1,screen,false,Pat Parent,/.test(after));

console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
