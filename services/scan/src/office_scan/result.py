"""The last step: the plan, the result that the product reads, the drawing and, if any, the mark."""

import json
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from office_scan import depth, gather, views
from office_scan.contracts import problems
from office_scan.detectors import USED
from office_scan.drawing import draw
from office_scan.grade import ANSWER, Grade, grade
from office_scan.job import Job
from office_scan.models import locked
from office_scan.pipeline import DRAWING, GRADE, PLAN, RESULT
from office_scan.plan import draft, warning
from office_scan.survey import MEASURES, Scale, survey


def write(job: Job) -> None:
    found, scale = survey(job.folder, job.inputs["measures"])
    name = f"Borrador de {Path(job.inputs['video']).stem}"[:120]
    plan, notes, corner = draft(found.walls, found.evidence, found.path, name)
    answer = Path(job.inputs["video"]).parent / ANSWER
    graded = grade(job.folder, answer, found, plan) if answer.is_dir() else None
    result = report(job, plan, [*about(job, scale), *notes], scale, graded)
    wrong = problems("office-plan", plan) + problems("scan-result", result)
    if wrong:
        raise ValueError("El resultado no cumple el contrato: " + "; ".join(wrong[:3]))
    for file, content in ((PLAN, plan), (RESULT, result), (GRADE, graded and summary(graded))):
        if content:
            text = json.dumps(content, ensure_ascii=False, indent=2)
            (job.folder / file).write_text(text + "\n", "utf-8")
    place = (corner.x, corner.z)
    if graded:
        same = {"true": graded.true, "change": graded.plan.change, "missed": graded.plan.missed}
        draw(job.folder / DRAWING, found, plan, place, **same)
    else:
        draw(job.folder / DRAWING, found, plan, place)


def about(job: Job, scale: Scale) -> list[dict[str, Any]]:
    """What the person has to know about how it went, before looking at the plan."""
    notes = []
    asked = job.inputs["measures"]
    if not scale.used:
        why = "ninguna medida casa con lo que se ve" if asked else "no se ha dado ninguna medida"
        message = f"Escala sin corregir: {why}. Puede estar mal en un 15 % o más"
        notes.append(warning("scale-not-corrected", message, severity="error"))
    for reference in (*scale.used[1:], *scale.unfit):
        off = reference.estimated * scale.factor / reference.real - 1
        if abs(off) > 0.04:
            side = "más" if off > 0 else "menos"
            message = f"{MEASURES[reference.what]}: sale un {abs(off):.0%} {side} de lo medido"
            notes.append(warning("measures-disagree", message.replace("%", " %")))
    for what in scale.unclear:
        message = f"{MEASURES[what]}: hay varias parecidas. Para saber cuál es, da otra medida"
        notes.append(warning("measure-unclear", message))
    note, (_, seen) = gather.read(job.folder), views.load(job.folder)
    lost = len(note["names"]) - len(seen)
    if lost > 0.1 * len(note["names"]):
        message = f"{lost} de {len(note['names'])} fotogramas no se han podido situar"
        notes.append(warning("frames-not-placed", message))
    message = "Puertas, ventanas y muebles no se buscan todavía. Cada hueco es un paso de la cámara"
    notes.append(warning("furniture-not-searched", message, severity="info"))
    message = (
        "El difuminado automático no lo tapa todo. Los fotogramas de trabajo no se enseñan a nadie"
    )
    notes.append(warning("redaction-not-perfect", message))
    return notes


def report(
    job: Job,
    plan: dict[str, Any],
    notes: list[dict[str, Any]],
    scale: Scale,
    graded: Grade | None,
) -> dict[str, Any]:
    note, (_, seen) = gather.read(job.folder), views.load(job.folder)
    video = Path(job.inputs["video"])
    now = datetime.now(UTC)
    first = scale.used[0] if scale.used else None
    return {
        "schema": "scan-result/1",
        "scanId": re.sub(r"[^A-Za-z0-9_-]+", "-", f"{video.stem}-{now:%Y%m%d-%H%M%S}")[-64:],
        "createdAt": now.isoformat(timespec="seconds"),
        "plan": plan,
        "realView": None,
        "metrics": {
            "videoSeconds": round(note["seconds"], 1),
            "framesUsed": len(seen),
            "framesDiscarded": note["blurry"] + note["repeated"] + len(note["names"]) - len(seen),
            "scaleReference": first
            and {
                "what": MEASURES[first.what],
                "realMeters": first.real,
                "estimatedMeters": round(first.estimated, 3),
            },
            "stageSeconds": {name: stage["seconds"] for name, stage in job.stages.items()},
            "accuracy": graded
            and {
                "wallsWithin25cm": round(graded.plan.recall, 4),
                "doorsFound": round(graded.doors, 4),
                "desksInPlace": 0,
                "chairsFound": 0,
                "medianWallErrorMeters": round(min(graded.plan.median_error, 99), 3),
            },
        },
        "models": [locked(model).as_contract() for model in (*USED, depth.NETWORK)],
        "warnings": notes[:500],
    }


def summary(graded: Grade) -> dict[str, Any]:
    """Every number of the comparison, also the ones that have no place in the contract."""

    def figures(one: Any) -> dict[str, Any]:
        return {
            "pared verdadera a menos de 25 cm": round(one.recall, 4),
            "pared dibujada que existe": round(one.precision, 4),
            "error mediano en metros": round(min(one.median_error, 99), 3),
            "por tipo de pared": {
                kind: {"encontrada": round(share.recall, 4), "metros": round(share.meters, 1)}
                for kind, share in one.by_kind.items()
            },
        }

    return {
        "planta": figures(graded.plan),
        "antes de la rejilla": figures(graded.before_grid),
        "puertas verdaderas con su hueco": round(graded.doors, 4),
        "error de la cámara en metros": {
            "mediana": round(graded.camera_median, 3),
            "máximo": round(graded.camera_worst, 3),
        },
    }
