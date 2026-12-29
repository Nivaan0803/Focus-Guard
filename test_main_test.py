"""Checks for main_test.py, on made-up data only. Run: python test_main_test.py"""
import tempfile
from pathlib import Path

import main_test as m


def scores(**options):
    with tempfile.TemporaryDirectory() as tmp:
        m.make_up(Path(tmp), **options)
        records, _ = m.run(m.load(tmp, ()))
    return {name: m.balanced_accuracy(records, name) for name in m.NAMES}, records


def row(elapsed, label):
    return {"elapsed": str(elapsed), "label": label}


# A planted signal is found, and "always on task" is exactly a coin flip.
found, records = scores(signal=True)
assert found[m.TREE] > 0.9 and found[m.RULES] > 0.9, found
assert found[m.ALWAYS] == 0.5
assert len(records) == 7 * 12, "one record per probe, not per row"

# With nothing to find, neither guesser may look clever. Averaged over seeds.
empty = [scores(signal=False, seed=s)[0] for s in range(5)]
for name in (m.TREE, m.RULES):
    mean = sum(e[name] for e in empty) / len(empty)
    assert 0.4 < mean < 0.6, (name, mean)

# The held-out person is never in their own training set.
seen, real_train = [], m.train
m.train = lambda people: seen.append(set(people)) or real_train(people)
scores(people=3)
m.train = real_train
assert seen == [{"FAKE2", "FAKE3"}, {"FAKE1", "FAKE3"}, {"FAKE1", "FAKE2"}], seen

# Windows split on a time gap, a new session (time goes back) and a new label.
rows = [row(100, "focused"), row(101, "focused"), row(300, "focused"),
        row(50, "focused"), row(51, "distracted"), row(52, "task")]
assert [len(w) for _, w in m.split_windows(rows)] == [2, 1, 1, 1]

# Only one kind of answer: no score rather than a flattering one.
assert m.balanced_accuracy([{"true": "focused", m.TREE: "focused"}], m.TREE) is None

print("main_test: all checks passed")
