"""Adding up depth maps on a plan: what faces where, what is free and where there is floor."""

import numpy as np
import pytest
from invented import PLAN, boxes, look, walk

from office_scan.evidence import CELL, Evidence


@pytest.fixture(scope="module")
def seen() -> Evidence:
    solids = boxes(PLAN)
    evidence = Evidence.empty(np.array([-1.0, -1.0]), np.array([9.0, 6.0]))
    for eye, yaw, pitch in walk([(0.6, 0.6, 3.9, 4.4), (5.1, 0.6, 7.4, 4.4)]):
        depth, points = look(solids, eye, yaw, pitch)
        evidence.add(eye, points, depth)
    return evidence


def at(evidence: Evidence, x: float, z: float) -> tuple[int, int]:
    return int((z - evidence.top) / CELL), int((x - evidence.left) / CELL)


def test_each_side_of_a_wall_is_where_it_is_and_faces_its_room(seen: Evidence) -> None:
    row, _ = at(seen, 0, 2)
    west = seen.faces[0].sum(axis=0)[row]
    assert abs((np.argmax(west) + 0.5) * CELL + seen.left - 0.06) <= CELL
    middle = [seen.faces[side].sum(axis=0)[row, 90:130] for side in (0, 1)]
    right, left = ((np.argmax(one) + 90.5) * CELL + seen.left for one in middle)
    assert right == pytest.approx(4.56, abs=CELL) and left == pytest.approx(4.44, abs=CELL)


def test_walls_are_seen_up_to_the_ceiling(seen: Evidence) -> None:
    row, col = at(seen, 0.06, 2.5)
    column = seen.faces[0][:, row - 4 : row + 5, col - 1 : col + 2].sum(axis=(1, 2))
    assert np.all(column[2:12] > 0)


def test_the_middle_of_a_room_is_free_and_the_inside_of_a_wall_is_not(seen: Evidence) -> None:
    assert seen.free[at(seen, 2, 2)] > 5
    assert seen.free[at(seen, 4.5, 1)] == 0
    assert seen.free[at(seen, -0.5, 2)] == 0


def test_a_door_is_free(seen: Evidence) -> None:
    assert seen.free[at(seen, 4.5, 3.45)] > 0


def test_there_is_floor_inside_and_not_outside(seen: Evidence) -> None:
    row, col = at(seen, 2.2, 2.4)
    assert seen.floor[row - 2 : row + 3, col - 2 : col + 3].any()
    assert not seen.floor[at(seen, 2.2, -0.2)[0] :: -1].any()


def test_a_frame_counts_once_however_close_it_is() -> None:
    evidence = Evidence.empty(np.array([-1.0, -1.0]), np.array([9.0, 6.0]))
    eye = np.array([0.5, 1.4, 2.5])
    depth, points = look(boxes(PLAN), eye, np.pi / 2)  # looking at the west wall, at 44 cm
    evidence.add(eye, points, depth)
    assert evidence.faces.max() == 1


def test_what_cannot_be_trusted_neither_draws_a_wall_nor_goes_through_one() -> None:
    evidence = Evidence.empty(np.array([-1.0, -1.0]), np.array([9.0, 6.0]))
    eye = np.array([2.0, 1.4, 2.5])
    depth, points = look(boxes(PLAN), eye, np.pi / 2)
    sure = np.zeros(depth.shape, bool)
    evidence.add(eye, points, depth, sure)
    assert not (evidence.faces.any() or evidence.free.any() or evidence.floor.any())
    sure[:, : depth.shape[1] // 2] = True  # its left half: the wall towards the south
    evidence.add(eye, points, depth, sure)
    rows = np.flatnonzero(evidence.faces[0].any(axis=(0, 2))) * CELL + evidence.top
    assert len(rows) and rows.min() > 2.3


def test_it_knows_whether_all_the_ceilings_are_at_the_same_height() -> None:
    evidence = Evidence.empty(np.zeros(2), np.ones(2))
    assert not evidence.same_ceiling()
    evidence.ceilings = [2.7, 2.72, 2.68, 2.75, 2.7, 2.69, 2.71, 2.66, 2.7, 3.1]
    assert evidence.same_ceiling()
    evidence.ceilings[:3] = [2.5, 2.52, 2.49]
    assert not evidence.same_ceiling()
