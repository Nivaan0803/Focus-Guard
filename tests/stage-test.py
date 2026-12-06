"""Can a lost participant now be told apart from one who never started?

Four people signed consent and produced no session row, and afterwards all
four possible causes looked identical from the server. This drives the
DEPLOYED /api/submit through each one and checks the database can tell them
apart, then deletes everything it wrote.
"""
import json, re, sys, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(r"C:\Users\prita\PycharmProjects\PythonProject3\Focus-Guard")
BASE = "https://focus-guard-study.vercel.app"
env = (ROOT / "web" / ".env.local").read_text(encoding="utf-8-sig")
DB = re.search(r'^DATABASE_URL_UNPOOLED="?([^"\n]+)"?', env, re.M).group(1)

PASS = FAIL = 0
def t(name, ok, got=None, want=None):
    global PASS, FAIL
    if ok: PASS += 1
    else:
        FAIL += 1
        print(f"  FAIL {name}  got={got!r} want={want!r}")

def post(p):
    req = urllib.request.Request(f"{BASE}/api/submit", method="POST",
        data=json.dumps(p).encode(), headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")

def db(q, a=()):
    import psycopg
    with psycopg.connect(DB, autocommit=True) as c, c.cursor() as cur:
        cur.execute(q, a)
        return cur.fetchall() if cur.description else None

def study(rating=""):
    return {"finished": "2026-12-01 23:00", "participant": "ZZ998",
            "condition": "label_only", "minutes": "30", "attempted": "", "correct": "",
            "accuracy": "", "correct_per_min": "", "seconds_away": "0",
            "times_left": 0, "self_rating": rating}

def payload(sid, phase, stage, detail=None, rows=None, offset=0, rating=""):
    p = {"id": sid, "kind": "session", "phase": phase, "seq_offset": offset,
         "participant": "ZZ998", "condition": "label_only", "task_type": "ownwork",
         "task_version": "ownwork-1.0", "work_category": "homework",
         "wall_seconds": 60, "probe_seconds": 0, "study": study(rating),
         "features": rows or [], "probes": [], "trials": [], "meta": {"source": "test"}}
    if stage: p["stage"] = stage
    if detail: p["stage_detail"] = detail
    return p

def feature(i):
    return {"elapsed": float(i), "task_tab_active": 0, "tab_switches_per_min": 0,
            "time_on_current_tab": i, "keyboard_inactivity": i, "mouse_inactivity": i,
            "calibrated": 1, "face_visible": 1, "head_pitch": 1.0, "head_yaw": 2.0,
            "iris_delta": 0.01, "eye_openness": 1, "phone_present": 0, "label": "task"}

def clean():
    for s in SIDS:
        db("DELETE FROM feature_rows WHERE session_id=%s", (s,))
        db("DELETE FROM probe_responses WHERE session_id=%s", (s,))
        db("DELETE FROM sessions WHERE id=%s", (s,))

SIDS = [f"ZZ998-label_only-{k}" for k in ("quit-at-setup", "camera-blocked",
                                          "quit-mid-task", "finished", "out-of-order")]
clean()
print(f"driving {BASE}/api/submit\n")

# --- 1. reached setup, then closed the tab ---
sid = SIDS[0]
code, body = post(payload(sid, "progress", "setup"))
row = db("SELECT stage, stage_detail, completed FROM sessions WHERE id=%s", (sid,))
print(f"  quit at setup   -> {code} stage={body.get('stage')}")
t("setup is recorded at all", len(row) == 1, row, "1 row")
t("setup: stage is 'setup'", row[0][0] == "setup", row[0][0], "setup")
t("setup: not completed", row[0][2] is False, row[0][2], False)

# --- 2. THE ONE THAT USED TO VANISH: camera blocked ---
sid = SIDS[1]
post(payload(sid, "progress", "setup"))
code, body = post(payload(sid, "progress", "camera_failed", "NotAllowedError"))
row = db("SELECT stage, stage_detail FROM sessions WHERE id=%s", (sid,))[0]
print(f"  camera blocked  -> {code} stage={row[0]} detail={row[1]}")
t("camera failure is recorded", row[0] == "camera_failed", row[0], "camera_failed")
t("camera failure says why", row[1] == "NotAllowedError", row[1], "NotAllowedError")

# A device name must never reach the table.
sid2 = sid + "-leak"
SIDS.append(sid2)
post(payload(sid2, "progress", "camera_failed",
             "Could not start video source: Integrated Webcam (04f2:b6d9)"))
leak = db("SELECT stage_detail FROM sessions WHERE id=%s", (sid2,))[0][0]
print(f"  device name     -> stored as {leak!r}")
t("an unrecognised detail is not passed through", leak == "other", leak, "other")
t("no hardware identifier is stored", "04f2" not in (leak or ""), leak, "no device id")

# --- 3. started the task and quit partway ---
sid = SIDS[2]
post(payload(sid, "progress", "setup"))
post(payload(sid, "progress", "calibrating"))
post(payload(sid, "progress", "running", rows=[feature(i) for i in range(20)]))
row = db("SELECT stage, completed FROM sessions WHERE id=%s", (sid,))[0]
n = db("SELECT count(*) FROM feature_rows WHERE session_id=%s", (sid,))[0][0]
print(f"  quit mid-task   -> stage={row[0]} completed={row[1]} rows={n}")
t("mid-task quit: stage is 'running'", row[0] == "running", row[0], "running")
t("mid-task quit: not completed", row[1] is False, row[1], False)
t("mid-task quit: keeps its rows", n == 20, n, 20)

# --- 4. finished properly ---
sid = SIDS[3]
post(payload(sid, "progress", "running", rows=[feature(i) for i in range(10)]))
post(payload(sid, "final", None, rows=[feature(i) for i in range(10, 15)],
             offset=10, rating=7))
row = db("SELECT stage, completed, self_rating FROM sessions WHERE id=%s", (sid,))[0]
print(f"  finished        -> stage={row[0]} completed={row[1]} rating={row[2]}")
t("a final post is 'done' whatever it claims", row[0] == "done", row[0], "done")
t("finished: completed", row[1] is True, row[1], True)
t("finished: rating stored", row[2] == 7, row[2], 7)

# --- 5. a stale post arriving after the final one must not rewind it ---
sid = SIDS[4]
post(payload(sid, "progress", "running"))
post(payload(sid, "final", None, rating=9))
post(payload(sid, "progress", "calibrating"))       # the late retry
row = db("SELECT stage, completed, self_rating FROM sessions WHERE id=%s", (sid,))[0]
print(f"  late retry      -> stage={row[0]} completed={row[1]} rating={row[2]}")
t("a late post cannot rewind the stage", row[0] == "done", row[0], "done")
t("a late post cannot un-finish it", row[1] is True, row[1], True)
t("a late post cannot blank the rating", row[2] == 9, row[2], 9)

# --- 6. all four causes are now distinguishable ---
seen = dict(db("""SELECT stage, count(*) FROM sessions
                  WHERE participant='ZZ998' GROUP BY stage"""))
print(f"\n  stages in the table: {seen}")
t("four distinct outcomes recorded", len(seen) >= 4, seen, ">=4 distinct stages")

clean()
left = db("SELECT count(*) FROM sessions WHERE participant='ZZ998'")[0][0]
t("test data cleaned up", left == 0, left, 0)

print()
print(f"STAGE TRACKING: all {PASS} checks pass" if FAIL == 0
      else f"STAGE TRACKING: {FAIL} FAILED, {PASS} passed")
sys.exit(0 if FAIL == 0 else 1)
