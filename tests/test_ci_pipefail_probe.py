"""Temporary probe: proves the CI job turns red on a failing test.

This file is deleted again in the next commit. It exists only so the proof is
empirical rather than argued: with `set -o pipefail` on the pytest step, this
deliberate failure must fail the Backend tests job. Before that fix the step's
status came from `tee`, so a red suite still reported green.
"""


def test_deliberate_failure_probe():
    assert False, "deliberate probe failure: the Backend tests job must go red"
