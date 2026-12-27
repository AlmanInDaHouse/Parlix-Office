"""First step: from the video to redacted frames. Nothing after this ever opens the video."""

import io
import itertools
import json
from collections.abc import Sequence
from dataclasses import astuple
from pathlib import Path

import cv2
import numpy as np

from office_scan import frames, redact
from office_scan.job import Job, write_whole
from office_scan.redact import Detector, Region

FRAMES, MASKS, REGIONS = "fotogramas", "mascaras", "regiones.json"
FIRST_LOOK = "vistazo.npz"
# Frames of the video in the first look, a minute of it, and chosen ones after that, between
# one moment to give way and the next.
STRETCH, CHUNK = 1800, 40
# What a frame shows is covered too in this many frames before and after it.
AROUND = 2


def read(folder: Path) -> dict:
    return json.loads((folder / f"{FRAMES}.json").read_text("utf-8"))


def gather(job: Job, detectors: Sequence[Detector]) -> None:
    video = frames.probe(Path(job.inputs["video"]))
    chosen, listing = job.folder / f"{FRAMES}.json", job.folder / REGIONS
    if not chosen.exists():
        write_whole(chosen, json.dumps(select(job, video)))
    note = read(job.folder)
    for name in (FRAMES, MASKS):
        (job.folder / name).mkdir(exist_ok=True)
    seen: list[list] = json.loads(listing.read_text("utf-8")) if listing.exists() else []
    found, count = regions(seen), len(note["kept"])
    # The frames wait in memory for what the next ones will show.
    waiting: dict[int, np.ndarray] = {}
    for first in range(len(found), count, CHUNK):
        job.breathe()
        some = range(first, min(first + CHUNK, count))
        kept = [note["kept"][number] for number in some]
        for number, (_, image) in zip(
            some, frames.pictures(video, kept, frames.SEARCHING_WIDTH), strict=True
        ):
            found.append(search(image, detectors, note["size"][0]))
            waiting[number] = shrunk(image, note["size"])
            if number - AROUND in waiting:
                keep(job, note, found, number - AROUND, waiting.pop(number - AROUND))
        write_whole(listing, json.dumps([[astuple(one) for one in each] for each in found]))
    for number, image in waiting.items():
        keep(job, note, found, number, image)
    # The ones that were waiting when a turn was cut have to be read again.
    names = [job.folder / FRAMES / name for name in note["names"]]
    missing = [number for number, place in enumerate(names) if not place.exists()]
    for first in range(0, len(missing), CHUNK):
        job.breathe()
        some = missing[first : first + CHUNK]
        images = frames.pictures(video, [note["kept"][number] for number in some])
        for number, (_, image) in zip(some, images, strict=True):
            keep(job, note, found, number, image)


def search(image: np.ndarray, detectors: Sequence[Detector], width: int) -> list[Region]:
    """What is private in a frame, for when it is `width` pixels wide."""
    scale = width / image.shape[1]
    change = np.array([[scale, 0, 0], [0, scale, 0]])
    return [one.moved(change, scale) for detect in detectors for one in detect(image)]


def shrunk(image: np.ndarray, size: Sequence[int]) -> np.ndarray:
    return cv2.resize(image, tuple(size), interpolation=cv2.INTER_AREA)


def keep(
    job: Job, note: dict, found: Sequence[Sequence[Region]], number: int, image: np.ndarray
) -> None:
    """Saves a frame, covering also what only the ones around it have seen."""
    near = list(found[number])
    for other in range(max(number - AROUND, 0), min(number + AROUND + 1, len(found))):
        moved = between(note["moves"], other, number) if other != number else None
        if moved is not None:
            near += redact.carried(found[other], moved)
    picture = redact.redact(image, (), also=near)
    name = note["names"][number]
    mask = job.folder / MASKS / f"{name}.png"
    redact.save_mask(picture.regions, tuple(note["size"]), mask)
    redact.save(picture, job.folder / FRAMES / name)


def regions(found: Sequence[Sequence[Sequence]]) -> list[list[Region]]:
    """What each frame had to cover, as it is written down in REGIONS."""
    return [
        [Region(kind, tuple(map(tuple, corners)), margin) for kind, corners, margin in one]
        for one in found
    ]


def look_over(job: Job, video: frames.Video) -> tuple[np.ndarray, np.ndarray]:
    """How sharp each frame of the video is, and how the view moves from the one before."""
    saved = job.folder / FIRST_LOOK
    sharpness, steps = np.zeros(0), np.zeros((0, 2, 3))
    if saved.exists():
        with np.load(saved) as found:
            sharpness, steps = found["sharpness"], found["steps"]
    for first in range(len(sharpness), len(video.times), STRETCH):
        job.breathe()
        more = frames.glance(video, first, min(first + STRETCH, len(video.times)))
        sharpness = np.concatenate([sharpness, more[0]])
        steps = np.concatenate([steps, more[1]])
        content = io.BytesIO()
        np.savez(content, sharpness=sharpness, steps=steps)
        write_whole(saved, content.getvalue())
    return sharpness, steps


def select(job: Job, video: frames.Video) -> dict:
    thumb = video.size_at(frames.THUMBNAIL)
    size = video.size_at(frames.WORKING_WIDTH)
    sharpness, steps = look_over(job, video)
    choice = frames.choose(sharpness, steps, thumb)
    return {
        "kept": choice.kept,
        "times": video.times[choice.kept].tolist(),
        "names": [f"{index:06}.jpg" for index in choice.kept],
        "moves": moves(steps, choice.kept, size[0] / thumb[0]),
        "size": size,
        "seconds": video.seconds,
        "blurry": choice.blurry,
        "repeated": choice.repeated,
    }


def moves(steps: np.ndarray, kept: Sequence[int], scale: float) -> list[list | None]:
    """How the view moves between each kept frame and the next, in pixels of the working size."""
    result: list[list | None] = []
    for before, after in itertools.pairwise(kept):
        moved = np.eye(3)
        for step in steps[before + 1 : after + 1]:
            moved = np.vstack([step, [0, 0, 1]]) @ moved
        moved[:2, 2] *= scale
        result.append(moved[:2].tolist() if np.isfinite(moved).all() else None)
    return result


def between(moves: Sequence[list | None], start: int, end: int) -> np.ndarray | None:
    """How the view moves from one kept frame to another, 2×3, or None if the track was lost."""
    total = np.eye(3)
    for step in moves[min(start, end) : max(start, end)]:
        if step is None:
            return None
        total = np.vstack([step, [0, 0, 1]]) @ total
    return (total if start < end else np.linalg.inv(total))[:2]
