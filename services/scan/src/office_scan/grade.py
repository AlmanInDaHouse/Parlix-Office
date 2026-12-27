"""Compares a scan with the exact answer, when there is one. It is only there in made-up videos."""

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from office_scan import gather, views
from office_scan.accuracy import TILE, Accuracy, Line, compare, true_lines
from office_scan.geometry import apply, similarity
from office_scan.survey import Survey
from office_scan.walls import Wall

ANSWER = "verdad"
# Less than this in a room is passing by its door, not going in.
STAY_FRAMES = 90
BARE, DETAILED, GLASS = "lisa", "con detalle", "cristal"


@dataclass(frozen=True)
class Grade:
    plan: Accuracy
    before_grid: Accuracy
    doors: float
    # How far the camera is from where it was, in metres, once the scale is corrected.
    camera_median: float
    camera_worst: float
    true: dict[str, Any]


def lines_of(walls: Sequence[Wall]) -> list[Line]:
    """Without the holes, like the ones of a plan."""
    result = []
    for wall in walls:
        sides = [side for hole in wall.holes for side in (hole.start, hole.start + hole.width)]
        cuts = [0.0, *sides, wall.length]
        for start, end in zip(cuts[::2], cuts[1::2], strict=True):
            if end > start:
                result.append(Line(wall.along, wall.at, wall.start + start, wall.start + end))
    return result


def grade(folder: Path, answer: Path, survey: Survey, plan: Mapping[str, Any]) -> Grade:
    true = json.loads((answer / "planta.json").read_text("utf-8"))
    faces = json.loads((answer / "paredes.json").read_text("utf-8"))
    with np.load(answer / "recorrido.npz") as saved:
        times, poses = saved["times"], saved["camera_to_world"]
    note = gather.read(folder)
    when = dict(zip(note["names"], note["times"], strict=True))
    _, seen = views.load(folder)
    found = survey.frame.points(np.array([view.eye for view in seen]))
    real = poses[np.searchsorted(times, [when[view.name] - 1e-4 for view in seen]), :, 3]
    change = similarity(found, real, with_scale=False)
    off = np.linalg.norm(apply(change, found) - real, axis=1)
    quarters = round(np.degrees(np.arctan2(change[1][0, 2], change[1][0, 0])) / 90) % 4
    rooms = visited(true, poses[:, [0, 2], 3])
    options = {"visited": rooms, "kinds": kinds(true, faces), "turns": [quarters]}
    on_grid = compare(true_lines(plan), true, **options)
    return Grade(
        on_grid,
        compare(lines_of(survey.walls), true, **options),
        doors(plan, true, on_grid, rooms),
        float(np.median(off)),
        float(off.max()),
        true,
    )


def visited(plan: Mapping[str, Any], path: np.ndarray) -> set[str]:
    result = set()
    for room in plan["floors"][0]["rooms"]:
        inside = np.zeros(len(path), bool)
        for rect in room["rects"]:
            low = np.array([rect["x"], rect["z"]]) * TILE
            high = low + np.array([rect["w"], rect["d"]]) * TILE
            inside |= np.all((path > low) & (path < high), axis=1)
        if inside.sum() >= STAY_FRAMES:
            result.add(room["id"])
    return result


def kinds(plan: Mapping[str, Any], faces: Sequence[Mapping[str, Any]]) -> dict[str, str]:
    """What there is to recognise on each wall, counting only the sides that are indoors."""
    result = {}
    for wall in plan["floors"][0]["walls"]:
        sides = [face for face in faces if face["wall"] == wall["id"]]
        if wall["material"] == "glass":
            result[wall["id"]] = GLASS
            continue
        (ax, az), (bx, bz) = ((wall[end]["x"] * TILE, wall[end]["z"] * TILE) for end in "ab")
        length = np.hypot(bx - ax, bz - az)
        right = np.array([-(bz - az), bx - ax]) / length  # walking from a to b, z towards us
        middle = np.array([ax + bx, az + bz]) / 2
        bare = [
            side["surface"] == "plain" and not side["sheets"]
            for side in sides
            if indoors(plan, middle + (0.3 if side["side"] == "right" else -0.3) * right)
        ]
        result[wall["id"]] = BARE if bare and all(bare) else DETAILED
    return result


def indoors(plan: Mapping[str, Any], place: np.ndarray) -> bool:
    return any(
        rect["x"] * TILE < place[0] < (rect["x"] + rect["w"]) * TILE
        and rect["z"] * TILE < place[1] < (rect["z"] + rect["d"]) * TILE
        for room in plan["floors"][0]["rooms"]
        for rect in room["rects"]
    )


def openings(plan: Mapping[str, Any]) -> list[tuple[str, float, float, dict[str, Any]]]:
    """Axis of its wall, where that is, and the middle of each hole along it."""
    result = []
    for wall in plan["floors"][0]["walls"]:
        (ax, az), (bx, bz) = ((wall[end]["x"] * TILE, wall[end]["z"] * TILE) for end in "ab")
        along, at, first, last = ("x", az, ax, bx) if az == bz else ("z", ax, az, bz)
        for hole in wall["openings"]:
            middle = hole["offsetMeters"] + hole["widthMeters"] / 2
            result.append((along, at, first + np.sign(last - first) * middle, hole))
    return result


def doors(
    plan: Mapping[str, Any], true: Mapping[str, Any], accuracy: Accuracy, rooms: set[str]
) -> float:
    """Real doors of the rooms visited with a hole of the plan less than half a metre away."""
    quarters, x, z = accuracy.change
    found = []
    for along, at, middle, _ in openings(plan):
        place = np.array([middle, at] if along == "x" else [at, middle])
        for _ in range(quarters):
            place = np.array([place[1], -place[0]])
        found.append(np.add(place, (x, z)))
    hits = []
    for along, at, middle, hole in openings(true):
        place = np.array([middle, at] if along == "x" else [at, middle])
        aside = np.array([0, 0.4] if along == "x" else [0.4, 0])
        near = [room for room in true["floors"][0]["rooms"] if room["id"] in rooms]
        only = {"floors": [{"rooms": near}]}
        if hole["kind"] != "door" or not (
            indoors(only, place + aside) or indoors(only, place - aside)
        ):
            continue
        hits.append(any(np.hypot(*(place - other)) < 0.5 for other in found))
    return float(np.mean(hits)) if hits else 0.0
