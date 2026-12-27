"""Which frames are compared with each other."""

import numpy as np

from office_scan.geometry import turn_about_up
from office_scan.pairs import biggest_group, confirmed, lookalikes, neighbours, summaries

RNG = np.random.default_rng(3)


def test_each_frame_is_compared_with_the_ones_that_follow() -> None:
    pairs = neighbours(20, following=3)
    assert (0, 3) in pairs and (0, 4) not in pairs
    assert (17, 19) in pairs
    assert len(pairs) == len(set(pairs)) == 17 * 3 + 2 + 1


def test_coming_back_to_a_place_is_noticed() -> None:
    """A walk through ten places that ends where it started."""
    places = [RNG.integers(0, 255, (120, 128), np.uint8) for _ in range(10)]
    walk = [*range(10), 0]
    seen = [
        np.clip(places[place] + RNG.normal(0, 6, (120, 128)), 0, 255).astype(np.uint8)
        for place in walk
    ]
    assert (0, 10) in lookalikes(summaries(lambda: seen), count=1, apart=4)


def test_frames_close_in_time_are_not_lookalikes_and_a_bare_wall_does_not_break_it() -> None:
    seen = [RNG.integers(0, 255, (90, 128), np.uint8) for _ in range(12)]
    seen[5] = np.zeros((0, 128), np.uint8)
    pairs = lookalikes(summaries(lambda: seen), count=2, apart=3)
    assert pairs
    assert all(b - a > 3 for a, b in pairs)


def test_a_video_in_the_dark_does_not_break_it_either() -> None:
    dark = [np.zeros((0, 128), np.uint8) for _ in range(12)]
    assert all(b - a > 3 for a, b in lookalikes(summaries(lambda: dark), count=2, apart=3))


def test_a_pair_that_the_ones_around_deny_is_left_out() -> None:
    """A flat wall can be seen turned in two ways, and two desks that are alike, as the same one."""
    angles = np.cumsum(RNG.uniform(0.05, 0.2, 14))
    turns = {(a, b): turn_about_up(angles[b] - angles[a]) for a, b in neighbours(14, following=4)}
    wrong = {(2, 4), (5, 8), (9, 10)}
    for a, b in wrong:
        turns[a, b] = turn_about_up(angles[a] - angles[b])
    alone = {(0, 13): turn_about_up(1.0)}  # with nobody to ask
    assert confirmed(turns | alone, exact=set()) == turns.keys() - wrong
    assert confirmed(turns | alone, exact={(0, 13), (2, 4)}) == turns.keys() - wrong | {(0, 13)}


def test_the_biggest_group_is_the_one_with_most_frames_tied_to_each_other() -> None:
    ties = [(8, 9), (9, 10), (0, 3), (3, 1), (1, 2), (5, 6)]
    assert biggest_group(12, ties) == {0, 1, 2, 3}
    assert biggest_group(12, []) == {0}
