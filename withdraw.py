"""Remove a participant's data at their request.

    python withdraw.py P04                      # show what would go; deletes nothing
    python withdraw.py P04 --confirm P04        # actually delete it
    python withdraw.py P04 --confirm P04 --purge-consent
    python withdraw.py --list                   # withdrawals so far

WHY THIS EXISTS
---------------
The consent form tells every participant they may stop at any time. That is
about stopping. It said nothing about data already collected, and there was
no way to remove it - so a participant who finished a session and then
changed their mind had no route at all, and the study had no answer to the
SRC's reasonable question: if someone asks you to delete their data, what
happens, and how do you show that it happened?

WHY IT IS A SCRIPT AND NOT A BUTTON ON THE SITE
-----------------------------------------------
A public endpoint that deletes by participant code would let anyone wipe any
participant's data by guessing P01, P02, P03. Keying it to the signature
hash in the participant's own browser storage would be better, but it still
puts an unauthenticated destructive endpoint on a public site to serve a
study with a handful of participants, and a participant on a different
computer could no longer use it.

The ordinary research route is the right size here: the participant emails
the researcher, the researcher runs this, and the withdrawals table is the
evidence it was done. The participant does not need an account, does not
need the original machine, and cannot be impersonated by someone who can
count.

WHAT IS DELETED AND WHAT IS NOT
-------------------------------
Deleted: every session, and by cascade every feature row, SART trial and
probe response belonging to them.

Kept by default: the consent receipt, with its signature hash cleared. The
hash is derived from their handwriting and is the most identifying thing
stored anywhere; the rest of the receipt is the compliance record showing
they consented on a date to a form version. With a withdrawals row beside
it, the chain an SRC asks to see is complete - consented, collected,
withdrew, deleted - and none of it is a measurement of the person.

--purge-consent removes the receipt too, for a participant who asks for
that. It is not the default, because afterwards the study holds neither
their data nor any record of why it does not.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path


def repo_root() -> Path:
    here = Path(__file__).resolve().parent
    for candidate in (here, *here.parents):
        if (candidate / "web" / "consent" / "consent.json").is_file():
            return candidate
    return here


ROOT = repo_root()
ENV_FILE = ROOT / "web" / ".env.local"
# Same rule the site enforces, so a typo cannot match a real participant by
# accident and cannot be used to aim at something that is not a code.
CODE = re.compile(r"^[A-Z]{1,3}\d{1,4}$")


def connect():
    try:
        import psycopg
    except ImportError:
        sys.exit("psycopg is not installed. Run: python -m pip install \"psycopg[binary]\"")
    if not ENV_FILE.is_file():
        sys.exit(f"No {ENV_FILE}. Run `vercel env pull` inside web/ first.")
    text = ENV_FILE.read_text(encoding="utf-8-sig")
    m = re.search(r'^DATABASE_URL_UNPOOLED="?([^"\n]+)"?', text, re.M)
    if not m:
        sys.exit(f"No DATABASE_URL_UNPOOLED in {ENV_FILE}.")
    return psycopg.connect(m.group(1), autocommit=False)


def survey(cur, code: str) -> dict:
    """What this participant currently has. Counted before anything is touched."""
    cur.execute("SELECT id, finished, task_type, condition, completed, stage "
                "FROM sessions WHERE participant = %s ORDER BY finished", (code,))
    sessions = cur.fetchall()
    ids = [s[0] for s in sessions]
    counts = {"feature_rows": 0, "sart_trials": 0, "probe_responses": 0}
    if ids:
        for table in counts:
            cur.execute(f"SELECT count(*) FROM {table} WHERE session_id = ANY(%s)", (ids,))
            counts[table] = cur.fetchone()[0]
    cur.execute("SELECT form_version, signed_at, signature_hash IS NOT NULL "
                "FROM consent_receipts WHERE participant = %s ORDER BY signed_at", (code,))
    receipts = cur.fetchall()
    cur.execute("SELECT withdrawn_at FROM withdrawals WHERE participant = %s "
                "ORDER BY withdrawn_at", (code,))
    already = cur.fetchall()
    return {"sessions": sessions, "counts": counts, "receipts": receipts, "already": already}


def show(code: str, s: dict) -> None:
    print(f"\nParticipant {code}\n")
    if s["already"]:
        print("  ALREADY WITHDRAWN:")
        for (when,) in s["already"]:
            print(f"    {when:%Y-%m-%d %H:%M} UTC")
        print()
    if not s["sessions"]:
        print("  No sessions.")
    else:
        print(f"  {len(s['sessions'])} session(s):")
        for sid, finished, task, cond, completed, stage in s["sessions"]:
            state = "completed" if completed else f"incomplete ({stage or 'unknown'})"
            print(f"    {finished}  {task:<9} {cond:<11} {state}")
            print(f"      {sid}")
        print()
        for table, n in s["counts"].items():
            print(f"  {n:>7} {table}")
    print()
    if s["receipts"]:
        print(f"  {len(s['receipts'])} consent receipt(s):")
        for version, signed, has_hash in s["receipts"]:
            print(f"    {signed}  {version}  signature hash: "
                  f"{'stored' if has_hash else 'already cleared'}")
    else:
        print("  No consent receipt.")


def main(argv) -> None:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("participant", nargs="?", help="participant code, e.g. P04")
    ap.add_argument("--confirm", metavar="CODE",
                    help="type the code again to actually delete. Without this, "
                         "nothing is written.")
    ap.add_argument("--purge-consent", action="store_true",
                    help="also delete the consent receipt, leaving no record "
                         "that this participant ever took part")
    ap.add_argument("--via", default=None,
                    help="how the request arrived, e.g. 'email 2026-12-06'. "
                         "Do not record the participant's reason: they do not "
                         "have to give one.")
    ap.add_argument("--list", action="store_true", help="list withdrawals so far")
    args = ap.parse_args(argv)

    conn = connect()
    cur = conn.cursor()

    if args.list:
        cur.execute("""SELECT participant, withdrawn_at, sessions_deleted,
                              feature_rows_deleted, trials_deleted, probes_deleted,
                              consent_purged, requested_via
                       FROM withdrawals ORDER BY withdrawn_at""")
        rows = cur.fetchall()
        if not rows:
            print("No withdrawals recorded.")
        else:
            print(f"\n{len(rows)} withdrawal(s):\n")
            for p, when, ns, nf, nt, npr, purged, via in rows:
                print(f"  {when:%Y-%m-%d %H:%M} UTC  {p:<6} "
                      f"{ns} session(s), {nf} feature rows, {nt} trials, {npr} probes"
                      f"{'  [consent purged]' if purged else ''}")
                if via:
                    print(f"      requested via: {via}")
        conn.close()
        return

    if not args.participant:
        ap.error("a participant code is required (or --list)")
    code = args.participant.strip().upper()
    if not CODE.match(code):
        sys.exit(f"{code!r} is not a participant code (letters then digits, e.g. P04).")

    s = survey(cur, code)
    show(code, s)

    if not args.confirm:
        print("\nNothing has been deleted. To go ahead:")
        print(f"    python withdraw.py {code} --confirm {code}")
        print("Add --purge-consent only if they asked for the consent record to go too.")
        conn.close()
        return

    # The code is typed twice on purpose. Deleting the wrong participant is
    # unrecoverable and there is no undo anywhere in this system.
    if args.confirm.strip().upper() != code:
        sys.exit(f"--confirm {args.confirm!r} does not match {code}. Nothing deleted.")

    if not s["sessions"] and not s["receipts"]:
        print("Nothing to delete.")
        conn.close()
        return

    counts = s["counts"]
    ids = [x[0] for x in s["sessions"]]
    try:
        if ids:
            # feature_rows, sart_trials and probe_responses all cascade from
            # sessions, so this one statement takes the lot.
            cur.execute("DELETE FROM sessions WHERE participant = %s", (code,))
        if args.purge_consent:
            cur.execute("DELETE FROM consent_receipts WHERE participant = %s", (code,))
        else:
            cur.execute("UPDATE consent_receipts SET signature_hash = NULL "
                        "WHERE participant = %s", (code,))
        cur.execute("""INSERT INTO withdrawals
                         (participant, requested_via, sessions_deleted,
                          feature_rows_deleted, trials_deleted, probes_deleted,
                          consent_purged)
                       VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                    (code, args.via, len(ids), counts["feature_rows"],
                     counts["sart_trials"], counts["probe_responses"],
                     bool(args.purge_consent)))
        conn.commit()
    except Exception as err:               # noqa: BLE001 - re-raised after rollback
        conn.rollback()
        conn.close()
        raise SystemExit(f"Rolled back, nothing deleted: {err}")

    # Read it back rather than trusting the DELETE: the whole point of this
    # script is being able to say the data is gone.
    after = survey(cur, code)
    conn.close()

    print(f"\nDeleted for {code}:")
    print(f"  {len(ids)} session(s)")
    for table, n in counts.items():
        print(f"  {n} {table}")
    print(f"  consent receipt: {'deleted' if args.purge_consent else 'kept, signature hash cleared'}")
    print("\nVerified afterwards:")
    print(f"  sessions remaining      {len(after['sessions'])}")
    print(f"  feature rows remaining  {after['counts']['feature_rows']}")
    print(f"  receipts remaining      {len(after['receipts'])}"
          + ("" if args.purge_consent
             else f" (signature hash stored: "
                  f"{sum(1 for r in after['receipts'] if r[2])})"))
    print("\nA withdrawal record was written. `python withdraw.py --list` shows it.")
    print("Exports already downloaded to study/ are NOT touched - delete those by hand.")


if __name__ == "__main__":
    main(sys.argv[1:])
