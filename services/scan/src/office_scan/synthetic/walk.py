"""The walk of someone who follows docs/guia-grabacion.md with a phone in their hands."""

import heapq
import itertools
from collections.abc import Sequence
from dataclasses import dataclass

import cv2
import numpy as np

from office_scan.synthetic.scene import TILE, Plan, Scene, wall_frame

CELL = 0.05
BODY = 0.3
AWAY_FROM_WALL = 0.65
CHEST, HIGH = (1.35, -3.0), (2.0, -17.0)
SPEED = 0.7
TURN = np.radians(22)  # «Un giro de 90° dura al menos cuatro segundos»
RATE = 120
Path = np.ndarray


@dataclass(frozen=True)
class Walk:
    """Where the camera is and where it looks, RATE times per second."""

    places: np.ndarray
    angles: np.ndarray  # yaw, pitch and roll in radians; yaw 0 looks towards -z, and grows to +x

    @property
    def seconds(self) -> float:
        return (len(self.places) - 1) / RATE

    def poses(self, times: np.ndarray) -> np.ndarray:
        """Camera to world, [n, 3, 4], with the axes of OpenCV: x right, y down, z forward."""
        clock = np.arange(len(self.places)) / RATE
        place, angle = (
            np.stack([np.interp(times, clock, column) for column in table.T], axis=1)
            for table in (self.places, self.angles)
        )
        return np.concatenate([rotations(angle), place[..., None]], axis=2)


def rotations(angles: np.ndarray) -> np.ndarray:
    (sy, sp, sr), (cy, cp, cr) = np.sin(angles).T, np.cos(angles).T
    front = np.stack([sy * cp, sp, -cy * cp], axis=1)
    level = np.stack([cy, np.zeros_like(cy), sy], axis=1)
    below = np.cross(front, level)
    right = level * cr[:, None] + below * sr[:, None]
    return np.stack([right, np.cross(front, right), front], axis=2)


