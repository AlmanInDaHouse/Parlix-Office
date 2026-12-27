"""From the evidence to walls: straight lines, their two sides, and where they end."""

import itertools
from collections.abc import Sequence
from dataclasses import dataclass, replace

import cv2
import numpy as np

from office_scan.evidence import BODY, CELL, SLICE, Evidence

# From this height up there are only walls: cupboards, racks and doors end before.
HIGH = 2.1
# Frames that have to see the same thing for it to count in full.
SURE = 3
# In slices of 20 cm: what a wall shows at least. A desk shows four, a cupboard ten.
ENOUGH = 5.0
SHORTEST = 0.35
# Behind a side that has only been seen from one room: half of a usual wall.
HALF_UNKNOWN = 0.08
THICKEST = 0.45
CORNER = 0.5
GHOST = 0.35
# Two walls that face the same way are not so close together. If one of them is seen so many
# times less than the other, it is not there.
CLOSE, FAINT = 0.9, 2
WIDEST = 3.5


@dataclass(frozen=True)
class Side:
    """One face of a wall. `along` is the axis it follows, and `way` where it faces: 1 or −1."""

    along: str
    way: int
    at: float
    start: float
    end: float
    seen: float  # part of its length where there really is something
    high: float  # part of its length seen above any furniture
    tall: float  # and by how many frames, on average


@dataclass(frozen=True)
class Hole:
    """Someone walked through here. From the start of the wall, in metres."""

    start: float
    width: float


@dataclass(frozen=True)
class Wall:
    along: str
    at: float
    start: float
    end: float
    thickness: float
    both: bool
    seen: float
    holes: tuple[Hole, ...] = ()

    @property
    def length(self) -> float:
        return self.end - self.start


def find(evidence: Evidence, path: np.ndarray) -> list[Wall]:
    """`path`: where the camera went, x and z."""
    sides = [side for number in range(4) for side in sides_of(evidence, number)]
    walls = close_corners(joined(pair(without_furniture(without_ghosts(sides))), evidence, path))
    return [replace(wall, holes=ways_through(wall, evidence, path)) for wall in walls]


