"""Which frames are compared with each other."""

import numpy as np

from office_scan.geometry import turn_about_up
from office_scan.pairs import confirmed, groups, lookalikes, neighbours, summaries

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
    assert confirmed(turns | alone) == turns.keys() - wrong


def test_far_apart_in_time_most_of_the_ones_around_have_to_agree() -> None:
    """Two desks of the same model give several wrong pairs, and they agree with each other."""
    steady = {(a, b): np.eye(3) for a, b in neighbours(40, following=4)}
    back = {(a, b): np.eye(3) for a in range(3, 9) for b in (31, 32)}
    wrong = {(a, b): turn_about_up(1.0) for a in (6, 7) for b in (31, 32)}
    assert confirmed(steady | back | wrong) == (steady | back).keys() - wrong.keys()


def test_one_frame_alone_does_not_tie_two_moments_far_apart() -> None:
    """Who comes back to a place sees it in several frames, both the first time and the second."""
    steady = {(a, b): np.eye(3) for a, b in neighbours(40, following=4)}
    back = {pair: np.eye(3) for pair in [(5, 30), (6, 30), (7, 30), (5, 31), (6, 31)]}
    assert confirmed(steady | back) == steady.keys() | back.keys()
    mistaken = {(5, b): turn_about_up(1.0) for b in (30, 31, 32)}
    assert confirmed(steady | mistaken) == steady.keys()
    # The one next to it says the same, but nothing else backs that one either.
    helped = mistaken | {(4, 30): turn_about_up(1.0)}
    assert confirmed(steady | helped) == steady.keys()
    assert confirmed(steady | back | {(20, b): np.eye(3) for b in (36, 37, 38)}) == (
        steady.keys() | back.keys()
    )


def test_what_is_tied_together_makes_a_group_even_in_a_chain() -> None:
    ties = [(8, 9), (9, 10), (0, 3), (3, 1), (1, 2), (5, 5)]
    assert groups(ties) == [{0, 1, 2, 3}, {8, 9, 10}, {5}]
    assert groups([]) == []
