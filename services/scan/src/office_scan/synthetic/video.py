"""Records the walk through the example office and leaves the exact answer next to the video."""

import json
import subprocess
import time
from collections.abc import Sequence
from dataclasses import asdict
from pathlib import Path

import numpy as np

from office_scan.synthetic.render import Lens, Renderer, Shot
from office_scan.synthetic.scene import Scene, build_scene, furnish, load_plan, private_corners
from office_scan.synthetic.walk import Walk, record

PLAN_FILE = Path(__file__).resolve().parents[3] / "data" / "brisa-norte.plan.json"
VIDEO = "oficina.mp4"
FPS = 30
PIECE_SECONDS = 20
EXPOSURE = 1.0


def write_answer(folder: Path, plan: dict, scene: Scene, faces: list, walk: Walk) -> None:
    """Everything that a perfect scan would find out, and how the video was taken."""
    lens, shot = Lens(), Shot()
    times = np.arange(int(walk.seconds * FPS)) / FPS
    camera = {"lens": asdict(lens), "shot": asdict(shot), "fps": FPS, "frames": len(times)}
    private = list(private_corners(scene))
    folder.mkdir(parents=True, exist_ok=True)
    for name, content in (("planta", plan), ("paredes", faces), ("camara", camera)):
        text = json.dumps(content, ensure_ascii=False, indent=1)
        (folder / f"{name}.json").write_text(text, "utf-8")
    np.savez_compressed(
        folder / "recorrido.npz",
        times=times,
        camera_to_world=walk.poses(times),
        places=walk.places,
        angles=walk.angles,
        private_kind=np.array([kind for kind, _ in private]),
        private_corners=np.array([corners for _, corners in private]),
    )


def read_walk(folder: Path) -> Walk:
    with np.load(folder / "recorrido.npz") as saved:
        return Walk(saved["places"], saved["angles"])


def encoder(target: Path) -> subprocess.Popen:
    lens = Lens()
    raw = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{lens.width}x{lens.height}"]
    order = ["ffmpeg", "-y", "-loglevel", "error", *raw, "-r", str(FPS), "-i", "-"]
    order += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
    return subprocess.Popen([*order, str(target)], stdin=subprocess.PIPE)  # noqa: S603


def plan_of(answer: Path) -> dict:
    """The office of a video: the one saved next to it, or the example of today if it is new.

    The example changes from time to time. Half a video in each office has no exact answer.
    """
    saved = answer / "planta.json"
    return load_plan(saved) if saved.exists() else furnish(load_plan(PLAN_FILE))


def shoot(out: Path, rooms: Sequence[str] | None = None, budget: float = 0) -> float:
    """Makes the video in pieces and returns how much is done, from 0 to 1.

    With a `budget` in seconds it stops there; calling it again goes on where it was left.
    """
    started = time.monotonic()
    answer, pieces = out / "verdad", out / "trozos"
    if (out / VIDEO).exists():
        return 1.0
    plan = plan_of(answer)
    scene, faces = build_scene(plan)
    if not (answer / "recorrido.npz").exists():
        write_answer(answer, plan, scene, faces, record(plan["floors"][0], scene, rooms=rooms))
    walk = read_walk(answer)
    pieces.mkdir(exist_ok=True)
    frames = int(walk.seconds * FPS)
    starts = range(0, frames, PIECE_SECONDS * FPS)
    names = [pieces / f"{index:03}.mp4" for index in range(len(starts))]
    renderer = Renderer(scene, Lens(), cache=out / "luz.npz")
    try:
        for start, name in zip(starts, names, strict=True):
            if name.exists():
                continue
            if budget and time.monotonic() - started > budget:
                return start / frames
            half = name.with_suffix(".medias.mp4")
            process = encoder(half)
            assert process.stdin  # noqa: S101
            for number in range(start, min(start + PIECE_SECONDS * FPS, frames)):
                picture = renderer.frame(walk.poses, number / FPS, Shot(), EXPOSURE, number)
                process.stdin.write(picture.tobytes())
            process.stdin.close()
            if process.wait() != 0:
                raise RuntimeError("ffmpeg no ha podido guardar el vídeo")
            half.replace(name)
    finally:
        renderer.close()
    listing = pieces / "lista.txt"
    listing.write_text("".join(f"file '{name.name}'\n" for name in names), "utf-8")
    order = ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-i", str(listing)]
    half = out / f"medias-{VIDEO}"
    subprocess.run([*order, "-c", "copy", str(half)], check=True)  # noqa: S603
    half.replace(out / VIDEO)
    for leftover in (*names, listing):
        leftover.unlink()
    pieces.rmdir()
    return 1.0
