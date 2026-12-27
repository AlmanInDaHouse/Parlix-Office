"""How wide the ways through are, to the centimetre.

The depth of a wall is only known to within a few centimetres, but its edge in the picture is sharp:
for each pixel it is enough to know whether it goes through the hole or stops at the wall.
"""

from collections.abc import Sequence
from dataclasses import dataclass, field

import numpy as np

from office_scan.walls import Hole, Wall

FINE = 0.01
AROUND = 0.6
BODY = (0.5, 1.8)
NEAR, FAR = 0.5, 4.5
# A pixel that goes on at least this far behind the wall has gone through.
BEHIND = 0.3


@dataclass
class Doorway:
    """`stops` and `passes`: pixels at each centimetre, for its two edges."""

    wall: Wall
    hole: Hole
    stops: np.ndarray = field(init=False)
    passes: np.ndarray = field(init=False)

    def __post_init__(self) -> None:
        self.first = self.wall.start + self.hole.start - AROUND
        size = round((self.hole.width + 2 * AROUND) / FINE)
        self.stops, self.passes = np.zeros((2, size)), np.zeros((2, size))

    @property
    def middle(self) -> float:
        return self.wall.start + self.hole.start + self.hole.width / 2

    def add(self, eye: np.ndarray, points: np.ndarray) -> None:
        """One frame: where its pixels end, in metres, in any order."""
        across, along = (0, 2) if self.wall.along == "z" else (2, 0)
        away = eye[across] - self.wall.at
        if not NEAR < abs(away) < FAR or abs(eye[along] - self.middle) > abs(away):
            return
        ways = points - eye
        towards = -np.sign(away) * ways[..., across]
        ways, ends = ways[towards > 0.2], towards[towards > 0.2]
        # Where it goes in and where it comes out: seen aslant, the wall itself narrows the hole.
        half = self.wall.thickness / 2
        enter, leave = (
            eye[along] + ways[:, along] * (abs(away) + side) / ends for side in (-half, half)
        )
        height = eye[1] + ways[:, 1] * abs(away) / ends
        good = (height > BODY[0]) & (height < BODY[1])
        through = ends > abs(away) + BEHIND
        for edge, where in enumerate((np.minimum(enter, leave), np.maximum(enter, leave))):
            cells = np.floor((where - self.first) / FINE).astype(int)
            here = good & (cells >= 0) & (cells < self.stops.shape[1])
            for grid, some in ((self.passes, through), (self.stops, ~through)):
                grid[edge] += np.bincount(cells[here & some], minlength=grid.shape[1])

    def exact(self) -> Hole:
        """The edges that leave fewest pixels on the wrong side."""
        middle = self.stops.shape[1] // 2
        stops, passes = self.stops, self.passes
        if min(stops[0, :middle].sum(), stops[1, middle:].sum()) < 200:
            return self.hole
        before = np.concatenate([[0], np.cumsum(passes[0, :middle] - stops[0, :middle])])
        after = np.concatenate([[0], np.cumsum(stops[1, middle:] - passes[1, middle:])])
        low, high = int(np.argmin(before)), middle + int(np.argmin(after))
        start = self.first + low * FINE - self.wall.start
        return Hole(max(0.0, start), (high - low) * FINE)


def doorways(walls: Sequence[Wall]) -> list[Doorway]:
    return [Doorway(wall, hole) for wall in walls for hole in wall.holes]
