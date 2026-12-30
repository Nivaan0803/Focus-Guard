"""Checks for cued_test.py, on made-up data only. Run: python test_cued_test.py"""
import csv
import io
import tempfile
from pathlib import Path

import cued_test as c

OK = {"calibrated": 1, "face_visible": 1, "head_pitch": 0, "head_yaw": 0,
      "iris_delta": 0, "eye_openness": 1, "phone_present": 0}


def write(folder, name, trials, person="C01"):
    """trials: [(trial, cue, expected, [feature changes, one dict per row])]"""
    with open(Path(folder) / name, "w", newline="", encoding="utf-8") as handle:
        out = csv.DictWriter(handle, ["participant", "trial", "cue", "expected", "elapsed", *c.FEATURES])
        out.writeheader()
        for trial, cue, expected, changes in trials:
            for change in changes:
                out.writerow({"participant": person, "trial": trial, "cue": cue,
                              "expected": expected, "elapsed": 5, **OK, **change})


def read(trials, **files):
    c.TRIALS_PER_PERSON = len(trials)
    with tempfile.TemporaryDirectory() as tmp:
        write(tmp, "cued_C01.csv", trials)
        for name, more in files.items():
            write(tmp, f"cued_C01 {name}.csv", more)
        return c.shares(tmp)


def share(*changes):
    return read([(1, "read", "focused", list(changes))])[("C01", 1)][2]


# Each rule flags; values exactly on a limit do not; the sign does not matter.
for flagged in ({"phone_present": 1}, {"face_visible": 0}, {"head_pitch": -18.1},
                {"head_yaw": 22.1}, {"iris_delta": -0.19}):
    assert share(flagged) == 1, flagged
assert share({"head_pitch": 18, "head_yaw": -22, "iris_delta": 0.18}) == 0
assert share({"calibrated": 0, "face_visible": 0}) == 0
assert share({"calibrated": 0, "phone_present": 1}) == 1

# The share is per trial, and the pre-fixed thresholds include the boundary.
assert c.THRESHOLDS == (0.5, 0.1)
assert share({"phone_present": 1}, {}) == 0.5
assert share({"phone_present": 1}, *[{}] * 9) == 0.1

# An identical re-download counts once; two different files for one code stop the run.
first = [(1, "read", "focused", [{}])]
assert len(read(first, **{"(1)": first})) == 1
try:
    read(first, **{"(1)": [(1, "leave", "distracted", [{"face_visible": 0}])]})
    raise AssertionError("conflicting files were accepted")
except SystemExit:
    pass

# Reaction time is dropped, and an incomplete session is left out.
assert read([(1, "read", "focused", [{"elapsed": 1, "face_visible": 0}, {}])])[("C01", 1)][2] == 0
with tempfile.TemporaryDirectory() as tmp:
    write(tmp, "cued_C01.csv", first)
    c.TRIALS_PER_PERSON = 10
    assert c.shares(tmp) == {}

# The download sends the token, never asks for names, and saves the bytes as sent.
asked = []
c.read_token = lambda path: "made-up"
c.urllib.request.urlopen = lambda req, timeout: asked.append(req) or io.BytesIO(b"a,b\r\n")
with tempfile.TemporaryDirectory() as tmp:
    c.fetch(tmp)
    assert (Path(tmp) / "cued_server.csv").read_bytes() == b"a,b\r\n"
assert asked[0].full_url == c.DEFAULT_BASE + "/api/cued"
assert asked[0].get_header("Authorization") == "Bearer made-up"

print("cued_test: all checks passed")
