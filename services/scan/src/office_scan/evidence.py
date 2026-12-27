"""What the depth maps say about the walls, added up on a ground plan of 5 cm cells.

Everything is counted in frames, not in pixels: a wall seen from close up fills the picture, but
that does not make it more of a wall.
"""

from dataclasses import dataclass, field

import numpy as np

CELL = 0.05
# Slices of 20 cm. Furniture reaches the low ones; only walls reach the high ones.
SLICE, SLICES = 0.2, 14
# The sides of a wall, by where they face: to the right, to the left, near and far.
SIDES = ((1, 0), (-1, 0), (0, 1), (0, -1))
FARTHEST = 7.0
BODY = (0.4, 1.9)
# To know what is free, a ray for one pixel in so many, each way, is plenty.
RAYS = 4
_JUMP = 0.04
_STEEP = np.cos(np.radians(25))


@dataclass
class Evidence:
    """`faces[side, slice, z, x]`: frames that see there a surface that faces that side.
    `free[z, x]`: frames that see through it, at the height of a body.
    `floor[z, x]`: frames that see floor."""

    left: float
    top: float
    faces: np.ndarray
    free: np.ndarray
    floor: np.ndarray
    ceilings: list[float] = field(default_factory=list)  # its height in each frame that sees it

    @classmethod
    def empty(cls, low: np.ndarray, high: np.ndarray) -> "Evidence":
        """`low` and `high` are the corners, x and z, of what has to fit inside."""
        cols, rows = (np.ceil((high - low) / CELL)).astype(int) + 1
        return cls(
            float(low[0]),
            float(low[1]),
            np.zeros((4, SLICES, rows, cols), np.uint16),
            np.zeros((rows, cols), np.uint16),
            np.zeros((rows, cols), np.uint16),
        )

    @property
    def shape(self) -> tuple[int, int]:
        return self.free.shape

    def cells(self, x: np.ndarray, z: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        cols = np.floor((x - self.left) / CELL).astype(int)
        rows = np.floor((z - self.top) / CELL).astype(int)
        inside = (cols >= 0) & (rows >= 0) & (cols < self.shape[1]) & (rows < self.shape[0])
        return rows, cols, inside

    def add(
        self,
        eye: np.ndarray,
        points: np.ndarray,
        depth: np.ndarray,
        sure: np.ndarray | None = None,
    ) -> None:
        """One frame: where each pixel is, `points[row, col]`, in metres. The floor is at y = 0.

        What is not `sure` counts for nothing: neither as a wall nor as something to see through.
        """
        sure = np.ones(depth.shape, bool) if sure is None else sure
        normals, smooth = facing(points, depth)
        close = (depth[1:-1, 1:-1] < FARTHEST) & sure[1:-1, 1:-1]
        inner = points[1:-1, 1:-1]
        self._add_faces(inner, normals, smooth & close)
        flat = smooth & close & (normals[..., 1] > _STEEP) & (np.abs(inner[..., 1]) < 0.12)
        self._count(self.floor, inner[flat][:, 0], inner[flat][:, 2])
        ends = slice(RAYS // 2, None, RAYS)
        self._add_free(eye, points[ends, ends][sure[ends, ends]])
        above = smooth & close & (normals[..., 1] < -_STEEP) & (inner[..., 1] > eye[1] + 0.1)
        if above.mean() > 0.01:
            self.ceilings.append(float(np.median(inner[above][:, 1])))

    def ceiling(self) -> float | None:
        return float(np.median(self.ceilings)) if len(self.ceilings) >= 5 else None

    def same_ceiling(self) -> bool:
        """Whether it is at the same height wherever it was seen. A few frames may be wrong."""
        if len(self.ceilings) < 5:
            return False
        there = np.array(self.ceilings) / np.median(self.ceilings)
        return float(np.mean(np.abs(there - 1) < 0.03)) > 0.85

    def _add_faces(self, points: np.ndarray, normals: np.ndarray, good: np.ndarray) -> None:
        slices = np.floor(points[..., 1] / SLICE).astype(int)
        good = good & (slices >= 0) & (slices < SLICES)
        flat = self.faces.reshape(4, -1)
        size = self.free.size
        for number, (x, z) in enumerate(SIDES):
            here = good & (normals[..., 0] * x + normals[..., 2] * z > _STEEP)
            rows, cols, inside = self.cells(points[here][:, 0], points[here][:, 2])
            index = slices[here] * size + rows * self.shape[1] + cols
            flat[number][np.unique(index[inside])] += 1

    def _add_free(self, eye: np.ndarray, ends: np.ndarray) -> None:
        ways = ends - eye
        lengths = np.hypot(ways[:, 0], ways[:, 2])
        far = lengths > 0.5
        ways, lengths = ways[far] / lengths[far, None], np.minimum(lengths[far], FARTHEST)
        steps = np.arange(0.3, FARTHEST, CELL)
        there = steps[None] < lengths[:, None] - 0.25  # short of the surface: depth is not exact
        height = eye[1] + steps[None] * ways[:, 1:2]
        there &= (height > BODY[0]) & (height < BODY[1])
        rays, stops = np.nonzero(there)
        self._count(
            self.free,
            eye[0] + steps[stops] * ways[rays, 0],
            eye[2] + steps[stops] * ways[rays, 2],
        )

    def _count(self, grid: np.ndarray, x: np.ndarray, z: np.ndarray) -> None:
        rows, cols, inside = self.cells(x, z)
        grid.reshape(-1)[np.unique((rows * self.shape[1] + cols)[inside])] += 1


def facing(points: np.ndarray, depth: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Which way each inner pixel faces, and whether it is on a surface and not on its edge."""
    across = points[1:-1, 2:] - points[1:-1, :-2]
    down = points[2:, 1:-1] - points[:-2, 1:-1]
    normals = np.cross(down, across)  # rows go down and columns to the right: towards the camera
    normals /= np.maximum(np.linalg.norm(normals, axis=2, keepdims=True), 1e-9)
    middle = depth[1:-1, 1:-1]
    jumps = [
        np.abs(depth[1:-1, 2:] - 2 * middle + depth[1:-1, :-2]),
        np.abs(depth[2:, 1:-1] - 2 * middle + depth[:-2, 1:-1]),
    ]
    return normals, np.maximum(*jumps) < _JUMP * middle


def unproject(depth: np.ndarray, focal: float, turn: np.ndarray, eye: np.ndarray) -> np.ndarray:
    """Where each pixel of a straight picture is. `turn` takes the camera's axes to the office's."""
    height, width = depth.shape
    cols, rows = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    rays = np.stack(
        [(cols - width / 2) / focal, (rows - height / 2) / focal, np.ones_like(cols)], 2
    )
    return (rays * depth[..., None]) @ turn.T + eye
