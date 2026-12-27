"""Second step: where each frame was taken from, and loose points in space. COLMAP, on the CPU.

No other module imports pycolmap, and this one never shares a process with OpenVINO: on Windows each
brings its own C++ runtime, and then any error of either, even a missing file, kills the process.
"""

import json
import shutil
from collections.abc import Iterator, Sequence
from pathlib import Path

import numpy as np
import pycolmap

from office_scan import gather, views
from office_scan.job import Job, write_whole
from office_scan.pairs import confirmed, groups, lookalikes, neighbours, summaries
from office_scan.parts import settled

FOLDER, MODEL = "colmap", "modelo"
PAIRS = "parejas.json"
FEATURES = 3000
# A phone at 1×, held sideways, sees about 65°. It is only where the search starts. The limits are
# those of any phone without zoom or wide angle. All three, over the width of the frame.
FOCAL_GUESS, FOCAL_LIMITS = 0.8, (0.55, 1.4)
# What ties two frames: points in space, at least so many and such a part of what they matched.
TIED = (15, 0.2)
PAIRS_AT_ONCE, PLACED_AT_ONCE = 1500, 6000
# With fewer details in common than this, COLMAP does not take a pair into account.
LEAST = 15
LOST = "No se ha podido seguir la cámara: faltan detalles que reconocer"


def solve(job: Job) -> None:
    """Runs what is missing: features, matches and mapping."""
    pycolmap.logging.minloglevel = pycolmap.logging.Level.ERROR.value
    folder = job.folder / FOLDER
    folder.mkdir(exist_ok=True)
    note = gather.read(job.folder)
    extract(job, folder / "base.db", note["names"])
    match(job, folder, note["names"])
    place(job, folder, note["names"])
    build(job, folder)
    model = best_model(job.folder)
    lens, found = plain(model)
    moments = dict(zip(note["names"], note["times"], strict=True))
    order = {view.name: number for number, view in enumerate(found)}
    ties = [(order[one], order[other]) for one, other in tied(model, folder / "base.db")]
    found = settled(found, np.array([moments[view.name] for view in found]), ties)
    times, eyes = np.array([moments[view.name] for view in found]), [view.eye for view in found]
    good = views.steady(np.array(eyes), times)
    views.save(job.folder, lens, [view for view, fine in zip(found, good, strict=True) if fine])


def extract(job: Job, base: Path, names: Sequence[str]) -> None:
    done = known(base) if base.exists() else set()
    missing = [name for name in names if name not in done]
    options = pycolmap.FeatureExtractionOptions()
    options.sift.max_num_features = FEATURES
    options.sift.first_octave = 0  # doubling the size of a compressed frame adds noise, not detail
    reader = pycolmap.ImageReaderOptions()
    reader.camera_model = "SIMPLE_RADIAL"
    reader.default_focal_length_factor = FOCAL_GUESS
    reader.mask_path = job.folder / gather.MASKS
    for first in range(0, len(missing), 60):
        job.breathe()
        if done or first:
            reader.existing_camera_id = 1
        pycolmap.extract_features(
            base,
            job.folder / gather.FRAMES,
            missing[first : first + 60],
            pycolmap.CameraMode.SINGLE,
            reader,
            options,
        )


def known(base: Path) -> set[str]:
    with pycolmap.Database.open(base) as database:
        return {image.name for image in database.read_all_images()}


def match(job: Job, folder: Path, names: Sequence[str]) -> None:
    listing = folder / PAIRS
    if not listing.exists():
        with pycolmap.Database.open(folder / "base.db") as database:
            ids = {image.name: image.image_id for image in database.read_all_images()}

            def details() -> Iterator[np.ndarray]:
                return (database.read_descriptors(ids[name]).data for name in names)

            pairs = neighbours(len(names)) + lookalikes(summaries(details))
        write_whole(listing, json.dumps({"pairs": pairs, "done": 0, "lens": False, "placed": 0}))
    note = json.loads(listing.read_text("utf-8"))
    options = pycolmap.ImportedPairingOptions()
    options.match_list_path = folder / "parejas.txt"
    while note["done"] < len(note["pairs"]):
        job.breathe()
        some = note["pairs"][note["done"] : note["done"] + PAIRS_AT_ONCE]
        listed(some, names, options.match_list_path)
        pycolmap.match_image_pairs(folder / "base.db", pairing_options=options)
        note["done"] += len(some)
        write_whole(listing, json.dumps(note))


def listed(pairs: Sequence[tuple[int, int]], names: Sequence[str], place: Path) -> None:
    place.write_text("".join(f"{names[a]} {names[b]}\n" for a, b in pairs), "utf-8")


def place(job: Job, folder: Path, names: Sequence[str]) -> None:
    """Works out again how the two frames of each pair are placed, now with the lens.

    They were matched without knowing it. Then a flat wall may have been seen from two sides, and
    how much the camera turned comes out two or three times worse.
    """
    base, listing = folder / "base.db", folder / PAIRS
    note = json.loads(listing.read_text("utf-8"))
    if not note["lens"]:
        job.breathe()
        calibrate(base)
        note["lens"] = True
        write_whole(listing, json.dumps(note))
    if not note["placed"]:
        with pycolmap.Database.open(base) as database:
            database.clear_two_view_geometries()
    options = pycolmap.TwoViewGeometryOptions()
    options.compute_relative_pose = True
    options.max_H_inlier_ratio = 1  # a flat scene is solved like the rest: hardly any really is
    options.ransac.max_error = 2
    options.ransac.random_seed = 1
    while note["placed"] < len(note["pairs"]):
        job.breathe()
        some = note["pairs"][note["placed"] : note["placed"] + PLACED_AT_ONCE]
        listed(some, names, folder / "parejas.txt")
        pycolmap.verify_matches(base, folder / "parejas.txt", options)
        note["placed"] += len(some)
        write_whole(listing, json.dumps(note))


