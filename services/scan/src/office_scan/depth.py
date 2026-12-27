"""Third step: how far everything is in each frame. Depth Anything 3, told where the cameras are.

COLMAP has nothing to say about a bare wall; the network sees that it is one. What the network does
not know is the size of things, so each map is stretched until it agrees with COLMAP's points.
"""

from collections.abc import Iterator, Sequence
from pathlib import Path

import cv2
import numpy as np
import openvino as ov

from office_scan import depth_net, gather, redact, views
from office_scan.agree import trusted
from office_scan.job import Job
from office_scan.models import model_file
from office_scan.views import Lens, View

FOLDER = "profundidad"
NETWORK = "depth-anything/DA3-SMALL"
VIEWS, ROWS, COLS = 4, 20, 36
WIDTH, HEIGHT = COLS * depth_net.PATCH, ROWS * depth_net.PATCH
# Fewer points than these say little about the size of a map: the ones around help.
ENOUGH = 40
# Maps are compared with each other by one pixel in so many, each way.
COARSE, TRUST = 6, "fiable.npz"
# From this confidence on: under it, half of what the network says is off by more than 30 cm.
SURE = 2


def groups(count: int, size: int = VIEWS) -> list[list[int]]:
    """Frames that are looked at together. The last ones repeat some, to fill their group."""
    starts = [*range(0, count - size, size), max(count - size, 0)] if count > size else [0]
    return [[min(start + step, count - 1) for step in range(size)] for start in starts]


class Network:
    def __init__(self, name: str = NETWORK, views: int = VIEWS) -> None:
        weights = depth_net.Weights(model_file(name, "model.safetensors"))
        model = depth_net.build(weights, views, ROWS, COLS)
        self.views = views
        self.run = ov.Core().compile_model(model, "CPU", {"PERFORMANCE_HINT": "LATENCY"})

    def look(
        self, pictures: Sequence[np.ndarray], views: Sequence[View], focal: float
    ) -> tuple[np.ndarray, np.ndarray]:
        """Depth and confidence of straight pictures of WIDTH × HEIGHT, in BGR."""
        colors = np.stack(pictures)[..., ::-1].astype(np.float32) / 255
        image = ((colors - depth_net.PIXEL_MEAN) / depth_net.PIXEL_STD).transpose(0, 3, 1, 2)
        poses = np.stack([view.world_to_camera for view in views])
        lenses = np.full((len(views), 2), focal)
        camera, _ = depth_net.encode_cameras(poses, lenses, (WIDTH, HEIGHT))
        result = self.run({"image": np.ascontiguousarray(image, np.float32), "camera": camera})
        return np.array(result["depth"]), np.array(result["confidence"])


