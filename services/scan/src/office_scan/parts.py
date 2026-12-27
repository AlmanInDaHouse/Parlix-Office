"""Rooms that a single frame ties to the rest. The floor, which is the same, says how big they are.

Going through a door the view changes in a second. With one frame in common COLMAP knows where the
room is and how it is turned, but not its size: right inside, it may come out three times as big.
"""

import itertools
from collections.abc import Iterable, Mapping, Sequence

import numpy as np

from office_scan.geometry import floor_under, level
from office_scan.views import View

# With fewer frames a part may not have seen the floor, only tables, but it only lasts a moment. And
# how many times too big or too small one has to be to touch it: the floor is about as good as that.
LEAST, WRONG = 10, 1.2
# Times the usual pace: how far from it nobody would be surprised, and between what it can be.
FINE, SLOWEST, FASTEST = 1.5, 0.15, 2.5
# How much out of place a part may be, over the height of the eyes: some 35 cm.
SLACK = 0.25


def settled(
    views: Sequence[View], times: np.ndarray, ties: Iterable[tuple[int, int]]
) -> list[View]:
    """The views with each part at its size. The ones that make no sense, or hang from them, go."""
    main, *left = [sorted(part) for part in rigid(ties)] or [list(range(len(views)))]
    eyes = np.array([view.eye for view in views])
    try:
        turn, floor = level(seen_from(views, main), eyes[main], sum(views[i].up for i in main))
    except ValueError:  # without a floor there is nothing to compare with
        return list(views)
    placed, usual = {number: views[number] for number in main}, pace(eyes, times, main)
    slack = SLACK * float(np.median(eyes[main] @ turn[1]) - floor)
    while found := next(((p, i) for p in left for i in p if i in placed), None):
        part, door = found
        left.remove(part)
        size, going = 1.0, pace(eyes, times, part) / usual
        if len(part) < LEAST:
            # At the usual pace it cannot end up far from its place.
            if going < SLOWEST or going > FINE:
                size = 1 / max(going, 1e-9)
        else:
            own = floor_under(seen_from(views, part) @ turn.T, eyes[part] @ turn.T)
            size = (turn[1] @ placed[door].eye - floor) / (turn[1] @ eyes[door] - own)
            closer = times_off(size * going) < max(times_off(going), FINE)
            if times_off(size) < WRONG or not closer:
                size = 1.0
        moved = {
            number: resized(views[number], size, eyes[door], placed[door].eye)
            for number in part
            if number != door
        }
        if size * going < SLOWEST or size * going > FASTEST:
            continue
        others = {number: view for number, view in placed.items() if number != door}
        if elsewhere(moved, others, times, FINE * usual, slack):
            continue
        placed |= moved
    return [placed[number] for number in sorted(placed)]


def elsewhere(
    part: Mapping[int, View],
    placed: Mapping[int, View],
    times: np.ndarray,
    fastest: float,
    slack: float,
) -> bool:
    """Whether nobody would get there in time from the frame before, or from there to the next."""
    late = []
    for one, other in itertools.pairwise(sorted(part.keys() | placed.keys())):
        if (one in part) != (other in part):
            here, there = ({**placed, **part}[number].eye for number in (one, other))
            late.append(
                np.linalg.norm(here - there) > fastest * (times[other] - times[one]) + slack
            )
    return bool(late) and float(np.mean(late)) >= 0.5


def seen_from(views: Sequence[View], part: Sequence[int]) -> np.ndarray:
    return np.concatenate([views[number].points for number in part])


def times_off(size: float) -> float:
    """Twice as much and half as much are both two."""
    return max(size, 1 / size) if size > 0 else np.inf


def pace(eyes: np.ndarray, times: np.ndarray, part: Sequence[int]) -> float:
    """How fast the camera goes, only counting frames that follow each other. Nan: none does."""
    ways, spans = np.linalg.norm(np.diff(eyes[part], axis=0), axis=1), np.diff(times[part])
    near = spans < 2
    return float(ways[near].sum() / spans[near].sum()) if near.any() else np.nan


def resized(view: View, size: float, before: np.ndarray, after: np.ndarray) -> View:
    """Bigger or smaller around the frame at the door, which is now at `after`."""
    matrix = view.world_to_camera.copy()
    matrix[:3, 3] = -matrix[:3, :3] @ (after + size * (view.eye - before))
    return View(view.name, matrix, after + size * (view.points - before))


def rigid(ties: Iterable[tuple[int, int]]) -> list[set[int]]:
    """Groups that stay together without any one of their frames, the biggest first.

    Two of them can only have a single frame in common. (Biconnected components, Tarjan.)
    """
    near: dict[int, set[int]] = {}
    for one, other in ties:
        near.setdefault(one, set()).add(other)
        near.setdefault(other, set()).add(one)
    order, lowest = {}, {}
    result, trail = [], []
    for root in near:
        if root in order:
            continue
        order[root] = lowest[root] = len(order)
        stack = [(root, root, iter(near[root]))]
        while stack:
            here, before, rest = stack[-1]
            there = next(rest, None)
            if there is None:
                stack.pop()
                lowest[before] = min(lowest[before], lowest[here])
                if stack and lowest[here] >= order[before]:
                    cut = trail.index((before, here))
                    result.append({frame for tie in trail[cut:] for frame in tie})
                    del trail[cut:]
            elif there not in order:
                trail.append((here, there))
                order[there] = lowest[there] = len(order)
                stack.append((there, here, iter(near[there])))
            elif there != before and order[there] < order[here]:
                trail.append((here, there))
                lowest[here] = min(lowest[here], order[there])
    return sorted(result, key=len, reverse=True)