class Ground:
    """What can be stepped on, in cells of 5 cm."""

    def __init__(self, floor: Plan, scene: Scene) -> None:
        rects = [rect for room in floor["rooms"] for rect in room["rects"]]
        width = max(rect["x"] + rect["w"] for rect in rects) * TILE
        depth = max(rect["z"] + rect["d"] for rect in rects) * TILE
        self.shape = (round(depth / CELL), round(width / CELL))
        self.rooms = {room["id"]: self._area(room["rects"]) for room in floor["rooms"]}
        solids = np.array(scene.solids)
        low, high = solids[:, 1] - solids[:, 5], solids[:, 1] + solids[:, 5]
        blocked = ~np.any(list(self.rooms.values()), axis=0)
        self.opaque = blocked.copy()
        for solid, bottom, top in zip(solids, low, high, strict=True):
            if top > 0.12 and bottom < 1.9:
                self._stamp(blocked, solid)
            if bottom < 1.3 and top > 1.6:
                self._stamp(self.opaque, solid)
        for corner, right, down in scene.glass:
            if corner[1] + down[1] > 1.0:
                continue  # over a door
            for grid in (blocked, self.opaque):
                self._line(grid, corner[[0, 2]], (corner + right)[[0, 2]])
        self.clear = cv2.distanceTransform((~blocked).astype(np.uint8), cv2.DIST_L2, 5) * CELL
        # Between a desk and a wall there are pockets where a body fits but cannot get to.
        _, places, stats, _ = cv2.connectedComponentsWithStats((self.clear > BODY).astype(np.uint8))
        self.walkable = places == 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))

    def _area(self, rects: Sequence[Plan]) -> np.ndarray:
        area = np.zeros(self.shape, bool)
        for rect in rects:
            x0, z0 = round(rect["x"] * TILE / CELL), round(rect["z"] * TILE / CELL)
            x1, z1 = x0 + round(rect["w"] * TILE / CELL), z0 + round(rect["d"] * TILE / CELL)
            area[z0:z1, x0:x1] = True
        return area

    def _stamp(self, grid: np.ndarray, solid: np.ndarray) -> None:
        x, _, z, cosine, half_x, _, half_z, sine = solid
        right, front = np.array([cosine, -sine]) * half_x, np.array([sine, cosine]) * half_z
        signs = ((-1, -1), (1, -1), (1, 1), (-1, 1))
        corners = np.array([(x, z) + a * right + b * front for a, b in signs])
        image = grid.astype(np.uint8)
        cv2.fillPoly(image, [np.round(corners / CELL - 0.5).astype(np.int32)], 1)
        grid |= image.astype(bool)

    def _line(self, grid: np.ndarray, start: np.ndarray, end: np.ndarray) -> None:
        image = grid.astype(np.uint8)
        a, b = (np.round(point / CELL - 0.5).astype(int).tolist() for point in (start, end))
        cv2.line(image, a, b, 1, 2)
        grid |= image.astype(bool)

    def cell(self, point: np.ndarray) -> tuple[int, int]:
        col, row = np.floor(np.asarray(point) / CELL).astype(int)
        return (
            int(np.clip(row, 0, self.shape[0] - 1)),
            int(np.clip(col, 0, self.shape[1] - 1)),
        )

    def nearest(self, point: np.ndarray, area: np.ndarray) -> np.ndarray:
        """The closest place of `area` that can be walked to."""
        rows, cols = np.nonzero(area & self.walkable)
        spots = (np.stack([cols, rows], axis=1) + 0.5) * CELL
        return spots[np.argmin(np.sum((spots - point) ** 2, axis=1))]

    def route(self, start: np.ndarray, end: np.ndarray) -> Path:
        """Shortest way that keeps away from things, as points of 5 cm. A* on the cells."""
        first, last = self.cell(start), self.cell(end)
        queue, came, cost = [(0.0, first)], {first: first}, {first: 0.0}
        while queue:
            _, here = heapq.heappop(queue)
            if here == last:
                break
            for down in (-1, 0, 1):
                for right in (-1, 0, 1):
                    there = (here[0] + down, here[1] + right)
                    inside = 0 <= there[0] < self.shape[0] and 0 <= there[1] < self.shape[1]
                    if not inside or not self.walkable[there]:
                        continue
                    tight = max(0.0, 0.75 - self.clear[there])
                    total = cost[here] + np.hypot(down, right) * (1 + 6 * tight)
                    if total < cost.get(there, np.inf):
                        cost[there], came[there] = total, here
                        left = np.hypot(there[0] - last[0], there[1] - last[1])
                        heapq.heappush(queue, (total + left, there))
        if last not in came:
            raise ValueError(f"No se puede ir andando de {start} a {end}")
        cells = [last]
        while cells[-1] != first:
            cells.append(came[cells[-1]])
        return (np.array(cells[::-1])[:, ::-1] + 0.5) * CELL

    def ranges(self, point: np.ndarray, angles: np.ndarray, reach: float = 9.0) -> np.ndarray:
        """How far it can be seen in each direction. Tall furniture blocks the view; glass, too."""
        steps = np.arange(0.1, reach, 0.05)
        x = ((point[0] + np.outer(np.sin(angles), steps)) / CELL).astype(int)
        z = ((point[1] - np.outer(np.cos(angles), steps)) / CELL).astype(int)
        outside = (x < 0) | (z < 0) | (x >= self.shape[1]) | (z >= self.shape[0])
        x, z = np.clip(x, 0, self.shape[1] - 1), np.clip(z, 0, self.shape[0] - 1)
        hit = outside | self.opaque[z, x]
        return np.where(hit.any(axis=1), steps[hit.argmax(axis=1)], reach)


def doorways(floor: Plan) -> list[tuple[frozenset[str], np.ndarray, np.ndarray, bool]]:
    """Each way through a wall: the rooms it joins, its middle, its direction and if it goes out."""
    result = []
    for wall in floor["walls"]:
        frame, _ = wall_frame(wall)
        for hole in wall["openings"]:
            if hole["kind"] == "window":
                continue
            middle = frame.then(hole["offsetMeters"] + hole["widthMeters"] / 2, 0, 0).at[[0, 2]]
            across = frame.front[[0, 2]]
            sides = [room_of(floor, middle + side * 0.4 * across) for side in (-1, 1)]
            rooms = frozenset(side for side in sides if side)
            result.append((rooms, middle, across, None in sides))
    return result


