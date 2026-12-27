"""From a long video to the few frames worth working with: sharp, new and with enough in common."""

import json
import shutil
import subprocess
from collections import deque
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

# Widths, in pixels: to compare frames, to look for what is private, and to work and save.
THUMBNAIL = 480
SEARCHING_WIDTH = 1920
WORKING_WIDTH = 1280
# What has to be left of the last kept frame: below the first, another one can be kept; below the
# second, it must be. Of its view, and of its points, counting the ones that still move as one. With
# half as many points as the second, one of each four pairs of frames is not matched later.
VIEW, POINTS = (0.86, 0.66), (0.4, 0.25)
# With fewer points than these there is nothing to follow: then, one frame each so many seconds.
FEW, BLIND = 12, 0.5
# To choose the sharpest from: frames before losing the track, and seconds of taking it easy.
AROUND, PATIENCE = 6, 2
# Above this width a graphics card reads the video twice as fast as the processor. Below, slower.
FULL_HD = 1920


@dataclass(frozen=True)
class Video:
    path: Path
    width: int
    height: int
    times: np.ndarray

    @property
    def seconds(self) -> float:
        return float(self.times[-1] - self.times[0]) if len(self.times) > 1 else 0.0

    @property
    def gap(self) -> float:
        """The usual time between two frames."""
        return float(np.median(np.diff(self.times))) if len(self.times) > 1 else 0.04

    def size_at(self, width: int) -> tuple[int, int]:
        width = min(width, self.width)
        return width, round(self.height * width / self.width / 2) * 2


@dataclass(frozen=True)
class Kept:
    index: int
    move: np.ndarray | None
    """How the view has moved since the one before, 2×3. None if there is no telling."""
    blurry: int
    """How many were left out because this one was sharper."""


def probe(path: Path) -> Video:
    """Size and the time of every frame. Phones do not record at a constant rate.

    What was trimmed on the phone may still be in the file, marked to be discarded.
    """
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        raise ValueError("Falta ffmpeg. Instálalo y abre otra terminal")
    entries = "stream=width,height:stream_side_data=rotation:packet=pts_time,flags"
    order = ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", entries]
    result = subprocess.run([*order, "-of", "json", str(path)], capture_output=True, text=True)  # noqa: S603
    if result.returncode != 0:
        raise ValueError(f"No se puede leer el vídeo {path}: {result.stderr.strip()}")
    found = json.loads(result.stdout)
    stream = found["streams"][0]
    size = (stream["width"], stream["height"])
    turned = any(abs(data.get("rotation", 0)) == 90 for data in stream.get("side_data_list", []))
    shown = [packet for packet in found["packets"] if "D" not in packet["flags"]]
    times = np.sort([float(packet["pts_time"]) for packet in shown])
    return Video(path, *(size[::-1] if turned else size), times)


def overlap(moved: np.ndarray, size: tuple[int, int]) -> float:
    """How much of the view is still shared after an affine movement. Getting closer counts too."""
    width, height = size
    frame = np.array([[0, 0], [width, 0], [width, height], [0, height]], np.float32)
    there = (frame @ moved[:, :2].T + moved[:, 2]).astype(np.float32)
    area, _ = cv2.intersectConvexConvex(frame, there)
    return float(area) / max(width * height, abs(cv2.contourArea(there)), 1.0)


class Follower:
    """What is left of a kept frame in the ones that come after it."""

    def __init__(self, image: np.ndarray, gap: float) -> None:
        points = cv2.goodFeaturesToTrack(image, 200, 0.01, 8)
        self.there = np.zeros((0, 2), np.float32) if points is None else points.reshape(-1, 2)
        self.here, self.count, self.image = self.there, len(self.there), image
        self.gap, self.age = gap, 0

    def look(self, image: np.ndarray) -> tuple[float, float, np.ndarray | None]:
        """Of the view and of the points, how much is left; and how the view has moved."""
        self.age += 1
        if self.count < FEW:
            left = float(self.age * self.gap < BLIND)
            return left, left, None
        size = image.shape[1], image.shape[0]
        if len(self.here):
            found, status, _ = cv2.calcOpticalFlowPyrLK(
                self.image, image, self.here[:, None], None, winSize=(15, 15)
            )
            found = found[:, 0]
            good = (status[:, 0] == 1) & np.all((found >= 0) & (found < size), axis=1)
            self.there, self.here = self.there[good], found[good]
        self.image = image
        if len(self.here) < FEW - 2:
            return 0.0, 0.0, None
        move, fits = cv2.estimateAffinePartial2D(self.there, self.here, ransacReprojThreshold=4)
        if move is None or fits.sum() < FEW - 2:
            return 0.0, 0.0, None
        return overlap(move, size), float(fits.sum()) / self.count, move


