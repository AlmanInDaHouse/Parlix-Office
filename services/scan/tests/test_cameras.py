"""Placing the frames with COLMAP, on a small invented scene.

COLMAP is only loaded in processes of its own: see `office_scan.cameras`.
"""

import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from office_scan import gather, views
from office_scan.geometry import apply, similarity
from office_scan.job import Job, apart

WRONG_GUESS = 0.9  # nobody knows the lens of the phone


def invent(folder: Path) -> dict[str, np.ndarray]:
    """A database with the matches of 24 frames that look at 200 points. Gives the true places."""
    import pycolmap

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
    return {image.name: image.projection_center() for image in truth.images.values()}


def place(job: Job) -> None:
    from office_scan import cameras

    cameras.build(job, job.folder / cameras.FOLDER)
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


def loosen(job: Job) -> tuple[list[str], list[str]]:
    """Leaves six frames in the model with nothing that ties them to the rest."""
    from office_scan import cameras

    folder = job.folder / cameras.FOLDER
    model = cameras.best_model(job.folder)
    names = {image.image_id: image.name for image in model.images.values()}
    assert cameras.without_loose(model, folder) == []
    some = sorted(names)[4:10]
    for number in some:
        for spot, point in enumerate(model.image(number).points2D):
            if point.has_point3D():
                model.delete_observation(number, spot)
    gone = cameras.without_loose(model, folder)
    assert model.num_reg_images() == len(names) - len(some)
    return sorted(gone), sorted(names[number] for number in some)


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
