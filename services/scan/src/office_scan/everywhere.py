"""Fourth step: what was private in one frame is covered in all the frames that show it.

A board seen aslant, or a sheet from far away, goes unnoticed. But it was noticed from some other
place, and now it is known where in the room it is.
"""

import json
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

import numpy as np

from office_scan import depth, gather, redact, views
from office_scan.job import Job, write_whole
from office_scan.redact import Region
from office_scan.views import Lens, View

DONE = "repaso.json"
CHUNK = 40


@dataclass(frozen=True)
class Patch:
    """Something private in space. Everything in the units of the cameras."""

    kind: str
    corners: np.ndarray
    margin: float


def patches(
    regions: Iterable[Region],
    view: View,
    lens: Lens,
    distance: np.ndarray,
    sure: np.ndarray | None = None,
) -> list[Patch]:
    """Where the regions of a frame are in space. `distance` is its depth map, straightened.

    Without the ones whose distance is not `sure`: they would cover half a room, and what they show
    is nearly always seen from some other place too.
    """
    height, width = distance.shape
    focal = lens.focal * width / lens.width
    turn, result = view.world_to_camera[:3, :3], []
    for region in regions:
        rays = lens.rays(np.array(region.corners))
        inside = np.zeros((height, width), np.uint8)
        flat = rays * focal + (width / 2, height / 2)
        Region(region.kind, tuple(map(tuple, flat.tolist()))).fill(inside, 1)
        rows, cols = np.nonzero(inside)
        if not len(rows) or (sure is not None and np.mean(sure[rows, cols]) < 0.4):
            continue
        near = 1 / distance[rows, cols]
        middle = float(np.median(near))
        # On something flat, the inverse of the depth changes evenly across the picture. That tells
        # how far the corners are better than the map, which may be of what is behind them.
        across = np.column_stack([cols + 0.5 - width / 2, rows + 0.5 - height / 2]) / focal
        sides = np.column_stack([across, np.ones(len(rows))])
        good = np.abs(near / middle - 1) < 0.3
        slope = np.array([0, 0, middle])
        if good.sum() >= 12 and np.linalg.matrix_rank(sides[good]) == 3:
            slope, *_ = np.linalg.lstsq(sides[good], near[good], rcond=None)
        far = 1 / np.clip(rays @ slope[:2] + slope[2], middle / 1.6, middle * 1.6)
        there = np.column_stack([rays * far[:, None], far])
        corners = there @ turn + view.eye
        result.append(Patch(region.kind, corners, region.margin / lens.focal / middle))
    return result


def showing(
    pieces: Sequence[Patch],
    view: View,
    lens: Lens,
    distance: np.ndarray,
    sure: np.ndarray | None = None,
) -> list[Region]:
    """The regions of a frame where those patches show, if nothing is in front of them."""
    if not pieces:
        return []
    height, width = distance.shape
    focal = lens.focal * width / lens.width
    counts = np.array([len(piece.corners) for piece in pieces])
    starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
    corners = np.concatenate([piece.corners for piece in pieces])
    there = corners @ view.world_to_camera[:3, :3].T + view.world_to_camera[:3, 3]
    ahead = np.minimum.reduceat(there[:, 2], starts) > 1e-3 * np.median(distance)
    # A depth that may be wrong does not get to say that something is hidden.
    distance = distance if sure is None else np.where(sure, distance, np.inf)
    flat = there[:, :2] / np.maximum(there[:, 2:], 1e-9)
    # There are thousands of patches and few of them are in the picture: first, only by their ends.
    low, high = np.minimum.reduceat(flat, starts), np.maximum.reduceat(flat, starts)
    edge = np.array([width, height]) / 2 / focal * 1.1
    result = []
    for number in np.flatnonzero(ahead & np.all((low < edge) & (high > -edge), axis=1)):
        some = slice(starts[number], starts[number] + counts[number])
        piece = there[some]
        # Its middle and half way to each corner: enough to know if something hides it.
        spots = np.concatenate([piece.mean(axis=0)[None], (piece + piece.mean(axis=0)) / 2])
        places = spots[:, :2] / spots[:, 2:] * focal + (width / 2, height / 2)
        cols, rows = np.floor(places).astype(int).T
        inside = (cols >= 0) & (rows >= 0) & (cols < width) & (rows < height)
        if not np.any(distance[rows[inside], cols[inside]] > 0.85 * spots[inside, 2]):
            continue
        x, y = lens.bent(flat[some, 0], flat[some, 1])
        where = np.column_stack([x, y]) * lens.focal + (lens.center_x, lens.center_y)
        margin = pieces[number].margin * lens.focal / float(np.median(piece[:, 2]))
        shape = tuple(map(tuple, where.tolist()))
        result.append(Region(pieces[number].kind, shape, margin + 4))
    return result


def cover(job: Job) -> None:
    """Goes over the saved frames again. The depth maps are read twice: all at once do not fit."""
    note = gather.read(job.folder)
    lens, seen = views.load(job.folder)
    listing = json.loads((job.folder / gather.REGIONS).read_text("utf-8"))
    regions = dict(zip(note["names"], gather.regions(listing), strict=True))
    pieces = [
        piece
        for number, distance, sure in depth.read(job.folder)
        for piece in patches(regions[seen[number].name], seen[number], lens, distance, sure)
    ]
    marker = job.folder / DONE
    done = json.loads(marker.read_text("utf-8")) if marker.exists() else 0
    for step, (number, distance, sure) in enumerate(depth.read(job.folder)):
        if step < done:
            continue
        if step % CHUNK == 0:
            write_whole(marker, json.dumps(step))
            job.breathe()
        frame = job.folder / gather.FRAMES / seen[number].name
        mask = job.folder / gather.MASKS / f"{frame.name}.png"
        redact.cover_more(frame, mask, showing(pieces, seen[number], lens, distance, sure))
