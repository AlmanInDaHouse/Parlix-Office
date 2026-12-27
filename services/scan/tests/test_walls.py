"""From what was seen to walls. The invented office has two rooms, a door and some furniture."""

import numpy as np
import pytest
from invented import PLAN, Box, boxes, look, walk

from office_scan.accuracy import Line, compare
from office_scan.evidence import Evidence
from office_scan.walls import Wall, crossings, find, runs, spans

LEFT, RIGHT = (0.6, 0.6, 3.9, 4.4), (5.1, 0.6, 7.4, 4.4)
DOORWAY = [(np.array([x, 1.4, 3.45]), -np.pi / 2, 0.0) for x in np.arange(3.4, 5.6, 0.4)]
FURNITURE: list[Box] = [
    ((1.0, 0.0, 0.06), (2.0, 2.0, 0.5)),  # a cupboard against the north wall
    ((5.5, 0.0, 1.8), (6.9, 0.74, 2.6)),  # a desk in the middle of the right room
    ((0.06, 0.0, 2.0), (0.4, 1.9, 2.9)),  # shelves against the west wall
]


def scan(solids: list[Box], noise: float = 0.0, seed: int = 0) -> tuple[Evidence, np.ndarray]:
    rng = np.random.default_rng(seed)
    evidence = Evidence.empty(np.array([-1.0, -1.0]), np.array([9.0, 6.0]))
    path = []
    for eye, yaw, pitch in [*walk([LEFT]), *DOORWAY, *walk([RIGHT])]:
        depth, points = look(solids, eye, yaw, pitch)
        # What a network gets wrong is not each pixel on its own: it is the size of the whole map.
        error = 1 + rng.normal(0, noise)
        evidence.add(eye, eye + (points - eye) * error, depth * error)
        path.append(eye[[0, 2]])
    return evidence, np.array(path)


def lines(walls: list[Wall]) -> list[Line]:
    result = []
    for wall in walls:
        cuts = [
            0.0,
            *(side for hole in wall.holes for side in (hole.start, hole.start + hole.width)),
        ]
        cuts.append(wall.length)
        for start, end in zip(cuts[::2], cuts[1::2], strict=True):
            result.append(Line(wall.along, wall.at, wall.start + start, wall.start + end))
    return result


@pytest.fixture(scope="module")
def clean() -> list[Wall]:
    return find(*scan(boxes(PLAN)))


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
    walls = find(*scan(boxes(PLAN) + FURNITURE))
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
