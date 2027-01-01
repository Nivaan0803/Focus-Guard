"""Checks the self-test scorer on made-up rows (temporary folder only)."""
import csv
import tempfile
import unittest
from pathlib import Path

import selftest

BASE = {"condition": "normal", "calibrated": 1, "face_visible": 1, "head_pitch": 0, "head_yaw": 0,
        "iris_delta": 0, "eye_openness": 1, "phone_present": 0, "phone_score": 0, "phone_y": 1,
        "light_mean": 120, "light_white": 0}


def turn(number, cue, expected, **changes):
    return [{**BASE, **changes, "trial": number, "cue": cue, "expected": expected,
             "elapsed": i / 10, "time": number * 100 + i / 10} for i in range(150)]


class SelfTestScoring(unittest.TestCase):
    def results(self, *turns):
        with tempfile.TemporaryDirectory() as tmp:
            downloads, folder = Path(tmp) / "downloads", Path(tmp) / "kept"
            downloads.mkdir()
            rows = [r for t in turns for r in t]
            for name in ("selftest_normal_1.csv", "selftest_normal_1 (1).csv"):
                with open(downloads / name, "w", newline="", encoding="utf-8") as handle:
                    writer = csv.DictWriter(handle, list(rows[0]))
                    writer.writeheader()
                    writer.writerows(rows)
            selftest.collect(downloads, folder)
            self.assertTrue((downloads / "selftest_normal_1.csv").exists())
            return selftest.score(selftest.load(folder))

    def test_writing_is_where_the_two_differ(self):
        got = self.results(turn(1, "read", "focused"),
                           turn(2, "notes", "focused", head_pitch=-30),
                           turn(3, "talk", "distracted", head_yaw=40))
        self.assertEqual(len(got), 3)    # the second download is not counted twice
        self.assertEqual([r[selftest.OLD] for r in got], [False, True, True])
        self.assertEqual([r[selftest.NEW] for r in got], [False, False, True])
        self.assertEqual(selftest.balanced(got, selftest.NEW), 1.0)
        self.assertEqual(selftest.balanced(got, selftest.OLD), 0.75)

    def test_darkness_is_unanswered_not_flagged(self):
        got = self.results(turn(1, "leave", "distracted", face_visible=0, light_mean=10))
        self.assertTrue(got[0][selftest.OLD])
        self.assertIsNone(got[0][selftest.NEW])
        self.assertEqual(selftest.right(got, selftest.NEW), (0, 0))

    def test_phone_held_up_is_flagged_by_both(self):
        got = self.results(turn(1, "phone", "distracted", phone_present=1, phone_score=0.8, phone_y=0.4))
        self.assertTrue(got[0][selftest.OLD])
        self.assertTrue(got[0][selftest.NEW])


if __name__ == "__main__":
    unittest.main()
