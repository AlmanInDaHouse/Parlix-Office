"""The cameras that were found, in plain arrays: what every later step works with."""

from collections.abc import Sequence
from dataclasses import astuple, dataclass
from functools import cached_property
from pathlib import Path

import numpy as np

FILE = "camara.npz"


@dataclass(frozen=True)
class Lens:
    """A phone lens: x and y in pixels of the working frames, and how it bends towards the edge."""

    width: int
    height: int
    focal: float
    center_x: float
    center_y: float
    bend: float

    def straighten(self, width: int, height: int) -> tuple[float, np.ndarray, np.ndarray]:
        """A smaller picture without distortion and with its centre in the middle.

        Gives its focal length, and where each of its pixels is in the working frame.
        """
        focal = self.focal * width / self.width
        cols, rows = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
        x, y = self.bent((cols - width / 2) / focal, (rows - height / 2) / focal)
        across, down = x * self.focal + self.center_x, y * self.focal + self.center_y
        return focal, (across - 0.5).astype(np.float32), (down - 0.5).astype(np.float32)

    def bent(self, x: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        more = 1 + self.bend * (x**2 + y**2)
        return x * more, y * more

    def rays(self, places: np.ndarray) -> np.ndarray:
        """The other way round: from pixels of the working frame, [n, 2], to straight directions."""
        bent = (places - (self.center_x, self.center_y)) / self.focal
        straight = bent
        for _ in range(8):
            straight = bent / (1 + self.bend * np.sum(straight**2, axis=1, keepdims=True))
        return straight


@dataclass(frozen=True)
class View:
    """Where a frame was taken from. `points` are the loose points that it helped to place."""

    name: str
    world_to_camera: np.ndarray
    points: np.ndarray

    @cached_property
    def eye(self) -> np.ndarray:
        turn, move = self.world_to_camera[:3, :3], self.world_to_camera[:3, 3]
        return -turn.T @ move

    @property
    def up(self) -> np.ndarray:
        return -self.world_to_camera[1, :3]


def steady(eyes: np.ndarray, times: np.ndarray, hurry: float = 3) -> np.ndarray:
    """Which frames are where the ones around say. Nobody jumps two metres away and comes back.

    `hurry`: how many times faster than usual somebody may go.
    """
    good = np.ones(len(eyes), bool)
    if len(eyes) < 5:
        return good
    usual = float(np.median(np.linalg.norm(np.diff(eyes, axis=0), axis=1) / np.diff(times)))
    while good.sum() >= 5:
        left = np.flatnonzero(good)
        steps = np.linalg.norm(np.diff(eyes[left], axis=0), axis=1)
        spans = np.diff(times[left])
        # How much longer the way is for going by each frame, against skipping it.
        skip = np.linalg.norm(eyes[left][2:] - eyes[left][:-2], axis=1)
        detour = np.concatenate([[steps[0]], steps[:-1] + steps[1:] - skip, [steps[-1]]])
        time = np.concatenate([[spans[0]], spans[:-1] + spans[1:], [spans[-1]]])
        excess = detour / (hurry * usual * time)
        worst = int(np.argmax(excess))
        if excess[worst] <= 1:
            break
        good[left[worst]] = False
    return good


def save(folder: Path, lens: Lens, views: Sequence[View]) -> None:
    half = folder / f"medias-{FILE}"
    np.savez_compressed(
        half,
        lens=np.array(astuple(lens)),
        names=np.array([view.name for view in views]),
        world_to_camera=np.array([view.world_to_camera for view in views]),
        counts=np.array([len(view.points) for view in views]),
        points=np.concatenate([view.points for view in views]).astype(np.float32),
    )
    half.replace(folder / FILE)


def load(folder: Path) -> tuple[Lens, list[View]]:
    with np.load(folder / FILE) as saved:
        width, height, *rest = saved["lens"].tolist()
        points = np.split(saved["points"].astype(float), np.cumsum(saved["counts"])[:-1])
        poses = zip(saved["names"].tolist(), saved["world_to_camera"], points, strict=True)
        return Lens(int(width), int(height), *rest), [View(*one) for one in poses]