def sides_of(evidence: Evidence, number: int) -> list[Side]:
    """Straight lines among the surfaces that face one side, the most seen first."""
    faces = evidence.faces[number]
    along, way = ("z", "x")[number // 2], (1, -1)[number % 2]
    if along == "x":
        faces = faces.transpose(0, 2, 1)
    first_along, first_across = beginning(evidence, along)
    # Depth is not exact: what is seen in a cell may well be in the next one.
    spread = np.ones((1, 3), np.float32)
    frames = np.stack([cv2.filter2D(np.float32(one), -1, spread, borderType=0) for one in faces])
    sure = np.minimum(frames / SURE, 1)
    top = round(HIGH / SLICE)
    score = sure.sum(axis=0) + sure[top:].sum(axis=0)
    high = frames[top:].max(axis=0)
    score = cv2.blur(score, (1, 7), borderType=0)
    weight = np.where(score >= ENOUGH, np.sqrt(frames.sum(axis=0)), 0)
    result = []
    while weight.any():
        col = int(np.argmax(weight.sum(axis=0)))
        low, up = max(col - 3, 0), min(col + 4, weight.shape[1])
        for start, end in runs(weight[:, col] > 0, bridge=round(0.3 / CELL)):
            here = weight[start:end, low:up].sum(axis=0)
            at = float(here @ (np.arange(low, up) + 0.5) / here.sum())
            above = high[start:end, low:up].max(axis=1)
            side = Side(
                along,
                way,
                first_across + at * CELL,
                first_along + start * CELL,
                first_along + end * CELL,
                float(np.mean(weight[start:end, col] > 0)),
                float(np.mean(above > SURE / 2)),
                float(np.mean(above)),
            )
            if side.end - side.start >= SHORTEST:
                result.append(side)
                # The same wall seen from further away, a little out of place, is not another one.
                near = round(GHOST / CELL)
                weight[start:end, max(col - near, 0) : col + near + 1] = 0
        weight[:, col] = 0
    return result


def beginning(evidence: Evidence, along: str) -> tuple[float, float]:
    """Where the grid starts, along a wall and across it."""
    corner = (evidence.top, evidence.left)
    return corner if along == "z" else corner[::-1]


def runs(there: np.ndarray, bridge: int = 0) -> list[tuple[int, int]]:
    """Stretches of True, joined when what is missing between them is short."""
    edges = np.flatnonzero(np.diff(np.concatenate([[0], there.astype(np.int8), [0]])))
    result: list[tuple[int, int]] = []
    for start, end in itertools.batched(edges.tolist(), 2):
        if result and start - result[-1][1] <= bridge:
            result[-1] = (result[-1][0], end)
        else:
            result.append((start, end))
    return result


def overlap(one: Side | Wall, other: Side | Wall) -> float:
    return min(one.end, other.end) - max(one.start, other.start)


def without_ghosts(sides: Sequence[Side]) -> list[Side]:
    """The same wall seen by a few frames in the wrong place, in front of it or behind.

    What tells them apart is how many see each one above the furniture: a cupboard in front of a
    wall may well be seen more than the wall itself.
    """
    return [
        side
        for side in sides
        if not any(
            (other.along, other.way) == (side.along, side.way)
            and 0 < abs(other.at - side.at) < CLOSE
            and overlap(side, other) > 0.5 * (side.end - side.start)
            and other.tall > FAINT * side.tall
            and other.high > 0.5
            for other in sides
        )
    ]


def without_furniture(sides: Sequence[Side]) -> list[Side]:
    """A cupboard is as flat as a wall, but it ends below the ceiling and has the wall behind."""
    result = []
    for side in sides:
        length = side.end - side.start
        if side.high < 0.25 and length < 3:
            behind = any(
                (other.along, other.way) == (side.along, side.way)
                and 0.15 < (side.at - other.at) * side.way < 0.9
                and (overlap(side, other) > 0 or min(gaps(side, other)) < 0.5)
                and (other.high > side.high or other.end - other.start > length)
                for other in sides
            )
            if behind or length < 0.8:  # its front, or one of its sides
                continue
        result.append(side)
    return result


def gaps(one: Side | Wall, other: Side | Wall) -> tuple[float, float]:
    return abs(one.start - other.end), abs(other.start - one.end)


def pair(sides: Sequence[Side]) -> list[Wall]:
    """Two sides back to back are one wall. The thickness of the rest is not known."""
    walls, used = [], set()
    options = []
    for one, other in itertools.product(range(len(sides)), repeat=2):
        front, back = sides[one], sides[other]
        if front.along != back.along or (front.way, back.way) != (1, -1):
            continue
        thickness, shared = front.at - back.at, overlap(front, back)
        if 0 < thickness < THICKEST and shared > 0.3:
            options.append((shared, one, other))
    for _, one, other in sorted(options, reverse=True):
        if one in used or other in used:
            continue
        used |= {one, other}
        front, back = sides[one], sides[other]
        lengths = front.end - front.start, back.end - back.start
        start, end = min(front.start, back.start), max(front.end, back.end)
        seen = min(1.0, (front.seen * lengths[0] + back.seen * lengths[1]) / (end - start))
        middle, thickness = (front.at + back.at) / 2, front.at - back.at
        walls.append(Wall(front.along, middle, start, end, thickness, True, seen))
    for number, side in enumerate(sides):
        if number not in used:
            at = side.at - side.way * HALF_UNKNOWN
            thickness = 2 * HALF_UNKNOWN
            walls.append(Wall(side.along, at, side.start, side.end, thickness, False, side.seen))
    return walls


def joined(walls: Sequence[Wall], evidence: Evidence, path: np.ndarray) -> list[Wall]:
    """Makes one wall of the pieces that are on the same line, if nothing says otherwise."""
    rest = sorted(walls, key=lambda wall: (wall.along, wall.start))
    result: list[Wall] = []
    while rest:
        wall = rest.pop(0)
        while True:
            other = next((one for one in rest if same(wall, one, evidence, path)), None)
            if other is None:
                break
            wall = merged(wall, other)
            rest.remove(other)
        result.append(wall)
    return result


def same(wall: Wall, other: Wall, evidence: Evidence, path: np.ndarray) -> bool:
    if wall.along != other.along or abs(wall.at - other.at) > 0.2:
        return False
    start, end = min(wall.end, other.end), max(wall.start, other.start)
    if end - start <= 0.3:
        return True
    if end - start > WIDEST:
        return False
    at = (wall.at + other.at) / 2
    crossed = crossings(path, wall.along, at)
    if np.any((crossed > start) & (crossed < end)):
        return True
    line = (evidence, wall.along, at, start, end)
    above = strip(evidence.faces[:, round(HIGH / SLICE) :].sum(axis=(0, 1)), *line)
    clear = strip(evidence.free, *line)
    # It can be seen through and there is nothing above: they are two walls.
    return bool(np.mean(clear >= SURE) <= 0.5 or np.mean(above > 0) >= 0.5)


def strip(
    grid: np.ndarray, evidence: Evidence, along: str, at: float, start: float, end: float
) -> np.ndarray:
    """The most there is in each cell along a stretch of a line, looking at both sides of it."""
    grid = grid if along == "z" else grid.T
    first_along, first_across = beginning(evidence, along)
    rows = slice(max(0, int((start - first_along) / CELL)), max(1, int((end - first_along) / CELL)))
    col = int((at - first_across) / CELL)
    return grid[rows, max(col - 3, 0) : col + 4].max(axis=1)


def ways_through(wall: Wall, evidence: Evidence, path: np.ndarray) -> tuple[Hole, ...]:
    """Where the camera went through a wall there is a hole, up to where something is seen."""
    crossed = crossings(path, wall.along, wall.at)
    low, up = round(BODY[0] / SLICE), round(BODY[1] / SLICE)
    pair = slice(0, 2) if wall.along == "z" else slice(2, 4)
    body = evidence.faces[pair, low:up].sum(axis=0)  # slices, z, x
    solid = strip((body >= SURE).sum(axis=0), evidence, wall.along, wall.at, wall.start, wall.end)
    solid = solid >= (up - low) / 2
    holes: list[Hole] = []
    for place in np.sort(crossed):
        cell = int((place - wall.start) / CELL)
        if not 0 <= cell < len(solid):
            continue
        before, after = np.flatnonzero(solid[:cell]), np.flatnonzero(solid[cell:])
        start = (before[-1] + 1) * CELL if len(before) else 0.0
        end = (cell + after[0]) * CELL if len(after) else wall.length
        if 0.4 <= end - start <= WIDEST and not any(hole.start == start for hole in holes):
            holes.append(Hole(float(start), float(end - start)))
    return tuple(holes)


def crossings(path: np.ndarray, along: str, at: float) -> np.ndarray:
    """Where the camera went through a line."""
    ahead, across = (path[:, 0], path[:, 1]) if along == "x" else (path[:, 1], path[:, 0])
    before, after = across[:-1] - at, across[1:] - at
    through = before * after < 0
    part = before[through] / (before[through] - after[through])
    return ahead[:-1][through] + part * np.diff(ahead)[through]


def merged(wall: Wall, other: Wall) -> Wall:
    lengths = np.array([wall.length, other.length])
    start, end = min(wall.start, other.start), max(wall.end, other.end)
    best = max(wall, other, key=lambda one: (one.both, one.length))
    return Wall(
        wall.along,
        float(lengths @ (wall.at, other.at) / lengths.sum()),
        start,
        end,
        best.thickness,
        best.both,
        float(min(1.0, lengths @ (wall.seen, other.seen) / (end - start))),
    )


def close_corners(walls: Sequence[Wall]) -> list[Wall]:
    """A wall that ends next to another one reaches it. The rest is left where it was seen."""
    result = []
    for wall in walls:
        ends = {}
        for name in ("start", "end"):
            here = getattr(wall, name)
            near = [
                other.at
                for other in walls
                if other.along != wall.along
                and abs(other.at - here) < CORNER
                and other.start - CORNER < wall.at < other.end + CORNER
            ]
            ends[name] = min(near, key=lambda at: abs(at - here)) if near else here
        if ends["end"] - ends["start"] < SHORTEST:
            continue
        result.append(replace(wall, **ends))
    return result


def spans(walls: Sequence[Wall]) -> list[float]:
    """Every stretch of wall from corner to corner, as a tape gives it inside each room."""
    result = []
    for wall, way in itertools.product(walls, (1, -1)):
        corners = sorted(
            (other.at, other.thickness / 2)
            for other in walls
            if other.along != wall.along
            and wall.start - CORNER < other.at < wall.end + CORNER
            and other.start - CORNER < wall.at < other.end + CORNER
            and (other.end - wall.at if way > 0 else wall.at - other.start) > CORNER
        )
        for (start, before), (end, after) in itertools.pairwise(corners):
            result.append(end - after - start - before)
    return [length for length in result if length > CORNER]
