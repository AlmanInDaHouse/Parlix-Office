"""The synthetic office is the ruler: if it is bent, no measure is worth anything."""

import json
import shutil
import subprocess
from functools import cache
from pathlib import Path

import cv2
import numpy as np
import pytest

from office_scan import gather
from office_scan.contracts import problems
from office_scan.job import Job
from office_scan.synthetic import video
from office_scan.synthetic.leaks import leaks
from office_scan.synthetic.render import LIGHTMAP, Lens, Renderer, Shot, pack
from office_scan.synthetic.scene import Scene, build_scene, furnish, load_plan, private_corners
from office_scan.synthetic.video import PLAN_FILE
from office_scan.synthetic.walk import RATE, Ground, Walk, record


@cache
def office() -> tuple[dict, Scene, list]:
    plan = furnish(load_plan(PLAN_FILE))
    return plan, *build_scene(plan)


@cache
def kitchen_walk() -> Walk:
    plan, scene, _ = office()
    return record(plan["floors"][0], scene, rooms=("cocina",))


@pytest.mark.skipif(not shutil.which("node"), reason="hace falta Node para leer el testkit")
def test_the_plan_is_the_one_of_the_testkit() -> None:
    """If it fails: node services/scan/scripts/export-plan.ts"""
    script = PLAN_FILE.parents[1] / "scripts" / "export-plan.ts"
    order = ["node", str(script), "--stdout"]
    fresh = subprocess.run(order, capture_output=True, check=True)  # noqa: S603
    assert fresh.stdout.decode("utf-8") == PLAN_FILE.read_text("utf-8")


def test_the_furnished_plan_is_valid_and_has_nobody_in_it() -> None:
    plan, _, _ = office()
    assert problems("office-plan", plan) == []
    pieces = [thing["piece"] for thing in plan["floors"][0]["objects"]]
    assert not any(piece.startswith("avatar.") for piece in pieces)
    assert sum(piece.startswith("desk.") for piece in pieces) == 16


def test_an_office_that_already_has_its_furniture_gets_no_more() -> None:
    """Otherwise there would be a cupboard inside another."""
    plan, _, _ = office()
    assert furnish(plan) == plan


def test_there_are_bare_walls_and_walls_with_detail() -> None:
    plan, _, faces = office()
    assert len(faces) == 2 * len(plan["floors"][0]["walls"])
    kinds = [face["surface"] for face in faces if not face["sheets"]]
    assert kinds.count("plain") >= 8
    assert {"spatter", "feature", "glass", "wood"} <= set(kinds)


def test_there_is_something_private_of_each_kind() -> None:
    kinds = [kind for kind, _ in private_corners(office()[1])]
    assert {1, 2, 3} == set(kinds)


def test_the_walk_starts_and_ends_at_the_door_and_never_goes_through_things() -> None:
    plan, scene, _ = office()
    walk, ground = kitchen_walk(), Ground(plan["floors"][0], scene)
    assert np.hypot(*(walk.places[0] - walk.places[-1])[[0, 2]]) < 0.15
    clear = [ground.clear[ground.cell(place[[0, 2]])] for place in walk.places[::12]]
    assert min(clear) > 0.15


def test_the_walk_goes_round_twice_at_two_heights_and_turns_slowly() -> None:
    walk = kitchen_walk()
    height = walk.places[:, 1]
    assert np.mean(np.abs(height - 1.35) < 0.08) > 0.3
    assert np.mean(np.abs(height - 2.0) < 0.08) > 0.3
    pace = np.linalg.norm(np.diff(walk.places[::RATE], axis=0), axis=1)
    assert np.quantile(pace, 0.95) < 0.9
    turn = np.degrees(np.abs(np.diff(walk.angles[::RATE, 0])))
    assert np.quantile(turn, 0.95) < 32


