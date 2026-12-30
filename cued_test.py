"""What can the camera see? Scores the cued test (web/cued.html).

python cued_test.py --fetch   downloads the uploaded results (no names) and scores them
python cued_test.py           scores the cued_*.csv files already in study/cued/

Fixed before any cued data existed:
  * The built-in camera and phone rules, unchanged.
  * A trial is "flagged" when at least 50% of its rows are (the current rule).
    A 10% threshold, proposed from the thought-probe data, is reported beside it.
  * The first 3 seconds of each trial are dropped, to allow for reacting.
  * Only complete sessions (10 trials) count.
These behaviours are acted, so this is not evidence about real lapses.
"""
import csv
import sys
import urllib.error
import urllib.request
from pathlib import Path

from distraction_model import DISTRACTED, HeuristicTree
from fetch_study_data import DEFAULT_BASE, ENV_FILE, read_token

FOLDER = Path(__file__).resolve().parent / "study" / "cued"
FEATURES = ("calibrated", "face_visible", "head_pitch", "head_yaw",
            "iris_delta", "eye_openness", "phone_present")
THRESHOLDS = (0.5, 0.1)
SKIP_SECONDS = 3.0
TRIALS_PER_PERSON = 10


def fetch(folder=FOLDER):
    """Save the server's CSV (codes only). Never asks for ?people=1, which has names."""
    request = urllib.request.Request(
        f"{DEFAULT_BASE}/api/cued",
        headers={"Authorization": f"Bearer {read_token(ENV_FILE)}"})
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            body = response.read()
    except urllib.error.HTTPError as err:
        sys.exit(f"Download failed: HTTP {err.code} {err.reason}")
    except urllib.error.URLError as err:
        sys.exit(f"Download failed: could not reach {DEFAULT_BASE} ({err.reason})")
    Path(folder).mkdir(parents=True, exist_ok=True)
    path = Path(folder) / "cued_server.csv"
    path.write_bytes(body)
    print(f"Saved {path}")


def shares(folder):
    """{(person, trial): (cue, expected, share of rows the rules flag)}"""
    rules = HeuristicTree(signals={"phone", "camera"})
    trials, people = {}, {}
    for path in sorted(Path(folder).glob("cued_*.csv")):
        with open(path, newline="", encoding="utf-8") as handle:
            rows = list(csv.DictReader(handle))
        for person in {r["participant"] for r in rows}:
            mine = [r for r in rows if r["participant"] == person]
            if people.setdefault(person, mine) != mine:
                sys.exit(f"Two different files for {person}: keep one ({path.name})")
    for person, rows in people.items():
        done = len({r["trial"] for r in rows})
        if done != TRIALS_PER_PERSON:
            print(f"Left out {person}: {done} of {TRIALS_PER_PERSON} trials")
            continue
        for row in rows:
            if float(row["elapsed"]) < SKIP_SECONDS:
                continue
            flagged = rules.predict({n: float(row[n]) for n in FEATURES})[0] == DISTRACTED
            key = (person, int(row["trial"]))
            trials.setdefault(key, (row["cue"], row["expected"], []))[2].append(flagged)
    return {k: (cue, exp, sum(f) / len(f)) for k, (cue, exp, f) in trials.items()}


def main(folder=FOLDER):
    trials = shares(folder)
    if not trials:
        sys.exit(f"No cued_*.csv files in {folder}")
    print(f"{len({p for p, _ in trials})} people, {len(trials)} trials\n")
    print(f"{'cue':<8}{'should flag':<13}" + "".join(f"{f'flagged at {t:.0%}':>18}" for t in THRESHOLDS))
    for cue in sorted({c for c, _, _ in trials.values()}):
        mine = [(exp, s) for c, exp, s in trials.values() if c == cue]
        cells = "".join(f"{f'{sum(s >= t for _, s in mine)}/{len(mine)}':>18}" for t in THRESHOLDS)
        print(f"{cue:<8}{'yes' if mine[0][0] == 'distracted' else 'no':<13}{cells}")


if __name__ == "__main__":
    if "--fetch" in sys.argv[1:]:
        fetch()
    main()
