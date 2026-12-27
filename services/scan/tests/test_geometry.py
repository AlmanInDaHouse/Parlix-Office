"""Turning a loose reconstruction into something level, square and in metres. Invented points."""

import numpy as np
import pytest

from office_scan.geometry import apply, level, similarity, square_turn, turn_about_up

RNG = np.random.default_rng(5)


def rotation(degrees: tuple[float, float, float]) -> np.ndarray:
    x, y, z = np.radians(degrees)
    about_x = np.array([[1, 0, 0], [0, np.cos(x), -np.sin(x)], [0, np.sin(x), np.cos(x)]])
    about_z = np.array([[np.cos(z), -np.sin(z), 0], [np.sin(z), np.cos(z), 0], [0, 0, 1]])
    return about_z @ turn_about_up(y) @ about_x


def test_finds_the_similarity_that_was_applied() -> None:
    there = RNG.normal(size=(40, 3))
    scale, turn, move = 2.5, rotation((20, -70, 130)), np.array([3.0, -1.0, 8.0])
    here = apply((scale, turn, move), there)
    found = similarity(there, here)
    assert found[0] == pytest.approx(scale)
    assert np.allclose(apply(found, there), here)


def test_a_mirror_is_not_a_similarity() -> None:
    there = RNG.normal(size=(40, 3))
    _, turn, _ = similarity(there, there * (-1, 1, 1))
    assert np.linalg.det(turn) == pytest.approx(1)


def test_without_scale_the_error_of_scale_stays_in_sight() -> None:
    there = RNG.normal(size=(40, 3))
    scale, _, _ = similarity(there, there * 1.2, with_scale=False)
    assert scale == 1


def office(noise: float = 0.01) -> tuple[np.ndarray, np.ndarray]:
    """Floor, a table top, two walls and eyes at chest height, y up. Metres."""
    floor = np.column_stack([RNG.uniform(0, 8, 4000), np.zeros(4000), RNG.uniform(0, 5, 4000)])
    table = np.column_stack([RNG.uniform(2, 4, 900), np.full(900, 0.74), RNG.uniform(2, 3, 900)])
    north = np.column_stack([RNG.uniform(0, 8, 2500), RNG.uniform(0, 2.8, 2500), np.zeros(2500)])
    west = np.column_stack([np.zeros(1500), RNG.uniform(0, 2.8, 1500), RNG.uniform(0, 5, 1500)])
    points = np.concatenate([floor, table, north, west])
    eyes = np.column_stack(
        [RNG.uniform(1, 7, 60), RNG.normal(1.4, 0.05, 60), RNG.uniform(1, 4, 60)]
    )
    return points + RNG.normal(scale=noise, size=points.shape), eyes


def test_the_floor_ends_up_flat_and_at_zero() -> None:
    points, eyes = office()
    tilted = rotation((8, 40, -6))
    turn, height = level(points @ tilted.T + 5, eyes @ tilted.T + 5, up=tilted @ (0.1, 1, 0.05))
    flat = (points @ tilted.T + 5) @ turn.T
    assert np.degrees(np.arccos(np.clip((turn @ tilted)[1, 1], -1, 1))) < 0.3
    assert flat[:4000, 1].mean() - height == pytest.approx(0, abs=0.02)
    assert np.std(flat[:4000, 1]) < 0.03


def test_the_table_is_not_taken_for_the_floor() -> None:
    points, eyes = office()
    points = np.concatenate([points[:300], *[points[4000:4900]] * 5, points[4900:]])
    _, height = level(points, eyes, up=np.array([0, 1.0, 0]))
    assert height == pytest.approx(0, abs=0.05)


@pytest.mark.parametrize("degrees", [0, 12, 44, -31])
def test_walls_end_up_along_the_axes(degrees: float) -> None:
    angles = np.radians(RNG.choice([0, 90, 180, 270], 500) + RNG.normal(0, 2, 500) + degrees)
    angles = np.concatenate([angles, RNG.uniform(0, 2 * np.pi, 200)])  # plants, people, noise
    turn = square_turn(np.column_stack([np.cos(angles), np.sin(angles)]), np.ones(700))
    left = np.degrees(angles[:500] + turn) % 90
    assert np.median(np.minimum(left, 90 - left)) < 2.5
    assert abs(np.degrees(turn)) <= 45