def project(view: View, focal: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Column, row and depth of the loose points of a view that fall inside its straight picture."""
    there = view.points @ view.world_to_camera[:3, :3].T + view.world_to_camera[:3, 3]
    there = there[there[:, 2] > 1e-6]
    cols = np.floor(there[:, 0] / there[:, 2] * focal + WIDTH / 2).astype(int)
    rows = np.floor(there[:, 1] / there[:, 2] * focal + HEIGHT / 2).astype(int)
    inside = (cols >= 0) & (cols < WIDTH) & (rows >= 0) & (rows < HEIGHT)
    return cols[inside], rows[inside], there[inside, 2]


def stretches(depths: np.ndarray, views: Sequence[View], focal: float) -> np.ndarray:
    """By how much to multiply each map. With few points, it leans on the rest of its group."""
    ratios = []
    for depth, view in zip(depths, views, strict=True):
        cols, rows, real = project(view, focal)
        ratios.append(np.log(real / depth[rows, cols]))
    everything = np.concatenate(ratios)
    if not len(everything):
        return np.full(len(views), np.nan)
    together = np.median(everything)
    result = []
    for own in ratios:
        trust = len(own) / (len(own) + ENOUGH)
        result.append(trust * np.median(own) + (1 - trust) * together if len(own) else together)
    return np.exp(result)


def pictures(folder: Path, lens: Lens, views: Sequence[View]) -> Iterator[np.ndarray]:
    _, across, down = lens.straighten(WIDTH, HEIGHT)
    for view in views:
        image = redact.load(folder / gather.FRAMES / view.name)
        # Shrinking with remap alone skips pixels: it is blurred just enough first.
        smooth = cv2.GaussianBlur(image, (0, 0), 0.42 * image.shape[1] / WIDTH)
        yield cv2.remap(smooth, across, down, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def measure(job: Job, network: str = NETWORK) -> None:
    """Saves the depth of every placed frame, in COLMAP's units, a group at a time."""
    lens, seen = views.load(job.folder)
    (job.folder / FOLDER).mkdir(exist_ok=True)
    focal, _, _ = lens.straighten(WIDTH, HEIGHT)
    loaded: Network | None = None
    for number, group in enumerate(groups(len(seen))):
        if place(job.folder, number).exists():
            continue
        job.breathe()
        loaded = loaded or Network(network)
        some = [seen[index] for index in group]
        maps, trust = loaded.look(list(pictures(job.folder, lens, some)), some, focal)
        maps *= stretches(maps, some, focal)[:, None, None]
        keep(job.folder, number, group, maps, trust)
    job.breathe()
    compare(job.folder)


def place(folder: Path, number: int) -> Path:
    return folder / FOLDER / f"{number:04}.npz"


def keep(
    folder: Path, number: int, group: Sequence[int], maps: np.ndarray, trust: np.ndarray
) -> None:
    (folder / FOLDER).mkdir(exist_ok=True)
    half = folder / FOLDER / "medias.npz"
    trust = np.minimum(trust * 16, 255).astype(np.uint8)
    np.savez(half, index=np.array(group), depth=maps.astype(np.float16), confidence=trust)
    half.replace(place(folder, number))


def compare(folder: Path) -> None:
    """Leaves, next to the maps, where each of them can be trusted."""
    lens, seen = views.load(folder)
    focal, _, _ = lens.straighten(WIDTH, HEIGHT)
    some = slice(COARSE // 2, None, COARSE)
    index, maps, sure, group = [], [], [], []
    for path in sorted((folder / FOLDER).glob("[0-9]*.npz")):
        with np.load(path) as saved:
            index += saved["index"].tolist()
            maps += list(saved["depth"][:, some, some])
            sure += list(saved["confidence"][:, some, some] >= SURE * 16)
            group += [int(path.stem)] * len(saved["index"])
    kept = [
        n for n, one in enumerate(maps) if index.index(index[n]) == n and np.isfinite(one).all()
    ]
    poses = np.array([seen[index[n]].world_to_camera for n in kept])
    maps, sure = np.array([maps[n] for n in kept]), np.array([sure[n] for n in kept])
    good = trusted(maps, poses, focal / COARSE, np.array([group[n] for n in kept])) & sure
    np.savez_compressed(folder / FOLDER / TRUST, index=[index[n] for n in kept], sure=good)


def read(folder: Path) -> Iterator[tuple[int, np.ndarray, np.ndarray]]:
    """Number of the view, its depth and where to trust it. Each view once, even if it is in two."""
    with np.load(folder / FOLDER / TRUST) as saved:
        trust = dict(zip(saved["index"].tolist(), saved["sure"], strict=True))
    for path in sorted((folder / FOLDER).glob("[0-9]*.npz")):
        with np.load(path) as saved:
            index, maps = saved["index"], saved["depth"]
        for number, depth in zip(index.tolist(), maps, strict=True):
            if number in trust and np.isfinite(depth).all():
                sure = trust.pop(number).repeat(COARSE, axis=0).repeat(COARSE, axis=1)
                yield number, depth.astype(np.float32), sure[: depth.shape[0], : depth.shape[1]]
