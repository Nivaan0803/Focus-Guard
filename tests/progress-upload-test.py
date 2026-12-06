"""Does an abandoned session keep the data it already sent?

Three participants signed consent between 2026-11-28 and 2026-11-30 and
produced no session row between them, because results only uploaded after
the self-rating. This drives the DEPLOYED /api/submit through the cases that
matter, against the real database, then deletes everything it wrote.

Run from the repo root:  python <this file>
"""
import json, re, sys, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(r"C:\Users\prita\PycharmProjects\PythonProject3\Focus-Guard")
BASE = "https://focus-guard-study.vercel.app"
# Participant codes must match /^[A-Z]{1,3}\d{1,4}$/, so the marker
# has to look like a real code. Everything it writes is deleted below.
SID = "ZZ999-label_only-progress-harness"

env = (ROOT / "web" / ".env.local").read_text(encoding="utf-8-sig")
DB = re.search(r'^DATABASE_URL_UNPOOLED="?([^"\n]+)"?', env, re.M).group(1)

PASS = FAIL = 0
def t(name, ok, got=None, want=None):
    global PASS, FAIL
    if ok:
        PASS += 1
    else:
        FAIL += 1
        print(f"  FAIL {name}  got={got!r} want={want!r}")

def post(payload):
    req = urllib.request.Request(
        f"{BASE}/api/submit", method="POST",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")

def feature(i):
    return {"elapsed": round(i * 1.0, 4), "task_tab_active": 0, "tab_switches_per_min": 0,
            "time_on_current_tab": i, "keyboard_inactivity": i, "mouse_inactivity": i,
            "calibrated": 1, "face_visible": 1, "head_pitch": 1.0, "head_yaw": 2.0,
            "iris_delta": 0.01, "eye_openness": 1, "phone_present": 0, "label": "task"}

def study(rating=""):
    return {"finished": "2026-12-01 23:00", "participant": "ZZ999",
            "condition": "label_only", "minutes": "15", "attempted": "", "correct": "",
            "accuracy": "", "correct_per_min": "", "seconds_away": "120.0",
            "times_left": 3, "self_rating": rating}

def base(phase, offset, rows, **kw):
    p = {"id": SID, "kind": "session", "phase": phase, "seq_offset": offset,
         "participant": "ZZ999", "condition": "label_only",
         "task_type": "ownwork", "task_version": "ownwork-1.0",
         "work_category": "homework", "wall_seconds": 900, "probe_seconds": 0,
         "study": study(), "features": rows, "probes": [], "trials": [],
         "meta": {"source": "test"}}
    p.update(kw)
    return p

def db(q, args=()):
    import psycopg
    with psycopg.connect(DB, autocommit=True) as c, c.cursor() as cur:
        cur.execute(q, args)
        return cur.fetchall() if cur.description else None

def cleanup():
    db("DELETE FROM feature_rows WHERE session_id = %s", (SID,))
    db("DELETE FROM probe_responses WHERE session_id = %s", (SID,))
    db("DELETE FROM sessions WHERE id = %s", (SID,))

cleanup()
print(f"driving {BASE}/api/submit  (session {SID})\n")

# --- 1. first progress post from a running session ---
code, body = post(base("progress", 0, [feature(i) for i in range(5)]))
print("  progress #1 ->", code, body)
t("progress accepted", code == 200 and body.get("ok"), (code, body), 200)
t("progress reports its phase", body.get("phase") == "progress", body.get("phase"), "progress")
t("progress hands back the next offset", body.get("seqNext") == 5, body.get("seqNext"), 5)
row = db("SELECT completed, self_rating, seconds_away FROM sessions WHERE id=%s", (SID,))
t("session row exists mid-session", len(row) == 1, row, "1 row")
t("and is marked NOT completed", row[0][0] is False, row[0][0], False)
t("no self-rating yet", row[0][1] is None, row[0][1], None)
t("but seconds_away is already stored", float(row[0][2]) == 120.0, row[0][2], 120.0)
n = db("SELECT count(*) FROM feature_rows WHERE session_id=%s", (SID,))[0][0]
t("5 feature rows stored", n == 5, n, 5)

# --- 2. THE CASE THAT MATTERS: a retry of a post that already landed ---
code, body = post(base("progress", 0, [feature(i) for i in range(5)]))
n = db("SELECT count(*) FROM feature_rows WHERE session_id=%s", (SID,))[0][0]
print(f"  retry of the same post -> {code}, rows now {n}")
t("a retried progress post does not duplicate rows", n == 5, n, 5)

# --- 3. second progress post continues the sequence ---
post(base("progress", 5, [feature(i) for i in range(5, 12)]))
n = db("SELECT count(*) FROM feature_rows WHERE session_id=%s", (SID,))[0][0]
seqs = [r[0] for r in db("SELECT seq FROM feature_rows WHERE session_id=%s ORDER BY seq", (SID,))]
t("12 rows after the second post", n == 12, n, 12)
t("sequence is 0..11 with no gaps", seqs == list(range(12)), seqs, "0..11")

# --- 4. the session is abandoned here. Is the data usable? ---
row = db("SELECT completed, minutes FROM sessions WHERE id=%s", (SID,))[0]
print(f"\n  ** abandoned at this point: completed={row[0]}, 12 rows retained **")
t("an abandoned session keeps its rows", n == 12, n, 12)
t("and is distinguishable from a finished one", row[0] is False, row[0], False)

# --- 5. now it finishes after all ---
code, body = post(base("final", 12, [feature(i) for i in range(12, 15)],
                       study=study(rating=7)))
print("\n  final ->", code, body)
row = db("""SELECT completed, self_rating, last_progress_at IS NOT NULL
            FROM sessions WHERE id=%s""", (SID,))[0]
n = db("SELECT count(*) FROM feature_rows WHERE session_id=%s", (SID,))[0][0]
t("final marks it completed", row[0] is True, row[0], True)
t("final fills in the self-rating", row[1] == 7, row[1], 7)
t("last_progress_at is set", row[2] is True, row[2], True)
t("15 rows in total, none duplicated", n == 15, n, 15)

# --- 6. A STALE PROGRESS POST ARRIVING AFTER THE FINAL ONE.
# It timed out earlier and the browser retried it late. It must not blank
# the aggregates or mark a finished session abandoned. ---
code, body = post(base("progress", 5, [feature(i) for i in range(5, 12)]))
row = db("SELECT completed, self_rating FROM sessions WHERE id=%s", (SID,))[0]
print(f"  stale progress after final -> {code}; completed={row[0]} rating={row[1]}")
t("stale progress cannot un-finish the session", row[0] is True, row[0], True)
t("stale progress cannot blank the self-rating", row[1] == 7, row[1], 7)
n = db("SELECT count(*) FROM feature_rows WHERE session_id=%s", (SID,))[0][0]
t("stale progress adds no duplicate rows", n == 15, n, 15)

# --- 7. a legacy payload with no phase and no seq_offset still works ---
OLD = SID + "-legacy"
db("DELETE FROM feature_rows WHERE session_id=%s", (OLD,))
db("DELETE FROM sessions WHERE id=%s", (OLD,))
legacy = base("final", 0, [feature(i) for i in range(3)], study=study(rating=5))
legacy.pop("phase"); legacy.pop("seq_offset"); legacy["id"] = OLD
code, body = post(legacy)
row = db("SELECT completed, self_rating FROM sessions WHERE id=%s", (OLD,))
print("  legacy payload (no phase) ->", code, body.get("phase"))
t("legacy payload accepted", code == 200, code, 200)
t("legacy payload treated as final", row and row[0][0] is True, row, "completed")
t("legacy payload keeps its rating", row and row[0][1] == 5, row, 5)
db("DELETE FROM feature_rows WHERE session_id=%s", (OLD,))
db("DELETE FROM sessions WHERE id=%s", (OLD,))

cleanup()
left = db("SELECT count(*) FROM sessions WHERE participant='ZZ999'")[0][0]
t("test data cleaned up", left == 0, left, 0)

print()
print(f"PROGRESS UPLOAD: all {PASS} checks pass" if FAIL == 0
      else f"PROGRESS UPLOAD: {FAIL} FAILED, {PASS} passed")
sys.exit(0 if FAIL == 0 else 1)
