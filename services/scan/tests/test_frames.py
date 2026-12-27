"""Which frames of a video are worth keeping. Invented camera movements, no video."""

from pathlib import Path

import numpy as np

from office_scan.frames import Video, choose, overlap, reading

SIZE = (480, 270)


def pan(pixels: float, count: int) -> np.ndarray:
    step = np.array([[1, 0, -pixels], [0, 1, 0]], float)
    return np.repeat(step[None], count, axis=0)


def test_a_still_camera_gives_one_frame() -> None:
    choice = choose(np.ones(90), pan(0, 90), SIZE)
    assert len(choice.kept) == 1
    assert choice.repeated == 89


def test_neighbours_always_share_most_of_the_view() -> None:
    choice = choose(np.ones(300), pan(5, 300), SIZE)
    for before, after in zip(choice.kept[:-1], choice.kept[1:], strict=True):
        moved = np.array([[1, 0, -5.0 * (after - before)], [0, 1, 0]])
        assert 0.7 < overlap(moved, SIZE) < 0.95
    assert choice.kept[-1] > 270


def test_going_and_coming_back_is_not_new() -> None:
    there_and_back = np.concatenate([pan(1, 20), pan(-1, 20)] * 5)
    assert len(choose(np.ones(200), there_and_back, SIZE).kept) == 1


def test_the_sharpest_of_the_neighbourhood_wins() -> None:
    sharpness = np.where(np.arange(300) % 3 == 0, 1.0, 0.2)
    choice = choose(sharpness, pan(5, 300), SIZE)
    assert all(index % 3 == 0 for index in choice.kept)
    assert choice.blurry > 0


def test_everything_is_counted() -> None:
    choice = choose(np.random.default_rng(1).random(300), pan(4, 300), SIZE)
    assert len(choice.kept) + choice.repeated + choice.blurry == 300


def test_only_a_4k_video_goes_through_the_graphics_card() -> None:
    """It reads one twice as fast as the processor, but smaller ones, slower."""
    for width, height, card in ((3840, 2160, True), (2160, 3840, True), (1920, 1080, False)):
        video = Video(Path("video.mp4"), width, height, np.arange(30) / 30)
        assert ("-hwaccel" in reading(video, 0.1, 0.2)) == card


def test_losing_the_track_keeps_a_frame_on_each_side() -> None:
    steps = pan(1, 60)
    steps[30] = np.nan
    kept = choose(np.ones(60), steps, SIZE).kept
    assert any(25 <= index < 30 for index in kept)
    assert any(30 <= index < 40 for index in kept)