def build(job: Job, folder: Path) -> None:
    """Places all the frames at once. It cannot be cut: with 500 frames it takes two minutes.

    COLMAP can also place them one by one. In the same video that took twice as long, and a
    room was lost on the way: going through its door left it shrunk to a dot.
    """
    if (folder / MODEL).exists():
        return
    job.breathe(whole=True)
    without_denied(folder)
    unused = folder / "sin-usar"
    unused.mkdir(exist_ok=True)
    options = pycolmap.GlobalPipelineOptions()
    options.multiple_models = False
    options.random_seed = 1
    options.mapper.global_positioning.use_gpu = False
    options.mapper.bundle_adjustment.ceres.use_gpu = False
    found = pycolmap.global_mapping(folder / "base.db", job.folder / gather.FRAMES, unused, options)
    shutil.rmtree(unused)
    if not found:
        raise ValueError(LOST)
    model = max(found.values(), key=lambda model: model.num_reg_images())
    without_loose(model, folder / "base.db")
    half = folder / "a-medias"
    shutil.rmtree(half, ignore_errors=True)
    half.mkdir()
    model.write(half)
    half.rename(folder / MODEL)


def calibrate(base: Path) -> None:
    """A better guess of the lens, from how the frames match: 1% off, starting from 10%."""
    options = pycolmap.ViewGraphCalibrationOptions()
    options.reestimate_relative_pose = False  # it gives up one good pair of each four
    options.min_focal_length_ratio, options.max_focal_length_ratio = FOCAL_LIMITS
    options.random_seed = 1
    pycolmap.calibrate_view_graph(base, options)


def without_denied(folder: Path) -> int:
    """Takes out of the base the pairs that the rest say are wrong. Gives how many are left.

    A door is gone through in a few frames. If half of what ties them to the corridor is wrong, the
    whole room ends up turned, or somewhere else. Which ones stay is noted down before touching
    anything: asked again after a cut, some would have lost the ones that backed them.
    """
    note = json.loads((folder / PAIRS).read_text("utf-8"))
    with pycolmap.Database.open(folder / "base.db") as database:
        images = sorted(database.read_all_images(), key=lambda image: image.name)
        order = {image.image_id: number for number, image in enumerate(images)}
        numbers, found = database.read_two_view_geometries()
        pairs, turns = {}, {}
        for number, geometry in zip(numbers, found, strict=True):
            one, other = (order[image] for image in pycolmap.pair_id_to_image_pair(number))
            pairs[number] = min(one, other), max(one, other)
            if geometry.cam2_from_cam1 is not None and len(geometry.inlier_matches) >= LEAST:
                turn = geometry.cam2_from_cam1.rotation.matrix()
                turns[pairs[number]] = turn if one < other else turn.T
        if "believed" not in note:
            note["believed"] = sorted(confirmed(turns))
            write_whole(folder / PAIRS, json.dumps(note))
        good = {tuple(pair) for pair in note["believed"]}
        for number, pair in pairs.items():
            if pair not in good:
                database.delete_two_view_geometry(*pycolmap.pair_id_to_image_pair(number))
    return len(good)


def tied(model: pycolmap.Reconstruction, base: Path) -> list[tuple[str, str]]:
    """Frames, by name, for which what was matched in the pictures is the same point in space."""
    with pycolmap.Database.open(base) as database:
        pairs, shared = database.read_two_view_geometry_num_inliers()
    placed = {number: image for number, image in model.images.items() if image.has_pose}
    points = {
        number: {point.point3D_id for point in image.points2D if point.has_point3D()}
        for number, image in placed.items()
    }
    result = []
    for pair, count in zip(pairs, shared, strict=True):
        one, other = pycolmap.pair_id_to_image_pair(pair)
        both = len(points.get(one, set()) & points.get(other, set()))
        if both >= max(TIED[0], TIED[1] * count):
            result.append((placed[one].name, placed[other].name))
    return result


def without_loose(model: pycolmap.Reconstruction, base: Path) -> list[str]:
    """Takes out of the model the frames that have nothing to do with the rest. Gives their names.

    A door that is badly gone through leaves the room behind it out of place, or shrunk to a dot.
    """
    frames = {image.name: image.frame_id for image in model.images.values() if image.has_pose}
    main, *_ = groups([*tied(model, base), *((name, name) for name in frames)])
    loose = sorted(frames.keys() - main)
    for name in loose:
        model.deregister_frame(frames[name])
    return loose


def best_model(folder: Path) -> pycolmap.Reconstruction:
    place = folder / FOLDER / MODEL
    if not place.exists():
        raise ValueError(LOST)
    return pycolmap.Reconstruction(place)


def plain(model: pycolmap.Reconstruction) -> tuple[views.Lens, list[views.View]]:
    """The result without COLMAP's own types, for the steps that cannot load it."""
    [camera] = model.cameras.values()
    focal, center_x, center_y, bend = camera.params
    lens = views.Lens(camera.width, camera.height, focal, center_x, center_y, bend)
    found = []
    for image in model.images.values():
        if not image.has_pose:
            continue
        ids = [point.point3D_id for point in image.points2D if point.has_point3D()]
        points = np.array([model.points3D[number].xyz for number in ids]).reshape(-1, 3)
        matrix = np.vstack([image.cam_from_world().matrix(), (0, 0, 0, 1)])
        found.append(views.View(image.name, matrix, points))
    return lens, sorted(found, key=lambda view: view.name)
