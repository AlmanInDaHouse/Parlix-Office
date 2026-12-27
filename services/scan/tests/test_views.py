"""What is left out of the cameras that COLMAP gives. Invented walks."""

import numpy as np

from office_scan.views import steady


def walk(count: int = 40) -> tuple[np.ndarray, np.ndarray]:
    """Straight ahead at one metre each second, two frames each second, with a hand that shakes."""
    times = np.arange(count) / 2
    eyes = np.column_stack([times, np.full(count, 1.4), np.zeros(count)])
    return eyes + np.random.default_rng(2).normal(0, 0.03, eyes.shape), times


def test_a_frame_that_jumps_away_and_back_is_left_out() -> None:
    eyes, times = walk()
    eyes[17] += (0, 0, 2.3)
    assert np.flatnonzero(~steady(eyes, times)).tolist() == [17]


def test_the_first_and_the_last_frame_can_be_wrong_too() -> None:
    eyes, times = walk()
    eyes[0] += (0, 3, 0)
    eyes[-1] += (0, 0, -3)
    assert np.flatnonzero(~steady(eyes, times)).tolist() == [0, 39]


def test_a_corner_and_a_stretch_without_frames_are_not_jumps() -> None:
    eyes, times = walk()
    eyes[20:] = eyes[20] + np.column_stack([np.zeros(20), np.zeros(20), np.arange(20) / 2])
    times[30:] += 8
    eyes[30:, 2] += 7
    assert steady(eyes, times).all()


def test_the_size_of_the_reconstruction_does_not_matter() -> None:
    eyes, times = walk()
    eyes[17] += (0, 0, 2.3)
    assert np.array_equal(steady(eyes, times), steady(eyes * 0.02, times))
