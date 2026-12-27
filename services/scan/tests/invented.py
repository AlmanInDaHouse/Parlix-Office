"""A small invented office made of boxes, and what a perfect depth camera would see in it."""

import itertools
from collections.abc import Iterable, Sequence
from functools import cache
from typing import Any

import numpy as np

from office_scan.accuracy import TILE, Line, true_lines
from office_scan.evidence import Evidence, unproject
from office_scan.walls import Wall

HEIGHT, DOOR = 2.7, 2.1
WIDTH_PX, HEIGHT_PX, FOCAL = 126, 70, 101.0
Box = tuple[tuple[float, float, float], tuple[float, float, float]]


def wall(name: str, a: tuple[int, int], b: tuple[int, int], **more: Any) -> dict[str, Any]:
    ends = {end: {"x": x, "z": z} for end, (x, z) in (("a", a), ("b", b))}
    return {"id": name, **ends, "material": "plaster", "openings": [], **more}


# 8 × 5 m in tiles of half a metre: a room on the left, another on the right and a door in between.
PLAN = {
    "floors": [
        {
            "rooms": [
                {"id": "left", "rects": [{"x": 0, "z": 0, "w": 9, "d": 10}]},
                {"id": "right", "rects": [{"x": 9, "z": 0, "w": 7, "d": 10}]},
            ],
            "walls": [
                wall("north", (0, 0), (16, 0)),
                wall("south", (16, 10), (0, 10)),
                wall("west", (0, 0), (0, 10)),
                wall("east", (16, 0), (16, 10)),
                wall(
                    "middle",
                    (9, 0),
                    (9, 10),
                    openings=[{"kind": "door", "offsetMeters": 3.0, "widthMeters": 0.9}],
                ),
            ],
        }
    ]
}


def boxes(plan: dict[str, Any], thickness: float = 0.12) -> list[Box]:
    """The walls with their holes, the floor and the ceiling."""
    result: list[Box] = []
    half = thickness / 2
    pieces = [(line, 0.0) for line in true_lines(plan)]
    solid = {"floors": [{**plan["floors"][0], "walls": []}]}
    solid["floors"][0]["walls"] = [{**one, "openings": []} for one in plan["floors"][0]["walls"]]
    pieces += [(line, DOOR) for line in true_lines(solid)]
    for line, bottom in pieces:
        low, high = (line.start - half, line.at - half), (line.end + half, line.at + half)
        if line.along == "z":
            low, high = low[::-1], high[::-1]
        if bottom == 0:  # the end at a door does not go into the hole
            low, high = trimmed(line, half)
        result.append(((low[0], bottom, low[1]), (high[0], HEIGHT, high[1])))
    rects = [rect for room in plan["floors"][0]["rooms"] for rect in room["rects"]]
    left, top = (min(rect[side] for rect in rects) * TILE for side in "xz")
    right = max(rect["x"] + rect["w"] for rect in rects) * TILE
    bottom_ = max(rect["z"] + rect["d"] for rect in rects) * TILE
    for y in ((-0.2, 0.0), (HEIGHT, HEIGHT + 0.2)):
        result.append(((left, y[0], top), (right, y[1], bottom_)))
    return result


def trimmed(line: Any, half: float) -> tuple[tuple[float, float], tuple[float, float]]:
    if line.along == "x":
        return (line.start, line.at - half), (line.end, line.at + half)
    return (line.at - half, line.start), (line.at + half, line.end)


def look(solids: Sequence[Box], eye: np.ndarray, yaw: float, pitch: float = 0.0):
    """Depth of each pixel and where it is. With yaw 0 it looks to −z; it turns to the left."""
    turn = camera(yaw, pitch)
    rays = unproject(np.ones((HEIGHT_PX, WIDTH_PX)), FOCAL, turn, np.zeros(3))
    depth = np.full(rays.shape[:2], 60.0)
    with np.errstate(divide="ignore", invalid="ignore"):
        for low, high in solids:
            first, last = (np.array(low) - eye) / rays, (np.array(high) - eye) / rays
            enter = np.nanmax(np.minimum(first, last), axis=2)
            leave = np.nanmin(np.maximum(first, last), axis=2)
            hit = (enter < leave) & (enter > 0.02)
            depth = np.where(hit, np.minimum(depth, enter), depth)
    return depth, rays * depth[..., None] + eye


def camera(yaw: float, pitch: float) -> np.ndarray:
    """Its axes in the office: right, down and forward, one per column."""
    sine, cosine, dip, level = np.sin(yaw), np.cos(yaw), np.sin(pitch), np.cos(pitch)
    forward = np.array([-sine * level, dip, -cosine * level])
    right = np.array([cosine, 0, -sine])
    return np.column_stack([right, np.cross(forward, right), forward])


def walk(rooms: Iterable[tuple[float, float, float, float]], step: float = 0.8):
    """Round each room, close to the walls and looking at the opposite one: place, yaw and pitch."""
    for left, top, right, bottom in rooms:
        corners = [(left, top), (right, top), (right, bottom), (left, bottom), (left, top)]
        for lap, (height, pitch) in enumerate(((1.4, 0.0), (2.0, -0.25))):
            for (ax, az), (bx, bz) in itertools.pairwise(corners):
                length = np.hypot(bx - ax, bz - az)
                for part in np.arange(0.5 * step * (lap + 1) / 2, length, step) / length:
                    x, z = ax + (bx - ax) * part, az + (bz - az) * part
                    inwards = np.array([-(bz - az), bx - ax]) / length  # clockwise from above
                    yield np.array([x, height, z]), np.arctan2(-inwards[0], -inwards[1]), pitch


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


# Adding up the frames takes a second or two, and several tests look at the same office.
@cache
def seen_empty() -> tuple[Evidence, np.ndarray]:
    return scan(boxes(PLAN))


@cache
def seen_furnished() -> tuple[Evidence, np.ndarray]:
    return scan(boxes(PLAN) + FURNITURE)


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
