"""How much a plan looks like the real one. Every number that is published comes from here."""

import itertools
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

import numpy as np

TILE = 0.5
NEAR = 0.25
STEP = 0.1


@dataclass(frozen=True)
class Line:
    """The middle of a wall, in metres. `along` is the axis it follows: x or z."""

    along: str
    at: float
    start: float
    end: float
    name: str = ""

    @property
    def length(self) -> float:
        return self.end - self.start


@dataclass(frozen=True)
class Share:
    recall: float
    meters: float


@dataclass(frozen=True)
class Accuracy:
    """`recall`: how much of the real wall is in the plan, less than 25 cm away.
    `precision`: how much of the wall in the plan is real. `median_error`: metres."""

    recall: float
    precision: float
    median_error: float
    by_kind: dict[str, Share] = field(default_factory=dict)
    missed: list[tuple[float, float]] = field(default_factory=list)
    change: tuple[int, float, float] = (0, 0.0, 0.0)


def true_lines(plan: Mapping[str, Any]) -> list[Line]:
    """The walls of a plan, without the holes that go down to the floor."""
    lines = []
    for wall in plan["floors"][0]["walls"]:
        (ax, az), (bx, bz) = ((wall[end]["x"] * TILE, wall[end]["z"] * TILE) for end in "ab")
        along, at = ("x", az) if az == bz else ("z", ax)
        first, last = (ax, bx) if along == "x" else (az, bz)
        way, length = (1 if last > first else -1), abs(last - first)
        cuts = [0.0]
        for hole in sorted(wall["openings"], key=lambda hole: hole["offsetMeters"]):
            if hole["kind"] != "window":
                cuts += [hole["offsetMeters"], hole["offsetMeters"] + hole["widthMeters"]]
        cuts.append(length)
        for start, end in itertools.batched(cuts, 2):
            if end - start > 1e-6:
                low, high = sorted((first + way * start, first + way * end))
                lines.append(Line(along, at, low, high, wall["id"]))
    return lines


def turned(lines: Sequence[Line], quarters: int) -> list[Line]:
    """Counter-clockwise seen from above: what went along x goes along −z, and z goes along x."""
    result = list(lines)
    for _ in range(quarters % 4):
        result = [
            replace(line, along="z", start=-line.end, end=-line.start)
            if line.along == "x"
            else replace(line, along="x", at=-line.at)
            for line in result
        ]
    return result


def compare(
    lines: Sequence[Line],
    plan: Mapping[str, Any],
    visited: set[str] | None = None,
    kinds: Mapping[str, str] | None = None,
    turns: Sequence[int] = range(4),
) -> Accuracy:
    """The plan is turned and moved to where it fits best, but never stretched.

    `visited` leaves out of the real walls those of rooms where the camera never went. `turns` are
    the quarter turns to try: all of them, unless it is known which way the camera was facing.
    """
    everything = true_lines(plan)
    truth = samples(everything)
    if visited is not None:
        rooms = [room for room in plan["floors"][0]["rooms"] if room["id"] in visited]
        truth = [sample for sample in truth if touches(sample, rooms)]
    if not lines or not truth:
        return Accuracy(0.0, 0.0, float("inf"))
    best = max(
        (fit(turned(lines, quarters), truth, quarters) for quarters in turns),
        key=lambda option: option[0],
    )
    _, quarters, x, z = best
    placed = moved(turned(lines, quarters), x, z)
    errors = distances(truth, placed)
    made_up = distances(samples(placed), everything)
    names = np.array([(kinds or {}).get(sample[3], "") for sample in truth])
    by_kind = {
        kind: Share(
            float(np.mean(errors[names == kind] <= NEAR)), float(np.sum(names == kind) * STEP)
        )
        for kind in sorted(set(names) - {""})
    }
    missed = [place(sample) for sample, error in zip(truth, errors, strict=True) if error > NEAR]
    return Accuracy(
        float(np.mean(errors <= NEAR)),
        float(np.mean(made_up <= NEAR)),
        float(np.median(errors)),
        by_kind,
        missed,
        (quarters, x, z),
    )


Sample = tuple[str, float, float, str]


def samples(lines: Sequence[Line]) -> list[Sample]:
    """A point every 10 cm: axis, where the line is, where along it, and its name."""
    result = []
    for line in lines:
        count = max(1, round(line.length / STEP))
        for step in range(count):
            result.append((line.along, line.at, line.start + (step + 0.5) * STEP, line.name))
    return result