def room_of(floor: Plan, point: np.ndarray) -> str | None:
    x, z = point / TILE
    for room in floor["rooms"]:
        for rect in room["rects"]:
            inside_x = rect["x"] <= x < rect["x"] + rect["w"]
            if inside_x and rect["z"] <= z < rect["z"] + rect["d"]:
                return room["id"]
    return None


def lap(ground: Ground, room: str, start: np.ndarray, away: float) -> Path:
    """All the way round a room, near its walls, and back to where it started."""
    area = ground.rooms[room]
    inner = cv2.distanceTransform(np.pad(area, 1).astype(np.uint8), cv2.DIST_L2, 5)[1:-1, 1:-1]
    away = min(away, float(inner.max()) * CELL - 0.1)
    contours, _ = cv2.findContours(
        (inner * CELL >= away).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE
    )
    ring = (max(contours, key=len)[:, 0].astype(float) + 0.5) * CELL
    ring = np.roll(ring, -int(np.argmin(np.sum((ring - start) ** 2, axis=1))), axis=0)
    stops = [ground.nearest(point, area) for point in ring[:: round(0.7 / CELL)]]
    stops.append(stops[0])
    pieces = [ground.route(a, b) for a, b in itertools.pairwise(stops)]
    return np.concatenate(pieces)


@dataclass
class Leg:
    points: Path
    height: float
    pitch: float
    door: np.ndarray | None = None


def tour(floor: Plan, ground: Ground, rooms: Sequence[str] | None = None) -> list[Leg]:
    """In by the front door, two laps to each room, and back to the front door."""
    ways = doorways(floor)
    entrance = next(way for way in ways if way[3])
    inside = next(iter(entrance[0]))
    if rooms and inside not in rooms:
        entrance = next(way for way in ways if way[0] & set(rooms))
        inside = next(iter(entrance[0] & set(rooms)))
    allowed = set(rooms or ground.rooms)
    home = ground.nearest(entrance[1], ground.rooms[inside])
    legs: list[Leg] = []
    seen: set[str] = set()

    def go(start: np.ndarray, end: np.ndarray, door: np.ndarray | None) -> None:
        if np.hypot(*(end - start)) > CELL:
            legs.append(Leg(ground.route(start, end), *CHEST, door))

    def visit(room: str, arrival: np.ndarray, door: np.ndarray | None) -> np.ndarray:
        seen.add(room)
        first = lap(ground, room, arrival, AWAY_FROM_WALL)
        go(arrival, first[0], door)
        legs.append(Leg(first, *CHEST, door))
        second = lap(ground, room, first[-1], AWAY_FROM_WALL + 0.25)
        go(first[-1], second[0], None)
        legs.append(Leg(second, *HIGH))
        here = second[-1]
        for joined, middle, across, _ in ways:
            for other in sorted(joined - {room}):
                if room not in joined or other in seen or other not in allowed:
                    continue
                side = 1 if room_of(floor, middle + 0.4 * across) == other else -1
                before = ground.nearest(middle - side * 0.6 * across, ground.rooms[room])
                after = ground.nearest(middle + side * 0.6 * across, ground.rooms[other])
                go(here, before, None)
                go(before, after, None)
                back = visit(other, after, middle)
                go(back, after, None)
                go(after, before, None)
                here = before
        return here

    end = visit(inside, home, None)
    go(end, home, None)
    return legs


