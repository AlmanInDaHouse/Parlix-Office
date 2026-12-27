"""Placing the frames with COLMAP, on a small invented scene.

COLMAP is only loaded in processes of its own: see `office_scan.cameras`.
"""

import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from office_scan import gather, views
from office_scan.geometry import apply, similarity, turn_about_up
from office_scan.job import Job, apart
from office_scan.pairs import neighbours

WRONG_GUESS = 0.95  # nobody knows the lens of the phone


def invent(folder: Path) -> dict[str, np.ndarray]:
    """A database with the matches of 24 frames that look at 200 points. Gives the true places."""
    import pycolmap

    from office_scan import cameras

    options = pycolmap.SyntheticDatasetOptions()
    options.num_rigs, options.num_frames_per_rig, options.num_points3D = 1, 24, 200
    (folder / "colmap").mkdir()
    (folder / gather.FRAMES).mkdir()
    with pycolmap.Database.open(folder / "colmap" / "base.db") as database:
        truth = pycolmap.synthesize_dataset(options, database)
        [camera] = database.read_all_cameras()
        focal, *rest = camera.params
        camera.params = [focal * WRONG_GUESS, *rest]
        database.update_camera(camera)
        database.clear_two_view_geometries()
    # Matched without knowing the lens, as it happens with a video.
    pairs, listing = neighbours(24, following=8), folder / "colmap" / "parejas.txt"
    cameras.listed(pairs, sorted(cameras.known(folder / "colmap" / "base.db")), listing)
    pycolmap.verify_matches(folder / "colmap" / "base.db", listing)
    note = {"pairs": pairs, "done": len(pairs), "lens": False, "placed": 0}
    (folder / "colmap" / cameras.PAIRS).write_text(json.dumps(note), "utf-8")
    return {image.name: image.projection_center() for image in truth.images.values()}


def look_around(base: Path) -> float:
    """Ten frames taken while walking and turning in a room. Gives the lens that comes out."""
    import pycolmap

    from office_scan import cameras

    rng = np.random.default_rng(4)
    points = rng.uniform((-4, -1, 1), (8, 2, 7), (900, 3))
    guess = pycolmap.Camera.create(1, "SIMPLE_RADIAL", 0.8 * 1280, 1280, 720)
    with pycolmap.Database.open(base) as database:
        database.write_camera(guess, use_camera_id=True)
        seen = []
        for number in range(10):
            there = (points - (0.25 * number, 0, 0)) @ turn_about_up(0.09 * number - 0.3)
            flat = there[:, :2] / there[:, 2:] * REAL_LENS + (640, 360)
            inside = np.all((flat > 0) & (flat < (1280, 720)), axis=1) & (there[:, 2] > 0.3)
            seen.append(np.flatnonzero(inside))
            image = pycolmap.Image(name=f"{number}.jpg", camera_id=1, image_id=number + 1)
            database.write_image(image, use_image_id=True)
            noisy = flat[inside] + rng.normal(0, 0.3, (inside.sum(), 2))
            database.write_keypoints(number + 1, noisy.astype(np.float32))
        for one, other in neighbours(10, following=3):
            _, *places = np.intersect1d(seen[one], seen[other], return_indices=True)
            matches = np.column_stack(places).astype(np.uint32)
            database.write_matches(one + 1, other + 1, matches)
    listing = base.with_suffix(".txt")
    cameras.listed(neighbours(10, following=3), [f"{number}.jpg" for number in range(10)], listing)
    pycolmap.verify_matches(base, listing)
    cameras.calibrate(base)
    with pycolmap.Database.open(base) as database:
        [camera] = database.read_all_cameras()
    assert camera.has_prior_focal_length
    return camera.params[0]


REAL_LENS = 1150


def test_the_lens_comes_out_of_what_was_matched(tmp_path: Path) -> None:
    assert apart(look_around, tmp_path / "base.db") == pytest.approx(REAL_LENS, rel=0.02)


def place(job: Job) -> None:
    from office_scan import cameras

    folder = job.folder / cameras.FOLDER
    cameras.place(job, folder, sorted(cameras.known(folder / "base.db")))
    cameras.build(job, folder)
    views.save(job.folder, *cameras.plain(cameras.best_model(job.folder)))


