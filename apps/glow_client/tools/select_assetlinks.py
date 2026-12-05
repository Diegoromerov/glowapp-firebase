#!/usr/bin/env python3
"""Select the Android App Links declaration for a deployment channel."""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path


CHANNEL_ASSETLINKS = {
    "preview": "assetlinks.qa.json",
    "staging": "assetlinks.qa.json",
    "live": "assetlinks.live.json",
}


def select_assetlinks_file(channel: str, source_directory: Path) -> Path:
    try:
        filename = CHANNEL_ASSETLINKS[channel]
    except KeyError as error:
        raise ValueError(f"Canal App Links desconocido: {channel}") from error

    source = source_directory / filename
    try:
        declarations = json.loads(source.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"No se pudo leer {source.name} como JSON válido.") from error

    if not isinstance(declarations, list):
        raise ValueError(f"{source.name} debe contener una lista JSON de declaraciones.")
    return source


def copy_assetlinks(channel: str, source_directory: Path, destination: Path) -> Path:
    source = select_assetlinks_file(channel, source_directory)
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination)
    return source


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", required=True)
    parser.add_argument("--source-directory", required=True, type=Path)
    parser.add_argument("--destination", required=True, type=Path)
    args = parser.parse_args()

    try:
        source = copy_assetlinks(args.channel, args.source_directory, args.destination)
    except ValueError as error:
        parser.error(str(error))

    print(f"App Links {args.channel}: se seleccionó {source.name}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