def test_poses_are_turns_that_look_where_they_should() -> None:
    walk = Walk(np.zeros((2, 3)), np.zeros((2, 3)))
    [pose] = walk.poses(np.zeros(1))
    assert np.allclose(pose[:, :3], np.diag([1, -1, -1]))  # x right, y down, looking to -z
    turned = kitchen_walk().poses(np.linspace(0, 20, 50))[:, :, :3]
    assert np.allclose(turned @ turned.transpose(0, 2, 1), np.eye(3))
    assert np.allclose(np.linalg.det(turned), 1)


def test_no_two_surfaces_share_their_light() -> None:
    _, scene, _ = office()
    patches = pack(np.array(scene.corners, np.float32), scene.outdoors)
    used = np.zeros((LIGHTMAP, LIGHTMAP), np.uint8)
    for x, y, w, h in patches:
        used[y : y + h, x : x + w] += 1
    assert used.max() == 1


@pytest.fixture(scope="module")
def light(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Painting the light takes most of a minute. It is the same for everybody."""
    return tmp_path_factory.mktemp("luz") / "luz.npz"


@pytest.mark.pesada
def test_the_drawn_depth_is_the_real_distance(light: Path) -> None:
    """In the middle of the boss's office, looking west: the wall is at 2.5 m less its half."""
    _, scene, _ = office()
    lens = Lens().scaled(0.25)
    renderer = Renderer(scene, lens, cache=light)
    try:
        west = np.array([[0, 0, -1, 2.5], [0, -1, 0, 2.5], [-1, 0, 0, 0.3]], float)
        depth, _, _ = renderer.answer(west)
        middle = depth[round(lens.center_y), round(lens.center_x)]
        assert middle == pytest.approx(2.5 - 0.12, abs=0.03)
        picture = renderer.frame(
            lambda times: np.repeat(west[None], len(times), 0), 0, Shot(), 1, 0
        )
        assert 60 < picture.mean() < 200
    finally:
        renderer.close()


@pytest.mark.pesada
def test_what_the_redaction_misses_is_counted(tmp_path: Path, light: Path) -> None:
    """Eight frames of the boss's office: first with nothing covered, then with everything."""
    plan, scene, faces = office()
    walk = record(plan["floors"][0], scene, rooms=("sala-jefe",))
    place, folder = tmp_path / "video", tmp_path / "escaneo"
    video.write_answer(place / "verdad", plan, scene, faces, walk)
    shutil.copy(light, place / "luz.npz")
    Job(folder, ()).use(video=str(place / video.VIDEO))
    times = np.linspace(2, 16, 8).tolist()
    note = {"names": [f"{time}.jpg" for time in times], "times": times, "size": [1280, 720]}
    (folder / f"{gather.FRAMES}.json").write_text(json.dumps(note), "utf-8")
    (folder / gather.MASKS).mkdir()
    for value, covered in ((255, 0), (0, 1)):
        for name in note["names"]:
            image = np.full((720, 1280), value, np.uint8)
            cv2.imwrite(str(folder / gather.MASKS / f"{name}.png"), image)
        found = leaks(folder)
        assert found["pantallas"] == {"tapado": covered, "tapado de lo legible": covered}
        assert found["papeles"] == {"tapado": covered, "tapado de lo legible": None}  # far away


def test_a_video_that_is_half_made_goes_on_with_the_plan_it_started_with(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The example office changes from time to time. The answer of a video, never."""
    before = video.plan_of(tmp_path)
    (tmp_path / "planta.json").write_text(json.dumps(before), "utf-8")
    today = json.loads(PLAN_FILE.read_text("utf-8"))
    today["floors"][0]["objects"] = today["floors"][0]["objects"][5:]
    (tmp_path / "hoy.json").write_text(json.dumps(today), "utf-8")
    monkeypatch.setattr(video, "PLAN_FILE", tmp_path / "hoy.json")
    assert video.plan_of(tmp_path) == before
    assert video.plan_of(tmp_path / "otro") != before