def smooth(values: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian along the first axis, holding the ends still."""
    reach = max(1, int(3 * sigma))
    kernel = np.exp(-0.5 * (np.arange(-reach, reach + 1) / sigma) ** 2)
    kernel /= kernel.sum()
    padded = np.concatenate([[values[0]] * reach, values, [values[-1]] * reach])
    return np.stack([np.convolve(column, kernel, "valid") for column in padded.T], axis=1)


def look(ground: Ground, points: Path, ways: np.ndarray, doors: Sequence) -> np.ndarray:
    """Where to look: across the room, rather ahead than back, and back at a door just crossed."""
    angles = np.radians(np.arange(0, 360, 5))
    result = np.empty(len(points))
    for index, (point, way, door) in enumerate(zip(points, ways, doors, strict=True)):
        if door is not None:
            result[index] = np.arctan2(door[0] - point[0], point[1] - door[1])
            continue
        far = np.minimum(ground.ranges(point, angles), 7) ** 2
        ahead = np.cos(angles - np.arctan2(way[0], -way[1]))
        weight = far * np.where(ahead > -0.35, 1.0, 0.25)
        result[index] = np.arctan2(np.sum(weight * np.sin(angles)), np.sum(weight * np.cos(angles)))
    return result


def wobble(rng: np.random.Generator, count: int, slow: float, fast: float) -> np.ndarray:
    """Random movement between two frequencies, in hertz, with deviation 1, for three axes."""
    noise = rng.normal(size=(count, 3))
    sigmas = [RATE / (2 * np.pi * frequency) for frequency in (fast, slow)]
    band = smooth(noise, sigmas[0]) - smooth(noise, sigmas[1])
    return band / band.std(axis=0)


def record(floor: Plan, scene: Scene, seed: int = 7, rooms: Sequence[str] | None = None) -> Walk:
    ground = Ground(floor, scene)
    points, heights, doors = [], [], []
    for leg in tour(floor, ground, rooms):
        points.append(leg.points)
        heights.append(np.full((len(leg.points), 2), (leg.height, leg.pitch)))
        gone = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(leg.points, axis=0).T))])
        turning = leg.door is not None and leg.height == CHEST[0]
        doors += [leg.door if turning and 1.0 < at < 3.0 else None for at in gone]
    path = np.concatenate(points)
    levels = np.concatenate(heights)
    kept = np.concatenate([[True], np.hypot(*np.diff(path, axis=0).T) > 1e-6])
    path, levels = path[kept], levels[kept]
    doors = [door for door, keep in zip(doors, kept, strict=True) if keep]

    path = smooth(path, 0.22 / CELL)
    step = np.hypot(*np.diff(path, axis=0).T)
    along = np.concatenate([[0], np.cumsum(step)])
    even = np.arange(0, along[-1], 0.1)
    path = np.stack([np.interp(even, along, column) for column in path.T], axis=1)
    nearest = np.minimum(np.searchsorted(along, even), len(along) - 1)
    levels = smooth(levels[nearest], 8)
    doors = [doors[index] for index in nearest]
    yaw = np.unwrap(look(ground, path, np.gradient(path, axis=0), doors))
    yaw = smooth(yaw[:, None], 6)[:, 0]

    pace = np.minimum(SPEED, TURN / np.maximum(np.abs(np.gradient(yaw, 0.1)), 1e-6))
    pace = 1 / smooth((1 / pace)[:, None], 3)[:, 0]
    clock = 2.0 + np.concatenate([[0], np.cumsum(0.1 / ((pace[1:] + pace[:-1]) / 2))])
    times = np.arange(0, clock[-1] + 2.0, 1 / RATE)

    rng = np.random.default_rng(seed)
    at = np.interp(times, clock, even)
    moving = smooth((np.gradient(at, 1 / RATE) / SPEED)[:, None], 20)
    stride = np.interp(times, clock, even) / 0.46 * np.pi
    x, z, height, pitch, turn = (
        np.interp(times, clock, column) for column in (*path.T, *levels.T, yaw)
    )
    places = np.stack([x, height, z], axis=1) + 0.007 * wobble(rng, len(times), 0.25, 0.9)
    places[:, 1] += 0.011 * moving[:, 0] * np.cos(2 * stride)
    side = np.stack([np.cos(turn), np.zeros_like(turn), np.sin(turn)], axis=1)
    places += side * 0.009 * moving * np.sin(stride)[:, None]
    hands = 0.55 * wobble(rng, len(times), 0.2, 1.1) + 0.035 * wobble(rng, len(times), 6, 11)
    angles = np.stack([turn, np.radians(pitch), np.zeros_like(turn)], axis=1) + np.radians(hands)
    return Walk(places, angles)
