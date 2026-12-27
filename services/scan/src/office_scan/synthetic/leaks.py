"""How much of what is private got through, pixel by pixel, against the exact answer."""

import json
from pathlib import Path

import cv2
import numpy as np

from office_scan import gather, redact
from office_scan.synthetic.render import Lens, Renderer
from office_scan.synthetic.scene import Scene, build_scene, load_plan
from office_scan.synthetic.video import read_walk

NAMES = {1: "caras", 2: "pantallas", 3: "papeles"}
# How big is the smallest thing that tells something, as a part of the width of its rectangle, and
# from how many pixels it can be made out: a head, or a letter.
DETAIL = {"face": (0.45, 16), "whiteboard": (0.028, 7), "screen": (0.022, 7), "document": (0.03, 7)}
# Frames looked at, all along the video: enough for the number not to change.
MOST = 300


def leaks(folder: Path) -> dict[str, dict[str, float | None]]:
    """For each kind, what part was covered: of all of it, and of what could be made out.

    None if there was nothing of that kind to see.
    """
    state = folder / "estado.json"
    video = json.loads(state.read_text("utf-8"))["inputs"]["video"] if state.exists() else ""
    answer = Path(video).parent / "verdad"
    if not (answer / "planta.json").exists():
        raise ValueError(f"No hay respuesta exacta con la que comparar {folder}")
    scene, _ = build_scene(load_plan(answer / "planta.json"))
    note = gather.read(folder)
    lens = Lens().scaled(note["size"][0] / Lens().width)
    last = (lens.width - 1, lens.height - 1)
    details = smallest(scene)
    count = len(note["names"])
    some = np.linspace(0, count - 1, min(count, MOST)).round().astype(int)
    names = [note["names"][number] for number in some]
    poses = read_walk(answer).poses(np.array(note["times"])[some])
    bend = bending(lens)
    # The lens bends the corners of the straight picture out of the real one.
    shown = np.all([(0 <= at) & (at <= end) for at, end in zip(bend, last, strict=True)], axis=0)
    totals = {name: np.zeros(4) for name in NAMES.values()}
    renderer = Renderer(scene, lens, cache=answer.parent / "luz.npz")
    try:
        for name, pose in zip(names, poses, strict=True):
            depth, kind, surface = renderer.answer(pose)
            mask = redact.load(folder / gather.MASKS / f"{name}.png")[..., 0]
            covered = cv2.remap(mask, *bend, cv2.INTER_NEAREST, borderValue=255) == 0
            size, least = np.moveaxis(details[surface], -1, 0)
            clear = size * lens.focal / np.maximum(depth, 0.05) >= least
            for number, title in NAMES.items():
                there = (kind == number) & shown
                totals[title] += (
                    np.sum(there),
                    np.sum(there & covered),
                    np.sum(there & clear),
                    np.sum(there & clear & covered),
                )
    finally:
        renderer.close()
    return {
        title: {
            "tapado": round(float(covered / seen), 4) if seen else None,
            "tapado de lo legible": round(float(hidden / clear), 4) if clear else None,
        }
        for title, (seen, covered, clear, hidden) in totals.items()
    }


def smallest(scene: Scene) -> np.ndarray:
    """For each rectangle, the size in metres of its smallest detail, and the pixels it needs."""
    result = np.zeros((len(scene.looks), 2))
    result[:, 1] = np.inf
    for index, (look, corners) in enumerate(zip(scene.looks, scene.corners, strict=True)):
        if look.private:
            part, least = DETAIL[look.texture.split("-")[0]]
            result[index] = (part * np.linalg.norm(corners[1]), least)
    return result


def bending(lens: Lens) -> tuple[np.ndarray, np.ndarray]:
    """Where each pixel of the straight picture is in the one that the lens gives."""
    rows, cols = np.indices((lens.height, lens.width), np.float32)
    x, y = (cols - lens.center_x) / lens.focal, (rows - lens.center_y) / lens.focal
    r2 = x**2 + y**2
    bent = 1 + lens.k1 * r2 + lens.k2 * r2**2
    return x * bent * lens.focal + lens.center_x, y * bent * lens.focal + lens.center_y
