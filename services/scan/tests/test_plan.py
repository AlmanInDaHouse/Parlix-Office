"""The draft: on the grid, with its rooms, and valid for whoever opens it in the editor."""

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from invented import PLAN, boxes
from test_walls import FURNITURE, scan

from office_scan.accuracy import compare, true_lines
from office_scan.contracts import CONTRACTS_DIR, problems
from office_scan.plan import biggest, connected, draft, on_grid, phase, rectangles
from office_scan.walls import Wall, find


@pytest.fixture(scope="module")
def drawn() -> dict[str, Any]:
    evidence, path = scan(boxes(PLAN) + FURNITURE)
    plan, _, _ = draft(find(evidence, path), evidence, path, "Oficina inventada")
    return plan


def test_it_is_a_valid_plan(drawn: dict[str, Any]) -> None:
    assert problems("office-plan", drawn) == []


@pytest.mark.skipif(not shutil.which("node"), reason="hace falta Node para leer el contrato")
def test_it_also_keeps_the_rules_that_the_schema_cannot_say(
    drawn: dict[str, Any], tmp_path: Path
) -> None:
    file = tmp_path / "planta.json"
    file.write_text(json.dumps(drawn), "utf-8")
    contracts = (CONTRACTS_DIR / "src" / "index.ts").as_uri()
    code = f"""
import {{ readFileSync }} from 'node:fs'
import {{ OfficePlan }} from '{contracts}'
OfficePlan.parse(JSON.parse(readFileSync({json.dumps(str(file))}, 'utf8')))
"""
    order = ["node", "--input-type=module", "-e", code]
    done = subprocess.run(order, capture_output=True, text=True, check=False)  # noqa: S603
    assert done.returncode == 0, done.stderr


def test_the_walls_are_where_they_should(drawn: dict[str, Any]) -> None:
    found = compare(true_lines(drawn), PLAN)
    assert found.recall == pytest.approx(1) and found.precision == pytest.approx(1)
    assert found.median_error == pytest.approx(0, abs=1e-6)


def test_the_two_rooms_come_out_with_their_size(drawn: dict[str, Any]) -> None:
    sizes = [
        sum(rect["w"] * rect["d"] for rect in room["rects"]) for room in drawn["floors"][0]["rooms"]
    ]
    assert sizes == [90, 70]
    assert [room["name"] for room in drawn["floors"][0]["rooms"]] == ["Sala 1", "Sala 2"]


def test_the_ceiling_is_measured(drawn: dict[str, Any]) -> None:
    assert drawn["floors"][0]["heightMeters"] == pytest.approx(2.7, abs=0.05)


def test_everything_says_that_it_comes_from_a_scan(drawn: dict[str, Any]) -> None:
    floor = drawn["floors"][0]
    holes = [hole for wall in floor["walls"] for hole in wall["openings"]]
    assert len(holes) == 1
    for item in (*floor["walls"], *floor["rooms"], *holes):
        assert item["source"] == "scan" and 0 < item["confidence"] < 1


def test_the_grid_goes_where_the_walls_are() -> None:
    assert phase([(0.13, 5), (3.12, 4), (7.64, 1)]) == pytest.approx(0.13, abs=0.02)
    assert phase([]) == 0


def test_a_wall_shorter_than_a_tile_disappears_and_repeated_ones_become_one() -> None:
    long = Wall("x", 0, 0, 4, 0.1, True, 1)
    same = Wall("x", 0.1, 3, 6, 0.1, False, 1)
    stump = Wall("z", 2.0, 0, 0.1, 0.1, False, 1)
    _, pieces = on_grid([long, same, stump])
    assert [(one.along, one.line, one.start, one.end) for one in pieces] == [("x", 0, 0, 12)]


def test_an_l_is_two_rectangles_that_touch() -> None:
    room = np.ones((6, 8), bool)
    room[:3, 5:] = False
    assert biggest(room) == (0, 0, 5, 6)
    rects = rectangles(room)
    assert rects == [{"x": 0, "z": 0, "w": 5, "d": 6}, {"x": 5, "z": 3, "w": 3, "d": 3}]


def test_what_only_touches_by_a_corner_is_left_out() -> None:
    first, corner = {"x": 0, "z": 0, "w": 2, "d": 2}, {"x": 2, "z": 2, "w": 2, "d": 2}
    assert connected([first, corner]) == [first]


def test_with_no_walls_there_is_still_a_valid_plan_that_says_so() -> None:
    evidence, path = scan(boxes(PLAN)[-2:])  # only floor and ceiling
    plan, notes, _ = draft([], evidence, path, "Nada")
    assert problems("office-plan", plan) == []
    assert "no-rooms" in {note["code"] for note in notes}
