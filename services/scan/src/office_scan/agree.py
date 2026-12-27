"""Which pixels of the depth maps can be trusted: those that other maps see at the same place.

One map in ten comes out with the wrong size, and nothing in it says so. On its own it draws walls
where there are none. The maps of a group are made together and share their mistakes, so only those
of the other groups count.
"""

import numpy as np

# How much two maps may differ about the same point, and from how much on one sees through it.
SAME, THROUGH = 0.05, 0.1
# Maps that have to see it at the same place, and maps to ask: the ones that share most with it.
WITNESSES, ASKED = 2, 12
# With less in common than this, there is nothing to ask.
SHARED = 0.15
# Points of each map that are enough to know who shares what: one in so many, each way.
SPARSE = 10


class Maps:
    """Depth maps, all with the same straight lens, and where they were taken from."""

    def __init__(self, depths: np.ndarray, poses: np.ndarray, focal: float) -> None:
        self.depths = depths.astype(np.float32)
        self.count, self.height, self.width = depths.shape
        self.focal = focal
        self.turns = poses[:, :3, :3].astype(np.float32)
        self.moves = poses[:, :3, 3].astype(np.float32)
        cols, rows = np.meshgrid(np.arange(self.width) + 0.5, np.arange(self.height) + 0.5)
        x, y = (cols - self.width / 2) / focal, (rows - self.height / 2) / focal
        self.rays = np.stack([x, y, np.ones_like(x)], axis=2).astype(np.float32)

    def points(self, number: int, step: int = 1) -> np.ndarray:
        """Where the pixels of a map are, or one in `step` each way."""
        some = slice(step // 2, None, step)
        there = self.rays[some, some] * self.depths[number][some, some][..., None]
        return (there.reshape(-1, 3) - self.moves[number]) @ self.turns[number]

    def ask(self, others: np.ndarray, points: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """What each of the others sees where it should see each point: `[other, point]`.

        Gives the depth that it sees over the one that it should, and whether it looks there.
        """
        there = np.einsum("nij,pj->npi", self.turns[others], points) + self.moves[others][:, None]
        ahead = there[..., 2] > 1e-3 * float(np.median(self.depths[others[0]]))
        depth = np.where(ahead, there[..., 2], 1)
        cols = np.floor(there[..., 0] / depth * self.focal + self.width / 2).astype(int)
        rows = np.floor(there[..., 1] / depth * self.focal + self.height / 2).astype(int)
        seen = ahead & (cols >= 0) & (rows >= 0) & (cols < self.width) & (rows < self.height)
        cols, rows = np.where(seen, cols, 0), np.where(seen, rows, 0)
        return self.depths[others[:, None], rows, cols] / depth, seen


def trusted(depths: np.ndarray, poses: np.ndarray, focal: float, groups: np.ndarray) -> np.ndarray:
    """`depths[n, row, col]`, `poses[n]` from the world to the camera. Gives where to trust them."""
    maps = Maps(depths, poses, focal)
    everyone = np.arange(maps.count)
    shared = np.zeros((maps.count, maps.count), np.float32)
    for number in range(maps.count):
        ratio, seen = maps.ask(everyone, maps.points(number, SPARSE))
        shared[number] = np.mean(seen & (np.abs(np.log(ratio)) < 0.35), axis=1)
    shared = np.minimum(shared, shared.T) * (groups[:, None] != groups)
    result = np.zeros(depths.shape, bool)
    for number in range(maps.count):
        best = np.argsort(-shared[number])[:ASKED]
        best = best[shared[number][best] > SHARED]
        if len(best) < WITNESSES:
            continue
        ratio, seen = maps.ask(best, maps.points(number))
        same = np.sum(seen & (np.abs(ratio - 1) < SAME), axis=0)
        through = np.sum(seen & (ratio > 1 + THROUGH), axis=0)
        result[number] = ((same >= WITNESSES) & (same >= through)).reshape(depths.shape[1:])
    return result
