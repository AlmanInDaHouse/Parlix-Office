"""From what was seen to walls. The invented office has two rooms, a door and some furniture."""

import numpy as np
import pytest
from invented import FURNITURE, PLAN, boxes, lines, scan, seen_empty, seen_furnished

from office_scan.accuracy import compare
from office_scan.walls import Wall, crossings, find, runs, spans


@pytest.fixture(scope="module")
def clean() -> list[Wall]:
    return find(*seen_empty())


def test_finds_the_five_walls_and_nothing_else(clean: list[Wall]) -> None:
    found = compare(lines(clean), PLAN)
    assert found.recall > 0.98 and found.precision > 0.98
    assert found.median_error < 0.05
    assert len(clean) == 5


def test_the_wall_between_the_rooms_has_two_sides_and_its_thickness(clean: list[Wall]) -> None:
    [middle] = [wall for wall in clean if wall.both]
    assert middle.along == "z" and middle.at == pytest.approx(4.5, abs=0.03)
    assert middle.thickness == pytest.approx(0.12, abs=0.05)


def test_the_way_through_is_a_hole_with_its_width(clean: list[Wall]) -> None:
    [middle] = [wall for wall in clean if wall.both]
    [hole] = middle.holes
    assert middle.start + hole.start == pytest.approx(3.0, abs=0.1)
    assert hole.width == pytest.approx(0.9, abs=0.15)
    assert not any(wall.holes for wall in clean if wall is not middle)


def test_walls_are_measured_from_corner_to_corner_inside_each_room(clean: list[Wall]) -> None:
    """The north wall goes along both rooms, but nobody can put a tape through the one between."""
    inside = [3.38, 3.38, 4.38, 4.38, 4.88, 4.88, 4.88, 4.88]
    assert sorted(spans(clean)) == pytest.approx(inside, abs=0.12)


def test_furniture_is_not_a_wall_and_does_not_cut_the_one_behind() -> None:
    walls = find(*seen_furnished())
    found = compare(lines(walls), PLAN)
    assert found.recall > 0.98 and found.precision > 0.98
    assert len(walls) == 5


@pytest.mark.parametrize("seed", [1, 3])  # one leaves a ghost in front of a wall; the other, behind
def test_with_depths_that_are_three_per_cent_wrong_it_still_works(seed: int) -> None:
    walls = find(*scan(boxes(PLAN) + FURNITURE, noise=0.03, seed=seed))
    found = compare(lines(walls), PLAN)
    assert found.recall > 0.95 and found.precision > 0.95
    assert found.median_error < 0.08


def test_runs_join_what_is_almost_together() -> None:
    there = np.array([0, 1, 1, 0, 1, 0, 0, 0, 1], bool)
    assert runs(there) == [(1, 3), (4, 5), (8, 9)]
    assert runs(there, bridge=1) == [(1, 5), (8, 9)]


def test_knows_where_the_camera_went_through() -> None:
    path = np.array([(0.0, 0.0), (1.0, 2.0), (3.0, 2.0)])
    assert crossings(path, "x", 1.0) == pytest.approx([0.5])
    assert crossings(path, "z", 2.0) == pytest.approx([2.0])
