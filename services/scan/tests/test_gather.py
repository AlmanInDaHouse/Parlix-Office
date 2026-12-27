"""The first step, from end to end, with a two second video made on the spot."""

import subprocess
from collections.abc import Callable, Iterator, Sequence
from contextlib import nullcontext, suppress
from pathlib import Path

import cv2
import numpy as np
import pytest

from office_scan import frames, gather
from office_scan.job import Job, OutOfTime
from office_scan.redact import Region, load

SIZE = (320, 180)
PAPER = (150, 60, 200, 120)  # where the secret is in the first frame; it moves with the view
SPEED = 3


@pytest.fixture(scope="module")
def clip(tmp_path_factory: pytest.TempPathFactory) -> Path:
    rng = np.random.default_rng(3)
    wall = cv2.resize(rng.integers(60, 190, (60, 160), np.uint8), (640, 240))
    wall = np.repeat(wall[..., None], 3, axis=2)
    left, top, right, bottom = PAPER
    wall[top:bottom, left:right] = (0, 0, 255)
    wall[top:bottom:6, left:right] = wall[top + 1 : bottom : 6, left:right] = (0, 255, 255)
    path = tmp_path_factory.mktemp("grabado") / "video.mp4"
    order = ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "320x180"]
    order += ["-r", "30", "-i", "-", "-pix_fmt", "yuv444p", "-crf", "12", str(path)]
    views = [wall[:180, SPEED * number :][:, :320] for number in range(50)]
    data = b"".join(view.tobytes() for view in views)
    subprocess.run(order, input=data, check=True)  # noqa: S603
    return path


def test_a_video_trimmed_on_the_phone_only_has_what_is_left(clip: Path, tmp_path: Path) -> None:
    """The phone hides the beginning, but it stays in the file."""
    trimmed = tmp_path / "recortado.mp4"
    order = ["ffmpeg", "-v", "error", "-ss", "0.6", "-i", str(clip), "-c", "copy", str(trimmed)]
    subprocess.run(order, check=True)  # noqa: S603
    video = frames.probe(trimmed)
    assert len(video.times) == 32 and video.times[0] >= 0
    assert len(list(frames.thumbnails(video, 0, 32))) == 32
    assert len(list(frames.thumbnails(video, 20, 32))) == 12
    assert [index for index, _ in frames.pictures(video, [0, 9, 31])] == [0, 9, 31]


def test_the_first_look_can_be_cut_and_nothing_changes(
    clip: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(gather, "STRETCH", 0.4)
    video = frames.probe(clip)
    whole = gather.select(Job(tmp_path / "entero", ("fotogramas",)), video)
    for cut in (True, True, False):
        job = Job(tmp_path / "a-trozos", ("fotogramas",))
        monkeypatch.setattr(job, "breathe", time_for_one())
        with pytest.raises(OutOfTime) if cut else nullcontext():
            pieces = gather.select(job, video)
    assert whole == pieces
    assert len(whole["kept"]) == len(whole["moves"]) + 1 >= 3
    for gap, move in zip(np.diff(whole["kept"]), whole["moves"], strict=True):
        assert np.allclose(move, [[1, 0, -SPEED * gap], [0, 1, 0]], atol=0.5)


def time_for_one() -> Callable[[], None]:
    """Enough for one piece of work, and no more."""
    over = iter([False, True])

    def breathe() -> None:
        if next(over):
            raise OutOfTime

    return breathe


def forgetful(image: np.ndarray) -> list[Region]:
    """Sees the paper by its colour, except in one frame of each two."""
    forgetful.calls += 1
    rows, cols = np.nonzero((image[..., 2] > 200) & (image[..., 0] < 60))
    if forgetful.calls % 2 == 0 or not len(rows):
        return []
    return [Region.box("paper", cols.min(), rows.min(), cols.max() + 1, rows.max() + 1)]


@pytest.mark.parametrize("cuts", [False, True])
def test_no_frame_in_the_folder_shows_what_was_private(
    clip: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, cuts: bool
) -> None:
    forgetful.calls = 0
    monkeypatch.setattr(gather, "CHUNK", 2)
    for _ in range(9 if cuts else 0):
        job = Job(tmp_path / "escaneo", ("fotogramas",))
        job.use(video=str(clip))
        monkeypatch.setattr(job, "breathe", time_for_one())
        with suppress(OutOfTime):
            gather.gather(job, [forgetful])
    job = Job(tmp_path / "escaneo", ("fotogramas",))
    job.use(video=str(clip))
    job.run("fotogramas", lambda job: gather.gather(job, [forgetful]))
    note = gather.read(job.folder)
    assert len(note["names"]) >= 3
    assert len(note["kept"]) + note["blurry"] + note["repeated"] == 50
    pictures = {path for path in job.folder.rglob("*") if path.suffix in (".jpg", ".png")}
    assert pictures == {
        job.folder / folder / f"{name}{end}"
        for name in note["names"]
        for folder, end in ((gather.FRAMES, ""), (gather.MASKS, ".png"))
    }
    for index, name in zip(note["kept"], note["names"], strict=True):
        image = load(job.folder / gather.FRAMES / name)
        left, top, right, bottom = PAPER
        there = image[top:bottom, max(left - SPEED * index, 0) : max(right - SPEED * index, 0)]
        if there.shape[1] > 10:
            assert there[..., 1].astype(float).std(axis=0).max() < 25, name


def test_the_video_is_read_twice_and_no_more(
    clip: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Once to choose the frames and once for the rest. In 4K it is what takes longest."""
    asked = []
    pictures = frames.pictures

    def watched(video: frames.Video, some: Sequence[int], *more: int) -> Iterator:
        asked.extend(some)
        return pictures(video, some, *more)

    monkeypatch.setattr(frames, "pictures", watched)
    job = Job(tmp_path / "escaneo", ("fotogramas",))
    job.use(video=str(clip))
    gather.gather(job, [forgetful])
    assert sorted(asked) == gather.read(job.folder)["kept"]


def test_movements_are_chained_in_both_directions() -> None:
    right, down = [[1, 0, 10], [0, 1, 0]], [[1, 0, 0], [0, 1, 7]]
    there = gather.between([right, down, None], 0, 2)
    assert there is not None and np.allclose(there[:, 2], (10, 7))
    back = gather.between([right, down, None], 2, 0)
    assert back is not None and np.allclose(back[:, 2], (-10, -7))
    assert gather.between([right, down, None], 1, 3) is None