def choose(images: Iterable[np.ndarray], gap: float, last: int | None = None) -> Iterator[Kept]:
    """The sharpest frame each time that little is left of the last one that was kept.

    With `last`, the one kept before, `images` starts at it. Going round a table the view stays in
    place, but its points no longer move as one: from another side it is not recognised later.
    """
    source = enumerate(images, last or 0)
    ahead: deque[tuple[int, np.ndarray, float]] = deque()

    def coming() -> Iterator[tuple[int, np.ndarray, float]]:
        while True:
            if ahead:
                yield ahead.popleft()
            elif (following := next(source, None)) is None:
                return
            else:
                index, image = following
                yield index, image, float(cv2.Laplacian(image, cv2.CV_32F).var())

    def pick(some: Sequence[tuple[int, np.ndarray, float]]) -> tuple[int, int]:
        """The sharpest one's place, and how many before it were clearly worse."""
        best = max(range(len(some)), key=lambda place: some[place][2])
        return best, sum(sharp < 0.85 * some[best][2] for _, _, sharp in some[:best])

    stream = coming()
    first = [one for _, one in zip(range(AROUND if last is None else 1), stream, strict=False)]
    if not first:
        return
    best, blurry = pick(first)
    if last is None:
        yield Kept(first[best][0], None, blurry)
    ahead.extend(first[best + 1 :])
    follower = Follower(first[best][1], gap)
    recent: list = []
    waiting: list = []
    moves: dict[int, np.ndarray | None] = {}
    for one in stream:
        index, image, _ = one
        view, points, moves[index] = follower.look(image)
        must = view < VIEW[1] or points < POINTS[1] or len(waiting) * gap > PATIENCE
        if not must:
            if waiting or view < VIEW[0] or points < POINTS[0]:
                waiting.append(one)
            else:
                recent = [*recent[1 - AROUND :], one]
            continue
        some = waiting or recent or [one]
        best, blurry = pick(some)
        yield Kept(some[best][0], moves[some[best][0]], blurry)
        ahead.extendleft(reversed(some[best + 1 :] + ([one] if some[-1] is not one else [])))
        follower = Follower(some[best][1], gap)
        recent, waiting, moves = [], [], {}
    if waiting:
        best, blurry = pick(waiting)
        yield Kept(waiting[best][0], moves[waiting[best][0]], blurry)


def thumbnails(video: Video, first: int, last: int) -> Iterator[np.ndarray]:
    """From frame `first` to the one before `last`, tiny and grey, without touching the disk."""
    width, height = video.size_at(THUMBNAIL)
    start, end = video.times[first] - video.gap / 3, video.times[last - 1] + video.gap / 3
    order = reading(video, start, end)
    order += ["-vf", f"select='between(t,{start:.5f},{end:.5f})',scale={width}:{height}:flags=area"]
    count = 0
    for image in raw_pictures([*order, "-pix_fmt", "gray", "-"], (height, width)):
        count += 1
        yield image
    if count != last - first:
        raise ValueError(f"El vídeo {video.path} no devuelve todos sus fotogramas")


def reading(video: Video, start: float, end: float) -> list[str]:
    """ffmpeg's order to go through a stretch of the video, with some room on both sides."""
    order = ["ffmpeg", "-v", "error", "-copyts", "-ss", f"{max(start - video.gap, 0):.5f}"]
    if max(video.width, video.height) > FULL_HD:
        order += ["-hwaccel", "auto"]  # if there is no card for it, ffmpeg goes on without one
    order += ["-to", f"{end + video.gap:.5f}", "-i", str(video.path)]
    return [*order, "-fps_mode", "passthrough", "-f", "rawvideo"]


def raw_pictures(order: Sequence[str], shape: tuple[int, ...]) -> Iterator[np.ndarray]:
    with subprocess.Popen(order, stdout=subprocess.PIPE) as process:  # noqa: S603
        assert process.stdout  # noqa: S101
        while len(data := process.stdout.read(int(np.prod(shape)))) == np.prod(shape):
            yield np.frombuffer(data, np.uint8).reshape(shape)


def pictures(
    video: Video, indexes: Sequence[int], width: int = WORKING_WIDTH
) -> Iterator[tuple[int, np.ndarray]]:
    """The chosen frames, in BGR. They only exist in memory."""
    width, height = video.size_at(width)
    for first in range(0, len(indexes), 40):
        group = list(indexes[first : first + 40])
        moments, near = video.times[group], video.gap / 3
        wanted = "+".join(f"between(t,{t - near:.5f},{t + near:.5f})" for t in moments)
        order = reading(video, moments[0], moments[-1])
        order += ["-vf", f"select='{wanted}',scale={width}:{height}:flags=area"]
        order += ["-pix_fmt", "bgr24", "-"]
        found = 0
        for index, image in zip(group, raw_pictures(order, (height, width, 3)), strict=False):
            found += 1
            yield index, image
        if found != len(group):
            raise ValueError(f"El vídeo {video.path} no devuelve {len(group) - found} fotogramas")
