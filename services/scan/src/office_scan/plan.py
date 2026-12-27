"""From measured walls to a draft of office-plan/1: the grid of half a metre, and the rooms."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

from office_scan.evidence import CELL, Evidence
from office_scan.walls import SURE, Wall

TILE = 0.5
MAX_RECTS = 12
USUAL_HEIGHT = 2.7


@dataclass(frozen=True)
class Grid:
    """Where the corner of the plan is, in metres."""

    x: float
    z: float


@dataclass
class Piece:
    """A wall on the grid. `line`, `start` and `end` are in tiles; the holes, in metres."""

    along: str
    line: int
    start: int
    end: int
    wall: Wall


def warning(code: str, message: str, element: str | None = None, severity: str = "warning") -> dict:
    return {"code": code, "severity": severity, "message": message, "elementId": element}


def draft(
    walls: Sequence[Wall], evidence: Evidence, path: np.ndarray, name: str
) -> tuple[dict[str, Any], list[dict[str, Any]], Grid]:
    """The plan, what the person should look at, and where its corner is in the scan."""
    notes: list[dict[str, Any]] = []
    grid, pieces = on_grid(walls)
    items = [as_wall(piece, number, grid) for number, piece in enumerate(pieces, 1)]
    rooms = find_rooms(pieces, evidence, path, grid)
    if not rooms:
        message = "No se ha podido cerrar ninguna sala: faltan paredes por completar"
        notes.append(warning("no-rooms", message))
    height = evidence.ceiling()
    if height is None:
        message = f"No se ve el techo. La altura es la habitual, {USUAL_HEIGHT:.1f} m".replace(
            ".", ","
        )
        notes.append(warning("ceiling-not-seen", message))
    for item in items:
        if item["confidence"] < 0.5:
            message = "Pared dudosa: se ha visto poco o a trozos. Compruébala"
            notes.append(warning("wall-unsure", message, item["id"]))
    message = "El acabado del suelo no se mide todavía: sale el mismo en todas las salas"
    notes.append(warning("floor-finish-not-measured", message, severity="info"))
    floor = {
        "id": "planta",
        "name": "Planta escaneada",
        "level": 0,
        "heightMeters": round(float(np.clip(height or USUAL_HEIGHT, 2, 10)), 2),
        "rooms": rooms,
        "walls": items,
        "objects": [],
    }
    plan = {"schema": "office-plan/1", "tileMeters": TILE, "name": name, "floors": [floor]}
    return plan, notes, grid


def on_grid(walls: Sequence[Wall]) -> tuple[Grid, list[Piece]]:
    """Each wall on the nearest line. The grid itself goes where it moves the walls least."""
    x = phase([(wall.at, wall.length) for wall in walls if wall.along == "z"])
    z = phase([(wall.at, wall.length) for wall in walls if wall.along == "x"])
    pieces = []
    for wall in walls:
        across, ahead = (z, x) if wall.along == "x" else (x, z)
        line, start, end = (
            round((value - origin) / TILE)
            for value, origin in ((wall.at, across), (wall.start, ahead), (wall.end, ahead))
        )
        if end > start:
            pieces.append(Piece(wall.along, line, start, end, wall))
    pieces = without_repeats(pieces)
    if not pieces:
        return Grid(x, z), []
    left = min(piece.start if piece.along == "x" else piece.line for piece in pieces)
    top = min(piece.start if piece.along == "z" else piece.line for piece in pieces)
    for piece in pieces:
        across, ahead = (top, left) if piece.along == "x" else (left, top)
        piece.line, piece.start, piece.end = (
            piece.line - across,
            piece.start - ahead,
            piece.end - ahead,
        )
    pieces.sort(key=lambda piece: (piece.along, piece.line, piece.start))
    return Grid(x + left * TILE, z + top * TILE), pieces


def phase(lines: Sequence[tuple[float, float]]) -> float:
    if not lines:
        return 0.0
    at, weights = np.array(lines).T
    options = np.arange(0, TILE, 0.01)
    off = np.abs((at[None] - options[:, None] + TILE / 2) % TILE - TILE / 2)
    return float(options[np.argmin((weights * off**2).sum(axis=1))])


def without_repeats(pieces: Sequence[Piece]) -> list[Piece]:
    """Two walls that end up on the same line and touch are the same one: the longest stays."""
    result: list[Piece] = []
    for piece in sorted(pieces, key=lambda one: -one.wall.length):
        for other in result:
            if (piece.along, piece.line) == (other.along, other.line) and (
                piece.start < other.end and other.start < piece.end
            ):
                other.start, other.end = min(piece.start, other.start), max(piece.end, other.end)
                break
        else:
            result.append(piece)
    return result


def as_wall(piece: Piece, number: int, grid: Grid) -> dict[str, Any]:
    ends = [
        {"x": where, "z": piece.line} if piece.along == "x" else {"x": piece.line, "z": where}
        for where in (piece.start, piece.end)
    ]
    wall = piece.wall
    # Both sides seen, and seen along its whole length: there is little to doubt.
    confidence = round(float(np.clip(wall.seen * (0.9 if wall.both else 0.75), 0.05, 0.95)), 2)
    first = (grid.x if piece.along == "x" else grid.z) + piece.start * TILE
    openings, last = [], 0.0
    length = (piece.end - piece.start) * TILE
    for order, hole in enumerate(wall.holes, 1):
        start = max(wall.start + hole.start - first, last)
        width = min(hole.width, length - start)
        if width < 0.4:
            continue
        openings.append(
            {
                "id": f"pared-{number}-paso-{order}",
                "kind": "gap",
                "offsetMeters": round(start, 2),
                "widthMeters": round(width - 0.005, 2),
                "source": "scan",
                "confidence": confidence,
            }
        )
        last = start + width
    return {
        "id": f"pared-{number}",
        "a": ends[0],
        "b": ends[1],
        "thicknessMeters": round(float(np.clip(wall.thickness, 0.06, 0.5)), 2),
        "material": "plaster",
        "openings": openings,
        "source": "scan",
        "confidence": confidence,
    }


def find_rooms(
    pieces: Sequence[Piece], evidence: Evidence, path: np.ndarray, grid: Grid
) -> list[dict[str, Any]]:
    """What the walls close, if something was seen inside. In the order in which it was visited."""
    if not pieces:
        return []
    ends = [(one.end, one.line) if one.along == "x" else (one.line, one.end) for one in pieces]
    cols, rows = np.max(ends, axis=0)
    # Tiles are the odd cells and what separates them the even ones, with a margin all around.
    maze = np.ones((2 * rows + 3, 2 * cols + 3), np.uint8)
    for piece in pieces:
        line, start, end = 2 * piece.line + 1, 2 * piece.start + 1, 2 * piece.end + 2
        if piece.along == "x":
            maze[line, start:end] = 0
        else:
            maze[start:end, line] = 0
    count, labels = cv2.connectedComponents(maze, connectivity=4)
    tiles = labels[2::2, 2::2][:rows, :cols]
    seen = seen_tiles(evidence, grid, rows, cols)
    visits = np.floor((path - (grid.x, grid.z)) / TILE).astype(int)
    inside = np.all((visits >= 0) & (visits < (cols, rows)), axis=1)
    order = [tiles[z, x] for x, z in visits[inside]]
    numbers = [*dict.fromkeys(order), *range(1, count)]
    result = []
    for label in dict.fromkeys(int(number) for number in numbers):
        mask = tiles == label
        if label in (0, labels[0, 0]) or not mask.any() or seen[mask].mean() < 0.4:
            continue
        result.append(
            {
                "id": f"sala-{len(result) + 1}",
                "name": f"Sala {len(result) + 1}",
                "kind": "common",
                "departmentId": None,
                "rects": rectangles(mask),
                "floor": "concrete",
                "source": "scan",
                "confidence": round(float(np.clip(seen[mask].mean(), 0.05, 0.95)), 2),
            }
        )
    return result


def seen_tiles(evidence: Evidence, grid: Grid, rows: int, cols: int) -> np.ndarray:
    """Tiles where the floor was seen, or where it was seen through at the height of a body."""
    there = ((evidence.free >= SURE) | (evidence.floor >= SURE)).astype(np.float32)
    corner = ((grid.x - evidence.left) / CELL, (grid.z - evidence.top) / CELL)
    size = round(TILE / CELL)
    move = np.array([[1, 0, corner[0]], [0, 1, corner[1]]], np.float32)
    whole = (cols * size, rows * size)
    there = cv2.warpAffine(there, move, whole, flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP)
    return there.reshape(rows, size, cols, size).mean(axis=(1, 3)) > 0.25


def rectangles(mask: np.ndarray) -> list[dict[str, int]]:
    """Covers a room with few rectangles, the biggest first, always touching what is covered."""
    left = mask.copy()
    result: list[dict[str, int]] = []
    while left.any() and len(result) < MAX_RECTS:
        x, z, w, d = biggest(left)
        result.append({"x": x, "z": z, "w": w, "d": d})
        left[z : z + d, x : x + w] = False
    return connected(result)


def biggest(mask: np.ndarray) -> tuple[int, int, int, int]:
    """The biggest rectangle of True: x, z, width and depth."""
    best, heights = (0, 0, 0, 0), np.zeros(mask.shape[1], int)
    for row, there in enumerate(mask):
        heights = np.where(there, heights + 1, 0)
        for first in np.flatnonzero(heights):
            depth = heights[first]
            for last in range(first, mask.shape[1]):
                depth = min(depth, heights[last])
                if depth == 0:
                    break
                width = last - first + 1
                if width * depth > best[2] * best[3]:
                    best = (int(first), int(row - depth + 1), int(width), int(depth))
    return best


def connected(rects: Sequence[dict[str, int]]) -> list[dict[str, int]]:
    reached, rest = list(rects[:1]), list(rects[1:])
    for here in reached:
        for other in [rect for rect in rest if touching(here, rect)]:
            reached.append(other)
            rest.remove(other)
    return reached


def touching(one: dict[str, int], other: dict[str, int]) -> bool:
    """Whether they share part of a side, and not just a corner."""
    x = min(one["x"] + one["w"], other["x"] + other["w"]) - max(one["x"], other["x"])
    z = min(one["z"] + one["d"], other["z"] + other["d"]) - max(one["z"], other["z"])
    return (x > 0 and z == 0) or (z > 0 and x == 0)
