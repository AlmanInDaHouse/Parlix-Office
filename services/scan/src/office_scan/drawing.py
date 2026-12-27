"""The plan that came out, seen from above and, when it is known, on top of the real one."""

from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from office_scan.accuracy import Line, moved, true_lines, turned
from office_scan.evidence import CELL
from office_scan.survey import Survey

PIXELS = 48  # per metre
MARGIN = 1.6
LABEL = 230
# In BGR.
PAPER, REAL, FOUND, UNSURE, MISSED, WALK, INK = (
    (255, 255, 255), (196, 222, 190), (140, 70, 20), (40, 150, 235), (50, 50, 220),
    (190, 190, 190), (60, 60, 60),
)  # fmt: skip


def draw(
    path: Path,
    survey: Survey,
    plan: Mapping[str, Any],
    corner: tuple[float, float],
    true: Mapping[str, Any] | None = None,
    change: tuple[int, float, float] = (0, 0.0, 0.0),
    missed: Sequence[tuple[float, float]] = (),
) -> None:
    """`corner`: where the plan starts in the scan. `change`: from the plan to the real one."""
    quarters, x, z = change
    walls = moved(turned(true_lines(plan), quarters), x, z)
    real = true_lines(true) if true else []
    shown = [*walls, *real]
    ends = np.array(
        [
            [(o.start, o.at), (o.end, o.at)] if o.along == "x" else [(o.at, o.start), (o.at, o.end)]
            for o in shown
        ]
        or [[(0, 0), (1, 1)]]
    ).reshape(-1, 2)
    low, high = ends.min(axis=0) - MARGIN, ends.max(axis=0) + MARGIN
    size = np.ceil((high - low) * PIXELS).astype(int)
    canvas = np.full((size[1], size[0], 3), PAPER, np.uint8)

    def at(where: Any) -> tuple[int, int]:
        spot = (np.asarray(where, float) - low) * PIXELS
        return round(float(spot[0])), round(float(spot[1]))

    # From the grid of the evidence to the picture: into the plan, turned, moved and enlarged.
    turn = np.linalg.matrix_power(np.array([[0.0, 1.0], [-1.0, 0.0]]), quarters)
    evidence = survey.evidence
    offset = np.array([evidence.left, evidence.top]) - corner
    into = np.column_stack([turn * CELL, turn @ offset + (x, z) - low]) * PIXELS
    faces = np.minimum(evidence.faces.sum(axis=(0, 1)) / 60, 1)
    shade = cv2.warpAffine(faces.astype(np.float32), into, tuple(size.tolist()))
    for line in real:
        thick(canvas, line, REAL, 0.24, at)
    canvas = (canvas * (1 - 0.45 * shade[..., None])).astype(np.uint8)
    walked = ((survey.path - corner) @ turn.T + (x, z) - low) * PIXELS
    cv2.polylines(canvas, [walked.astype(np.int32)], False, WALK, 1, cv2.LINE_AA)
    sure = {wall["id"]: wall["confidence"] for wall in plan["floors"][0]["walls"]}
    for line in walls:
        thick(canvas, line, FOUND if sure[line.name] >= 0.5 else UNSURE, 0.07, at)
    for place in missed:
        cv2.circle(canvas, at(place), 3, MISSED, -1, cv2.LINE_AA)
    legend = [(FOUND, "pared obtenida"), (UNSURE, "obtenida, dudosa"), (WALK, "recorrido")]
    if true:
        legend += [(REAL, "pared verdadera"), (MISSED, "verdadera, sin encontrar")]
    label(canvas, legend)
    path.write_bytes(cv2.imencode(".png", canvas)[1].tobytes())


def label(canvas: np.ndarray, legend: Sequence[tuple[Sequence[int], str]]) -> None:
    """Under the drawing's upper edge, in as many lines as it takes, and the scale at the end."""
    in_a_line = max(1, (canvas.shape[1] - 16) // LABEL)
    for number, (color, text) in enumerate([*legend, (INK, "1 m")]):
        left, top = 16 + LABEL * (number % in_a_line), 14 + 18 * (number // in_a_line)
        long = PIXELS if text == "1 m" else 22
        cv2.rectangle(canvas, (left, top), (left + long, top + 10), color, -1)
        where = (left + long + 8, top + 10)
        cv2.putText(canvas, text, where, cv2.FONT_HERSHEY_SIMPLEX, 0.45, INK, 1, cv2.LINE_AA)


def thick(canvas: np.ndarray, line: Line, color: Sequence[int], width: float, at: Any) -> None:
    half = width / 2
    low, high = (line.start - half, line.at - half), (line.end + half, line.at + half)
    if line.along == "z":
        low, high = low[::-1], high[::-1]
    cv2.rectangle(canvas, at(low), at(high), color, -1)
