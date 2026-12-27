"""A room that a single frame ties to the rest comes out of COLMAP with any size."""

from dataclasses import replace

import numpy as np
import pytest
from invented import DOORWAY, FURNITURE, LEFT, PLAN, RIGHT, boxes, camera, look, walk

from office_scan.pairs import neighbours
from office_scan.parts import resized, rigid, settled
from office_scan.views import View

STOPS = [*walk([LEFT]), *DOORWAY, *walk([RIGHT])]
DOOR = len([*walk([LEFT])]) + 2  # the only frame that sees both rooms
TIES = [(a, b) for a, b in neighbours(len(STOPS), following=3) if not a < DOOR < b]
# Seconds: half a metre in each one, and as long as it takes to go from one lap to the next.
EYES = np.array([eye for eye, _, _ in STOPS])
TIMES = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(EYES, axis=0), axis=1) / 0.5)])


@pytest.fixture(scope="module")
def office() -> list[View]:
    """Each frame with a few loose points of what it sees."""
    rng, solids, found = np.random.default_rng(2), boxes(PLAN) + FURNITURE, []
    for eye, yaw, pitch in STOPS:
        _, points = look(solids, eye, yaw, pitch)
        matrix, turn = np.eye(4), camera(yaw, pitch).T
        matrix[:3, :3], matrix[:3, 3] = turn, -turn @ eye
        some = rng.choice(points.reshape(-1, 3), 80)
        found.append(View(f"{len(found):03}.jpg", matrix, some))
    return found


def swollen(views: list[View], size: float, last: int = DOOR) -> list[View]:
    """What comes after a frame, `size` times as big as it is, seen from there."""
    door, result = views[last].eye, views[: last + 1]
    for view in views[last + 1 :]:
        matrix = view.world_to_camera.copy()
        matrix[:3, 3] = -matrix[:3, :3] @ (door + size * (view.eye - door))
        result.append(View(view.name, matrix, door + size * (view.points - door)))
    return result


@pytest.mark.parametrize("size", [3.5, 0.2, 1.4])
def test_the_floor_which_is_the_same_gives_the_room_its_size(
    office: list[View], size: float
) -> None:
    found = settled(swollen(office, size), TIMES, TIES)
    assert [view.name for view in found] == [view.name for view in office]
    off = np.linalg.norm([view.eye for view in found] - EYES, axis=1)
    assert off.max() < 0.12
    before, after = office[-1], found[-1]
    assert np.abs(after.points - before.points).max() < 0.2


def test_two_frames_with_nobody_else_are_as_far_apart_as_one_walks(office: list[View]) -> None:
    """How far one is from the other is not known either, and the room hangs from the second."""
    chain = [(a, b) for a, b in TIES if not a < DOOR + 1 < b]
    found = settled(swollen(swollen(office, 3.0, DOOR + 1), 30.0), TIMES, chain)
    assert np.linalg.norm([view.eye for view in found] - EYES, axis=1).max() < 0.25


def test_a_room_that_is_already_right_stays_as_it_was(office: list[View]) -> None:
    found = settled(office, TIMES, TIES)
    assert len(found) == len(office)
    assert np.allclose([view.eye for view in found], EYES, atol=1e-9)


def test_a_room_without_a_floor_and_with_no_sense_is_left_out(office: list[View]) -> None:
    """Nobody walks at two metres a second while recording."""
    high = [
        view if number <= DOOR else replace(view, points=view.points[view.points[:, 1] > 1.3])
        for number, view in enumerate(office)
    ]
    found = settled(swollen(high, 3.5), TIMES, TIES)
    assert [view.name for view in found] == [view.name for view in office[: DOOR + 1]]


def test_a_room_where_only_what_is_high_was_seen_is_left_as_it_is(office: list[View]) -> None:
    high = [
        view if number < DOOR else replace(view, points=view.points[view.points[:, 1] > 2.1])
        for number, view in enumerate(office)
    ]
    found = settled(high, TIMES, TIES)
    assert np.allclose([view.eye for view in found], EYES, atol=1e-9)


@pytest.mark.parametrize("seen", [DOOR + 2, DOOR + 4])
def test_a_room_tied_to_another_place_stays_only_if_one_gets_there_in_time(
    office: list[View], seen: int
) -> None:
    """Frame 5, from long before, looks like one of the room. It may well be, or not."""
    ties = [*(pair for pair in TIES if pair[1] <= DOOR or pair[0] > DOOR), (5, seen)]
    assert len(settled(office, TIMES, ties)) == len(office)
    off = np.array([3.0, 0, 3.0])
    room = [resized(view, 1.0, view.eye, view.eye + off) for view in office[DOOR + 1 :]]
    found = settled([*office[: DOOR + 1], *room], TIMES, ties)
    assert {view.name for view in found[DOOR + 1 :]} <= {office[seen].name}


def test_two_parts_with_a_single_frame_in_common_are_two() -> None:
    laps = [(0, 1), (1, 2), (2, 0), (2, 3), (3, 4), (4, 5), (5, 2)]
    assert rigid(laps) == [{2, 3, 4, 5}, {0, 1, 2}]
    assert rigid([*laps, (1, 4)]) == [{0, 1, 2, 3, 4, 5}]
    assert sorted(map(sorted, rigid([(0, 1), (1, 2), (7, 8)]))) == [[0, 1], [1, 2], [7, 8]]
    assert rigid([]) == []
