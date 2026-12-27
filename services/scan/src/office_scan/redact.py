"""Covers faces, screens and papers. The only module that writes pictures of the video to disk."""

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from office_scan.job import write_whole

# Fewer cells than any letter or face needs to be recognised, whatever its size.
CELLS = 6
_SEAL = object()


Point = tuple[float, float]


@dataclass(frozen=True)
class Region:
    """Something private: a face, a screen or a paper. A shape in pixels and how much around it."""

    kind: str
    corners: tuple[Point, ...]
    margin: float = 0

    @classmethod
    def box(
        cls, kind: str, left: float, top: float, right: float, bottom: float, margin: float = 0
    ) -> "Region":
        corners = ((left, top), (right, top), (right, bottom), (left, bottom))
        return cls(kind, tuple((float(x), float(y)) for x, y in corners), float(margin))

    def moved(self, change: np.ndarray, scale: float = 1, extra: float = 0) -> "Region":
        """After an affine movement, 2×3. `scale` is what it does to the size of things."""
        there = np.array(self.corners) @ change[:, :2].T + change[:, 2]
        return Region(self.kind, tuple(map(tuple, there.tolist())), self.margin * scale + extra)

    def fill(self, mask: np.ndarray, value: int) -> None:
        shape = np.round(np.array(self.corners)).astype(np.int32)
        cv2.fillPoly(mask, [shape], value)
        if self.margin > 0:
            cv2.polylines(mask, [shape], True, value, 2 * round(self.margin) + 1)

    def limits(self, width: int, height: int) -> tuple[int, int, int, int]:
        corners = np.array(self.corners)
        left, top = np.maximum(np.floor(corners.min(axis=0) - self.margin), 0).astype(int)
        end = np.ceil(corners.max(axis=0) + self.margin) + 1
        right, bottom = np.minimum(end, (width, height)).astype(int)
        return int(left), int(top), int(right), int(bottom)


Detector = Callable[[np.ndarray], Iterable[Region]]


class Redacted:
    """A picture that has gone through `redact`. It cannot be made in any other way."""

    def __init__(self, pixels: np.ndarray, regions: Sequence[Region], seal: object = None) -> None:
        if seal is not _SEAL:
            raise TypeError("Un fotograma solo se puede guardar después de pasar por redact()")
        self.pixels, self.regions = pixels, tuple(regions)


def cover(image: np.ndarray, regions: Iterable[Region]) -> np.ndarray:
    """A copy in which each region is a handful of blurred cells: there is no way back."""
    result = image.copy()
    height, width = image.shape[:2]
    for region in regions:
        left, top, right, bottom = region.limits(width, height)
        if right <= left or bottom <= top:
            continue
        w, h = right - left, bottom - top
        cell = max(w, h) / CELLS
        few = (max(1, round(w / cell)), max(1, round(h / cell)))
        tiny = cv2.resize(image[top:bottom, left:right], few, interpolation=cv2.INTER_AREA)
        blurred = cv2.resize(tiny, (w, h), interpolation=cv2.INTER_LINEAR)
        inside = np.zeros((h, w), np.uint8)
        region.moved(np.array([[1.0, 0, -left], [0, 1.0, -top]])).fill(inside, 1)
        result[top:bottom, left:right][inside > 0] = blurred[inside > 0]
    return result


def redact(
    image: np.ndarray, detectors: Iterable[Detector], also: Iterable[Region] = ()
) -> Redacted:
    """`also` is what is known to be there from somewhere else, like the frames before and after."""
    regions = [*(region for detect in detectors for region in detect(image)), *also]
    return Redacted(cover(image, regions), regions, _SEAL)


def carried(regions: Iterable[Region], moved: np.ndarray) -> list[Region]:
    """Where the regions of a frame are in one next to it, after an affine movement, 2×3.

    They grow a little, because not everything in the picture moves the same.
    """
    scale = float(np.sqrt(abs(np.linalg.det(moved[:, :2]))))
    return [region.moved(moved, scale, extra=8) for region in regions]


def save(picture: Redacted, path: Path) -> None:
    if not isinstance(picture, Redacted):
        raise TypeError(f"{path.name} sin difuminar: no se guarda")
    done, data = cv2.imencode(".jpg", picture.pixels, [cv2.IMWRITE_JPEG_QUALITY, 93])
    if not done:
        raise ValueError(f"No se puede guardar {path}")
    write_whole(path, data.tobytes())


def cover_more(path: Path, mask: Path, regions: Sequence[Region]) -> None:
    """Covers more of a frame that is already saved. Nothing of what was covered comes back."""
    if not regions:
        return
    image = load(path)
    height, width = image.shape[:2]
    hidden = np.zeros((height, width), np.uint8)
    for region in regions:
        region.fill(hidden, 1)
    cells = (4 * CELLS, max(1, round(4 * CELLS * height / width)))
    tiny = cv2.resize(image, cells, interpolation=cv2.INTER_AREA)
    blurred = cv2.resize(tiny, (width, height), interpolation=cv2.INTER_LINEAR)
    image[hidden > 0] = blurred[hidden > 0]
    save(Redacted(image, regions, _SEAL), path)
    save_mask(regions, (width, height), mask)


def save_mask(regions: Iterable[Region], size: tuple[int, int], path: Path) -> None:
    """White where there is something to look at and black over what was covered, now or before."""
    mask = np.full(size[::-1], 255, np.uint8)
    if path.exists():
        mask = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_GRAYSCALE)
    for region in regions:
        region.fill(mask, 0)
    write_whole(path, cv2.imencode(".png", mask)[1].tobytes())


def load(path: Path) -> np.ndarray:
    """In BGR. OpenCV on its own does not open a path with accents on Windows."""
    return cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
