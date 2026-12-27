"""One depth map in ten has the wrong size. The others are who says which one."""

import numpy as np
import pytest
from invented import FOCAL, PLAN, boxes, camera, look, walk

from office_scan.agree import SAME, trusted

ROUND = list(walk([(0.6, 0.6, 3.9, 4.4)]))
GROUPS = np.arange(len(ROUND)) // 4


def pose(eye: np.ndarray, yaw: float, pitch: float) -> np.ndarray:
    matrix = np.eye(4)
    matrix[:3, :3] = camera(yaw, pitch).T
    matrix[:3, 3] = -matrix[:3, :3] @ eye
    return matrix


POSES = np.array([pose(*place) for place in ROUND])


@pytest.fixture(scope="module")
def maps() -> np.ndarray:
    return np.array([look(boxes(PLAN), *place)[0] for place in ROUND])


def test_maps_that_agree_are_trusted_nearly_everywhere(maps: np.ndarray) -> None:
    assert trusted(maps, POSES, FOCAL, GROUPS).mean() > 0.9


def off(points: np.ndarray) -> np.ndarray:
    """How far each point is from the nearest surface of the office."""
    nearest = np.full(points.shape[:-1], np.inf)
    for low, high in boxes(PLAN):
        beyond = np.abs(points - np.add(low, high) / 2) - np.subtract(high, low) / 2
        outside = np.linalg.norm(np.maximum(beyond, 0), axis=-1)
        nearest = np.minimum(nearest, np.abs(outside + np.minimum(beyond.max(axis=-1), 0)))
    return nearest


@pytest.mark.parametrize("size", [0.8, 1.15])
def test_of_a_group_with_the_wrong_size_only_what_is_still_in_place_is_trusted(
    maps: np.ndarray, size: float
) -> None:
    wrong = GROUPS == 2
    sure = trusted(np.where(wrong[:, None, None], size, 1) * maps, POSES, FOCAL, GROUPS)
    assert sure[~wrong].mean() > 0.85  # it does not spoil the rest
    assert sure[wrong].mean() < 0.3
    places = np.array([look(boxes(PLAN), *place)[1] for place in np.array(ROUND, object)[wrong]])
    eyes = np.array([place[0] for place in np.array(ROUND, object)[wrong]])[:, None, None]
    moved = off(eyes + (places - eyes) * size)
    farthest = maps[wrong].max()
    assert np.median(moved) > 0.3 and moved[sure[wrong]].max() < SAME * farthest


def test_the_maps_of_a_group_do_not_vouch_for_each_other(maps: np.ndarray) -> None:
    assert not trusted(maps, POSES, FOCAL, np.zeros(len(maps), int)).any()


def test_a_single_frame_has_nobody_to_ask(maps: np.ndarray) -> None:
    assert not trusted(maps[:1], POSES[:1], FOCAL, GROUPS[:1]).any()