@pytest.fixture(scope="module")
def scan(tmp_path_factory: pytest.TempPathFactory) -> tuple[Job, dict[str, np.ndarray]]:
    folder = tmp_path_factory.mktemp("escaneo")
    truth = apart(invent, folder)
    job = Job(folder, ("camara",))
    apart(place, job)
    return job, truth


def test_places_every_frame_and_works_out_the_lens(
    scan: tuple[Job, dict[str, np.ndarray]],
) -> None:
    job, truth = scan
    lens, found = views.load(job.folder)
    assert (lens.width, lens.height) == (1024, 768)
    assert lens.focal == pytest.approx(1280, rel=0.01)
    assert {view.name for view in found} == truth.keys()
    here = np.array([view.eye for view in found])
    real = np.array([truth[view.name] for view in found])
    assert np.abs(apply(similarity(here, real), here) - real).max() < 0.01


def test_each_frame_keeps_the_points_that_it_sees_in_front(
    scan: tuple[Job, dict[str, np.ndarray]],
) -> None:
    _, found = views.load(scan[0].folder)
    for view in found:
        there = view.points @ view.world_to_camera[:3, :3].T + view.world_to_camera[:3, 3]
        assert len(there) > 50 and there[:, 2].min() > 0


def test_what_is_already_placed_is_not_placed_again(
    scan: tuple[Job, dict[str, np.ndarray]],
) -> None:
    job, _ = scan
    model = job.folder / "colmap" / "modelo"
    before = {path.name: path.stat().st_mtime_ns for path in model.iterdir()}
    apart(place, job)
    assert before == {path.name: path.stat().st_mtime_ns for path in model.iterdir()}


def believe_less_each_time(folder: Path) -> list[int]:
    """How many pairs are left if the filter runs again on what it had already filtered."""
    from office_scan import cameras

    cameras.confirmed = lambda turns: set(sorted(turns)[3:])
    return [cameras.without_denied(folder) for _ in range(3)]


def test_if_the_mapping_is_cut_the_pairs_are_the_same_the_next_time(
    scan: tuple[Job, dict[str, np.ndarray]], tmp_path: Path
) -> None:
    """With fewer pairs, some of the good ones lose who backed them."""
    folder = shutil.copytree(scan[0].folder / "colmap", tmp_path / "colmap")
    listing = folder / "parejas.json"
    note = json.loads(listing.read_text("utf-8"))
    note.pop("believed", None)
    listing.write_text(json.dumps(note), "utf-8")
    first, *rest = apart(believe_less_each_time, folder)
    assert first > 50 and rest == [first, first]


def loosen(job: Job) -> tuple[list[str], list[str]]:
    """Leaves six frames in the model with nothing that ties them to the rest."""
    from office_scan import cameras

    base = job.folder / cameras.FOLDER / "base.db"
    model = cameras.best_model(job.folder)
    names = {image.image_id: image.name for image in model.images.values()}
    assert cameras.without_loose(model, base) == []
    some = sorted(names)[4:10]
    for number in some:
        for spot, point in enumerate(model.image(number).points2D):
            if point.has_point3D():
                model.delete_observation(number, spot)
    gone = cameras.without_loose(model, base)
    assert model.num_reg_images() == len(names) - len(some)
    return gone, sorted(names[number] for number in some)


def test_frames_that_were_put_anywhere_are_left_out(
    scan: tuple[Job, dict[str, np.ndarray]],
) -> None:
    gone, really = apart(loosen, scan[0])
    assert gone == really


def test_with_nothing_to_recognise_it_says_so(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="faltan detalles"):
        apart(only_the_best, tmp_path)


def only_the_best(folder: Path) -> None:
    from office_scan import cameras

    cameras.best_model(folder)


def test_only_the_module_of_the_cameras_loads_colmap() -> None:
    """Together with OpenVINO, any error of either one closes the program without a word."""
    source = Path(gather.__file__).parent
    names = [path.stem for path in source.glob("*.py") if path.stem not in ("cameras", "__init__")]
    code = f"import sys\nfor name in {names}: __import__('office_scan.' + name)\n"
    code += "sys.exit('pycolmap' in sys.modules)"
    assert subprocess.run([sys.executable, "-c", code], check=False).returncode == 0  # noqa: S603
