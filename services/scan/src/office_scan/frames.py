"""From a long video to the few frames worth working with: sharp, new and with enough in common."""

import json
import shutil
import subprocess
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

# Widths, in pixels: to compare frames, to look for what is private, and to work and save.
THUMBNAIL = 480
SEARCHING_WIDTH = 1920
WORKING_WIDTH = 1280
# How much of the view must be new to keep another frame, and frames to choose from around a cut.
NEW = 0.24
AROUND = 6
# Above this width a graphics card reads the video twice as fast as the processor. Below, slower.
FULL_HD = 1920
# Frames looked at before the first one that counts, to know how the hand was moving.
RUN_UP = 15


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
class Choice:
    kept: list[int]
    blurry: int
    repeated: int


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


def choose(
    sharpness: np.ndarray, steps: np.ndarray, size: tuple[int, int], new: float = NEW
) -> Choice:
    """The sharpest frame each time that enough of the view is new.

    `steps[i]` is the affine movement, 2×3, from frame i-1 to frame i; NaN if the track was lost.
    """
    count, kept, blurry = len(sharpness), [], 0
    lost = np.isnan(steps).any(axis=(1, 2))

    def pick(first: int, last: int) -> int:
        nonlocal blurry
        kept.append(first + int(np.argmax(sharpness[first:last])))
        blurry += int(np.sum(sharpness[first:last] < 0.85 * sharpness[kept[-1]]))
        return kept[-1]

    start = 0
    while start < count:
        cuts = np.flatnonzero(lost[start + 1 : start + AROUND])
        here = pick(start, min(start + 1 + int(cuts[0]) if len(cuts) else start + AROUND, count))
        start = count
        moved, near, index = np.eye(3), None, here + 1
        while index < count:
            if lost[index]:
                first = near or max(here + 1, index - AROUND + 1)
                if first < index:
                    pick(first, index)
                start = index
                break
            moved = np.vstack([steps[index], [0, 0, 1]]) @ moved
            shared = overlap(moved[:2], size)
            if near is None and shared < 1 - 0.6 * new:
                near = index
            if near is not None and shared < 1 - 1.4 * new:
                here = pick(near, index) if index > near else pick(near, near + 1)
                moved, near, index = np.eye(3), None, here
            index += 1
        else:
            if near is not None:
                pick(near, count)
    return Choice(kept, blurry, count - len(kept) - blurry)


def thumbnails(video: Video, first: int, last: int) -> Iterator[np.ndarray]:
    """From frame `first` to the one before `last`, tiny and grey, without touching the disk."""
    width, height = video.size_at(THUMBNAIL)
    start, end = video.times[first] - video.gap / 3, video.times[last - 1] + video.gap / 3
    order = reading(video, start, end)
    order += ["-vf", f"select='between(t,{start:.5f},{end:.5f})',scale={width}:{height}:flags=area"]
    yield from raw_pictures([*order, "-pix_fmt", "gray", "-"], (height, width))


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


def glance(video: Video, first: int = 0, last: int | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Sharpness of each frame, and how the view moves from the one before."""
    last = len(video.times) if last is None else last
    run_up = min(first, RUN_UP)
    sharpness, steps = [], []
    before, unknown = None, np.full((2, 3), np.nan)
    guesses = 0
    for image in thumbnails(video, first - run_up, last):
        sharpness.append(float(cv2.Laplacian(image, cv2.CV_32F).var()))
        step = movement(before, image) if before is not None else None
        if step is None and steps and guesses < 15:
            # A bare wall has nothing to follow: suppose that the hand goes on as it was.
            step, guesses = steps[-1], guesses + 1
        elif step is not None:
            guesses = 0
        steps.append(unknown if step is None else step)
        before = image
    if len(sharpness) != run_up + last - first:
        raise ValueError(f"El vídeo {video.path} no devuelve todos sus fotogramas")
    return np.array(sharpness)[run_up:], np.array(steps).reshape(-1, 2, 3)[run_up:]


def movement(before: np.ndarray, after: np.ndarray) -> np.ndarray | None:
    points = cv2.goodFeaturesToTrack(before, 200, 0.01, 8)
    if points is None or len(points) < 12:
        return None
    found, status, _ = cv2.calcOpticalFlowPyrLK(before, after, points, None, winSize=(15, 15))
    good = status[:, 0] == 1
    if good.sum() < 12:
        return None
    step, inliers = cv2.estimateAffinePartial2D(points[good], found[good], ransacReprojThreshold=2)
    return step if step is not None and inliers.sum() >= 10 else None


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
