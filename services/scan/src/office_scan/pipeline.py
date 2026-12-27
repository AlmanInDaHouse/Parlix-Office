"""The whole way from a video to a draft: five steps, each in a process of its own.

They only share files, so a scan can be cut at any point, and each step gives back its memory. Each
one loads what it needs inside its process, and nothing is loaded here: COLMAP and OpenVINO in the
same one would close it without a word. See `office_scan.cameras`.
"""

from collections.abc import Mapping
from pathlib import Path

from office_scan.job import Job, apart

# What a scan leaves in its folder. The mark, only if the exact answer is next to the video.
PLAN, RESULT, DRAWING, GRADE = "planta.json", "resultado.json", "planta.png", "comparacion.json"


def _frames(job: Job) -> None:
    from office_scan.detectors import all_detectors
    from office_scan.gather import gather

    gather(job, all_detectors())


def _cameras(job: Job) -> None:
    from office_scan.cameras import solve

    solve(job)


def _depths(job: Job) -> None:
    from office_scan.depth import measure

    measure(job)


def _cover_again(job: Job) -> None:
    from office_scan.everywhere import cover

    cover(job)


def _plan(job: Job) -> None:
    from office_scan.result import write

    write(job)


STAGES = {
    "fotogramas": ("elegir los fotogramas y difuminarlos", _frames),
    "camara": ("averiguar dónde estaba la cámara", _cameras),
    "profundidad": ("medir a qué distancia está todo", _depths),
    "repaso": ("repasar el difuminado", _cover_again),
    "planta": ("encontrar las paredes y dibujar la planta", _plan),
}


def scan(video: Path, out: Path, measures: Mapping[str, float], turn: float = 0) -> Job:
    """`turn`: seconds to work before giving way. If it is not enough it raises OutOfTime."""
    if not video.is_file():
        raise ValueError(f"No encuentro el vídeo {video}")
    job = Job(out, STAGES, turn)
    since = {"measures": "planta"}
    job.use(str(video.resolve()), since, size=video.stat().st_size, measures=dict(measures))
    for number, (name, (what, work)) in enumerate(STAGES.items(), 1):
        if not job.done(name):
            print(f"{number} de {len(STAGES)} · {what}", flush=True)
        job.run(name, lambda job, work=work: apart(work, job))
    return job
