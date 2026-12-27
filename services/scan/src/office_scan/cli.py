"""uv run office-scan … — the only way in from outside."""

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

from office_scan import models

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


def main(arguments: Sequence[str] | None = None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(prog="office-scan", description="Del vídeo a la planta.")
    verbs = parser.add_subparsers(required=True, metavar="orden")

    verb = verbs.add_parser("modelos", help="descarga los modelos de models.lock.json")
    verb.set_defaults(run=fetch_models)

    verb = verbs.add_parser("sintetico", help="graba un vídeo dentro de la oficina de ejemplo")
    verb.add_argument("--salida", type=Path, default=WORK / "sintetico")
    verb.add_argument("--salas", help="solo estas salas, separadas por comas, para un vídeo corto")
    verb.add_argument(
        "--turno", type=float, default=0, help="para a los N minutos y sigue otro día"
    )
    verb.set_defaults(run=make_video)

    options = parser.parse_args(arguments)
    return options.run(options)


if __name__ == "__main__":
    sys.exit(main())