def place(sample: Sample) -> tuple[float, float]:
    along, at, where, _ = sample
    return (where, at) if along == "x" else (at, where)


def touches(sample: Sample, rooms: Sequence[Mapping[str, Any]]) -> bool:
    """Whether one of the two sides of the wall is in one of the rooms."""
    x, z = place(sample)
    aside = (0, 0.3) if sample[0] == "x" else (0.3, 0)
    return any(
        rect["x"] * TILE < x + way * aside[0] < (rect["x"] + rect["w"]) * TILE
        and rect["z"] * TILE < z + way * aside[1] < (rect["z"] + rect["d"]) * TILE
        for room in rooms
        for rect in room["rects"]
        for way in (-1, 1)
    )


def moved(lines: Sequence[Line], x: float, z: float) -> list[Line]:
    result = []
    for line in lines:
        across, ahead = (z, x) if line.along == "x" else (x, z)
        result.append(
            replace(line, at=line.at + across, start=line.start + ahead, end=line.end + ahead)
        )
    return result


def distances(points: Sequence[Sample], lines: Sequence[Line]) -> np.ndarray:
    """From each point to the closest wall that goes the same way. The ends have some slack."""
    result = np.full(len(points), np.inf)
    along = np.array([point[0] for point in points])
    at = np.array([point[1] for point in points])
    where = np.array([point[2] for point in points])
    for line in lines:
        beyond = np.maximum(np.maximum(line.start - where, where - line.end) - NEAR, 0)
        distance = np.hypot(at - line.at, beyond)
        result = np.where(along == line.along, np.minimum(result, distance), result)
    return result


def fit(
    lines: Sequence[Line], truth: Sequence[Sample], quarters: int
) -> tuple[float, int, float, float]:
    """The movement that puts most real wall on a wall of the plan."""
    options = {axis: shifts(lines, truth, axis) for axis in "xz"}
    best = (-1.0, 0.0, 0.0)
    for x, z in itertools.product(options["z"], options["x"]):
        best = max(best, (score(lines, truth, x, z), x, z))
    for _ in range(3):  # the middle of what is left, for the walls that already fit
        _, x, z = best
        points, there = truth, moved(lines, x, z)
        rest = {}
        for axis in "xz":
            same = [point for point in points if point[0] == axis]
            gaps = [
                min(
                    (line.at - point[1] for line in there if covers(line, point)),
                    key=abs,
                    default=9,
                )
                for point in same
            ]
            close = [gap for gap in gaps if abs(gap) <= NEAR]
            rest[axis] = float(np.median(close)) if close else 0.0
        option = (score(lines, truth, x - rest["z"], z - rest["x"]), x - rest["z"], z - rest["x"])
        if option[0] < best[0]:
            break
        best = option
    return best[0], quarters, best[1], best[2]


def covers(line: Line, point: Sample) -> bool:
    return line.along == point[0] and line.start - NEAR <= point[2] <= line.end + NEAR


def score(lines: Sequence[Line], truth: Sequence[Sample], x: float, z: float) -> float:
    errors = distances(truth, moved(lines, x, z))
    # Among movements that find the same walls, the one that leaves them closest.
    return float(np.mean(np.clip(1.2 - errors / NEAR, 0, 1)))


def shifts(
    lines: Sequence[Line], truth: Sequence[Sample], along: str, keep: int = 8
) -> list[float]:
    """Movements across the walls of one axis that make many of them meet, the best first."""
    real: dict[float, float] = {}
    for axis, at, _, _ in truth:
        if axis == along:
            real[at] = real.get(at, 0) + STEP
    found = [(line.at, line.length) for line in lines if line.along == along]
    if not real or not found:
        return [0.0]
    votes = np.array(
        [(at - here, min(size, length)) for at, size in real.items() for here, length in found]
    )
    totals = [
        (float(np.sum(votes[:, 1] * np.exp(-(((votes[:, 0] - shift) / 0.15) ** 2)))), float(shift))
        for shift in votes[:, 0]
    ]
    result: list[float] = []
    for _, shift in sorted(totals, reverse=True):
        if all(abs(shift - other) > 0.2 for other in result):
            result.append(shift)
        if len(result) == keep:
            break
    return result
