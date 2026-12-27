"""uv run office-scan … — the only way in from outside."""

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

from office_scan import models
from office_scan.job import OutOfTime, awake

WORK = Path(__file__).resolve().parents[2] / "work"
UNFINISHED = 3


def fetch_models(_: argparse.Namespace) -> int:
    for entry in models.lock_entries():
        print(f"{entry['id']} · {entry['license']} · {entry['purpose']}")
        models.fetch(entry["id"])
    print(f"Modelos listos en {models.MODELS_DIR}")
    return 0


def make_video(options: argparse.Namespace) -> int:
    from office_scan.synthetic.video import VIDEO, shoot

    rooms = options.salas.split(",") if options.salas else None
    done = shoot(options.salida, rooms, options.turno * 60)
    if done < 1:
        print(f"Vídeo al {done:.0%}. Repite la misma orden y sigue donde lo ha dejado.")
        return UNFINISHED
    print(
        f"Vídeo en {options.salida / VIDEO}, y su respuesta exacta en {options.salida / 'verdad'}"
    )
    return 0


def measure_redaction(options: argparse.Namespace) -> int:
    from office_scan.synthetic.leaks import leaks

    for kind, parts in leaks(options.carpeta).items():
        found = [f"{name}: {part:.1%}" for name, part in parts.items() if part is not None]
        print(f"{kind:10s} {' · '.join(found) or 'no sale ninguna'}")
    return 0


def scan(options: argparse.Namespace) -> int:
    from office_scan import pipeline

    out = options.salida or WORK / options.video.stem
    try:
        job = pipeline.scan(options.video, out, dict(options.medida or []), options.turno * 60)
    except OutOfTime:
        print("Se acaba el turno. Repite la misma orden y sigue donde lo ha dejado.")
        return UNFINISHED
    for name, stage in job.stages.items():
        print(f"{name:12s} {stage['seconds']:7.0f} s {stage['peakMb']:6d} MB")
    for name in (pipeline.PLAN, pipeline.RESULT, pipeline.DRAWING):
        print(out / name)
    graded = out / pipeline.GRADE
    if graded.exists():
        print(graded.read_text("utf-8"))
    return 0


def measure(text: str) -> tuple[str, float]:
    from office_scan.survey import LIMITS

    name, _, value = text.partition("=")
    low, high = LIMITS.get(name, (0, 0))
    try:
        meters = float(value.replace(",", "."))
    except ValueError:
        meters = 0
    if not low < meters < high:
        options = ", ".join(LIMITS)
        message = f"«{text}»: se escribe puerta=0.90, en metros. Vale {options}"
        raise argparse.ArgumentTypeError(message)
    return name, meters


def main(arguments: Sequence[str] | None = None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(prog="office-scan", description="Del vídeo a la planta.")
    verbs = parser.add_subparsers(required=True, metavar="orden")
    turn = {"type": float, "default": 0, "metavar": "MINUTOS"}
    turn["help"] = "trabaja estos minutos y para. La misma orden sigue donde lo ha dejado"

    verb = verbs.add_parser("escanear", help="de un vídeo a un borrador de planta: la de siempre")
    verb.add_argument("video", type=Path, help="tal como sale del móvil")
    verb.add_argument(
        "--medida",
        type=measure,
        action="append",
        help="algo medido con metro: puerta=0.90, altura=2.70 (del suelo al techo) o pared=6.35 "
        "(una larga, de esquina a esquina). Mejor las tres: manda la más exacta que encaje",
    )
    verb.add_argument("--salida", type=Path, help="carpeta de trabajo y de resultados")
    verb.add_argument("--turno", **turn)
    verb.set_defaults(run=scan)

    verb = verbs.add_parser("modelos", help="descarga los modelos de models.lock.json")
    verb.set_defaults(run=fetch_models)

    verb = verbs.add_parser("sintetico", help="graba un vídeo dentro de la oficina de ejemplo")
    verb.add_argument("--salida", type=Path, default=WORK / "sintetico")
    verb.add_argument("--salas", help="solo estas salas, separadas por comas, para un vídeo corto")
    verb.add_argument("--turno", **turn)
    verb.set_defaults(run=make_video)

    verb = verbs.add_parser(
        "difuminado",
        help="cuánto de lo privado se tapó, en 300 fotogramas del escaneo de un vídeo sintético",
    )
    verb.add_argument("carpeta", type=Path, help="la de --salida del escaneo")
    verb.set_defaults(run=measure_redaction)

    given = list(sys.argv[1:] if arguments is None else arguments)
    if given and given[0] not in (*verbs.choices, "-h", "--help"):
        given.insert(0, "escanear")  # office-scan <vídeo> …, sin más
    options = parser.parse_args(given)
    try:
        with awake():
            return options.run(options)
    except ValueError as error:
        print(f"No se puede: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
