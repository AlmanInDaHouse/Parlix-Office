"""Depth maps: which frames go together, how they get their size, and what the network is told."""

from pathlib import Path

import numpy as np
import pytest

from office_scan import depth, depth_net, views
from office_scan.geometry import turn_about_up
from office_scan.views import Lens, View

RNG = np.random.default_rng(11)
FOCAL = 400.0


def view(name: str, points: np.ndarray, turn: float = 0.0) -> View:
    matrix = np.eye(4)
    matrix[:3, :3] = turn_about_up(turn)
    return View(name, matrix, points)


@pytest.mark.parametrize("count", [4, 5, 11, 12])
def test_every_frame_is_in_a_full_group(count: int) -> None:
    groups = depth.groups(count, 4)
    assert {number for group in groups for number in group} == set(range(count))
    assert all(len(set(group)) == 4 for group in groups)


def test_a_very_short_video_repeats_its_last_frame() -> None:
    assert depth.groups(2, 4) == [[0, 1, 1, 1]]


def test_a_straight_lens_changes_nothing() -> None:
    lens = Lens(504, 280, 400, 252, 140, 0)
    focal, across, down = lens.straighten(504, 280)
    assert focal == 400
    assert np.allclose(across[0], np.arange(504), atol=1e-3)
    assert np.allclose(down[:, 0], np.arange(280), atol=1e-3)


def test_a_straight_picture_knows_where_its_pixels_come_from() -> None:
    lens = Lens(1280, 720, 1000, 650, 350, 0.05)
    focal, across, down = lens.straighten(504, 280)
    ray = np.array([(400.5 - 252) / focal, (50.5 - 140) / focal])
    bent = ray * (1 + 0.05 * np.sum(ray**2)) * 1000 + (650, 350)
    assert (across[50, 400] + 0.5, down[50, 400] + 0.5) == pytest.approx(tuple(bent), abs=1e-3)


def wall(distance: float, count: int) -> np.ndarray:
    side = RNG.uniform(-0.3, 0.3, (count, 2)) * distance
    return np.column_stack([side, np.full(count, distance)])


def test_each_map_is_stretched_until_it_agrees_with_the_points() -> None:
    maps = np.full((2, depth.HEIGHT, depth.WIDTH), 1.5)
    views = [view("a", wall(3, 500)), view("b", wall(3.3, 500))]
    assert depth.stretches(maps, views, FOCAL) == pytest.approx([2, 2.2], rel=0.01)


def test_a_bare_wall_takes_its_size_from_the_rest_of_the_group() -> None:
    maps = np.full((3, depth.HEIGHT, depth.WIDTH), 1.5)
    nothing = np.zeros((0, 3))
    views = [view("a", wall(3, 500)), view("b", nothing), view("c", wall(9, 2))]
    first, bare, few = depth.stretches(maps, views, FOCAL)
    assert first == pytest.approx(2, rel=0.01) and bare == pytest.approx(2)
    assert few < 2.3  # two stray points do not get to decide
    assert np.isnan(depth.stretches(maps[:1], [view("d", nothing)], FOCAL)).all()


def test_each_map_comes_with_where_it_can_be_trusted(tmp_path: Path) -> None:
    """Three groups look at a wall from the same place, and the maps of one are twice as big."""
    seen = [view(f"{number}", np.zeros((0, 3))) for number in range(12)]
    views.save(tmp_path, Lens(depth.WIDTH, depth.HEIGHT, FOCAL, 252, 140, 0), seen)
    maps = np.full((12, depth.HEIGHT, depth.WIDTH), 3.0)
    maps[4:8] *= 2
    sure = np.full(maps.shape, 9.0)
    sure[0, :140] = 1.2  # and here the network itself is not sure
    for number, group in enumerate(depth.groups(12)):
        depth.keep(tmp_path, number, group, maps[group], sure[group])
    depth.compare(tmp_path)
    result = {number: trust for number, _, trust in depth.read(tmp_path)}
    assert result[1].all() and result[11].all()
    assert not any(result[number].any() for number in range(4, 8))
    assert not result[0][:138].any() and result[0][144:].all()


def test_the_network_gets_cameras_seen_from_the_first_one() -> None:
    poses = np.tile(np.eye(4), (3, 1, 1))
    poses[1, :3, 3], poses[2, :3, 3] = (-2, 0, 0), (-4, 0, 0)
    poses[:, :3, :3] = turn_about_up(0.7)
    lenses = np.full((3, 2), 252.0)
    encoding, unit = depth_net.encode_cameras(poses, lenses, (504, 280))
    assert unit == pytest.approx(2)
    assert np.allclose(encoding[0, :7], (0, 0, 0, 0, 0, 0, 1), atol=1e-6)
    assert np.allclose(np.linalg.norm(encoding[:, :3], axis=1), (0, 1, 2))
    assert np.allclose(encoding[:, 7:], (2 * np.arctan(140 / 252), np.pi / 2))
    twice = poses.copy()
    twice[:, :3, 3] *= 2
    again, double = depth_net.encode_cameras(twice, lenses, (504, 280))
    assert np.allclose(again, encoding) and double == pytest.approx(4)


def test_the_table_of_positions_is_stretched_without_changing_its_level() -> None:
    assert np.allclose(depth_net._cubic(20, 37).sum(axis=1), 1)
    ramp = depth_net._cubic(20, 37) @ np.arange(37.0)
    assert np.all(np.diff(ramp) > 0)
