"""Which frames of a video are worth keeping. Invented walls and movements, no video."""

import itertools
from collections.abc import Iterable, Sequence
from pathlib import Path

import cv2
import numpy as np

from office_scan.frames import Kept, Video, choose, overlap, reading

WIDTH, HEIGHT = SIZE = (240, 136)
GAP = 1 / 30
RNG = np.random.default_rng(5)
WALL = cv2.resize(RNG.integers(40, 215, (60, 500), np.uint8), (2000, 240))
BEHIND = cv2.resize(RNG.integers(40, 215, (60, 500), np.uint8), (2000, 240))


def view(left: float, wall: np.ndarray = WALL) -> np.ndarray:
    """What is seen of a wall from `left` on, in pixels."""
    moved = np.array([[1, 0, -left], [0, 1, 0]], float)
    return cv2.warpAffine(wall[:HEIGHT], moved, SIZE)


def pan(speeds: Iterable[float]) -> list[np.ndarray]:
    return [view(500 + left) for left in itertools.accumulate(speeds)]


def kept(images: Sequence[np.ndarray]) -> list[int]:
    return [one.index for one in choose(images, GAP)]


def test_a_still_camera_gives_one_frame() -> None:
    assert len(kept(pan([0] * 90))) == 1


def test_neighbours_always_share_most_of_the_view() -> None:
    found = kept(pan([3] * 200))
    for before, after in itertools.pairwise(found):
        moved = np.array([[1, 0, -3.0 * (after - before)], [0, 1, 0]])
        assert 0.6 < overlap(moved, SIZE) < 0.95
    assert found[-1] > 170


def test_going_and_coming_back_is_not_new() -> None:
    assert len(kept(pan(([0.5] * 20 + [-0.5] * 20) * 3))) == 1


def test_the_sharpest_of_the_neighbourhood_wins() -> None:
    images = pan([3] * 200)
    images = [
        image if index % 3 == 0 else cv2.GaussianBlur(image, (0, 0), 2)
        for index, image in enumerate(images)
    ]
    found = list(choose(images, GAP))
    assert len(found) > 5 and all(one.index % 3 == 0 for one in found)
    assert sum(one.blurry for one in found) > 0


def test_it_says_how_the_view_has_moved_since_the_one_before() -> None:
    first, *rest = list(choose(pan([3] * 100), GAP))
    assert first.move is None and rest
    for before, after in itertools.pairwise([first, *rest]):
        assert after.move is not None
        expected = [[1, 0, -3 * (after.index - before.index)], [0, 1, 0]]
        assert np.allclose(after.move, expected, atol=0.5)


def test_going_round_something_is_new_although_the_view_stays_in_place() -> None:
    """What is near goes one way and what is far the other, and nothing leaves the picture."""
    images = []
    for number in range(120):
        strips = [view(500 + speed * number)[top : top + 17] for top, speed in LAYERS]
        images.append(np.vstack(strips))
    found = kept(images)
    assert len(found) >= 4
    assert max(np.diff(found)) <= 45


LAYERS = [(17 * number, 0.1 * (2 * number - 7)) for number in range(8)]


def test_a_door_frame_that_hides_the_view_gives_one_with_both_sides() -> None:
    images = []
    for number in range(60):
        edge = int(np.clip((number - 20) * 12, 0, WIDTH))  # it takes two thirds of a second
        image = view(500)
        image[:, :edge] = view(500, BEHIND)[:, :edge]
        image[:, max(edge - 12, 0) : edge] = 128
        images.append(image)
    halfway = [number for number in kept(images) if 25 < number < 37]
    assert halfway


def test_losing_the_track_keeps_a_frame_on_each_side() -> None:
    images = pan([0.5] * 30) + [view(500 + number / 2, BEHIND) for number in range(30)]
    found = kept(images)
    assert any(24 <= index < 30 for index in found)
    assert any(30 <= index < 40 for index in found)


def test_in_the_dark_only_a_few_are_kept() -> None:
    assert 1 < len(kept([np.zeros((HEIGHT, WIDTH), np.uint8)] * 90)) < 15


def test_it_goes_on_from_the_last_one_that_was_kept() -> None:
    images = pan(3 + np.sin(np.arange(150) / 9))
    whole = list(choose(images, GAP))
    for start in (0, 3, len(whole) - 1):
        last = whole[start].index
        assert_same(list(choose(images[last:], GAP, last)), whole[start + 1 :])


def assert_same(some: Sequence[Kept], others: Sequence[Kept]) -> None:
    assert [(one.index, one.blurry) for one in some] == [(one.index, one.blurry) for one in others]
    for one, other in zip(some, others, strict=True):
        assert one.move is not None and other.move is not None
        assert np.array_equal(one.move, other.move)


def test_only_a_4k_video_goes_through_the_graphics_card() -> None:
    """It reads one twice as fast as the processor, but smaller ones, slower."""
    for width, height, card in ((3840, 2160, True), (2160, 3840, True), (1920, 1080, False)):
        video = Video(Path("video.mp4"), width, height, np.arange(30) / 30)
        assert ("-hwaccel" in reading(video, 0.1, 0.2)) == card
