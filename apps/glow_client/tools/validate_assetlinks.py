#!/usr/bin/env python3
"""Validate that Android App Links declare the signing certificate being built."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any


RELATION = "delegate_permission/common.handle_all_urls"
FINGERPRINT_PATTERN = re.compile(r"^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$")


def certificate_fingerprint(certificate_der: bytes) -> str:
    return ":".join(
        hashlib.sha256(certificate_der).hexdigest()[offset : offset + 2].upper()
        for offset in range(0, 64, 2)
    )


def contains_certificate_declaration(
    declarations: Any, package_name: str, fingerprint: str
) -> bool:
    if not isinstance(declarations, list):
        return False

    for declaration in declarations:
        if not isinstance(declaration, dict):
            continue
        target = declaration.get("target")
        if not isinstance(target, dict):
            continue
        if target.get("namespace") != "android_app":
            continue
        if target.get("package_name") != package_name:
            continue
        relations = declaration.get("relation")
        if not isinstance(relations, list) or RELATION not in relations:
            continue
        fingerprints = target.get("sha256_cert_fingerprints")
        if not isinstance(fingerprints, list):
            continue
        normalized = {
            value.upper()
            for value in fingerprints
            if isinstance(value, str) and FINGERPRINT_PATTERN.fullmatch(value.upper())
        }
        if fingerprint in normalized:
            return True
    return False


def validate_fingerprint(
    assetlinks_path: Path, fingerprint: str, package_name: str
) -> str:
    fingerprint = fingerprint.upper()
    if not FINGERPRINT_PATTERN.fullmatch(fingerprint):
        raise ValueError("La huella SHA-256 del certificado tiene un formato inválido.")

    try:
        declarations = json.loads(assetlinks_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError(f"No se pudo leer un assetlinks.json válido: {error}") from error

    if not contains_certificate_declaration(declarations, package_name, fingerprint):
        raise ValueError(
            "assetlinks.json no declara la huella del certificado Android "
            f"para {package_name}: {fingerprint}"
        )
    return fingerprint


def validate(assetlinks_path: Path, certificate_path: Path, package_name: str) -> str:
    try:
        certificate_der = certificate_path.read_bytes()
    except OSError as error:
        raise ValueError(f"No se pudo leer el certificado Android: {error}") from error
    if not certificate_der:
        raise ValueError("El certificado Android está vacío.")

    return validate_fingerprint(
        assetlinks_path, certificate_fingerprint(certificate_der), package_name
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assetlinks", required=True, type=Path)
    certificate = parser.add_mutually_exclusive_group(required=True)
    certificate.add_argument("--certificate-der", type=Path)
    certificate.add_argument("--fingerprint")
    parser.add_argument("--package", required=True)
    args = parser.parse_args()

    try:
        if args.fingerprint is not None:
            fingerprint = validate_fingerprint(
                args.assetlinks, args.fingerprint, args.package
            )
        else:
            fingerprint = validate(args.assetlinks, args.certificate_der, args.package)
    except ValueError as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1

    print(
        "Certificado Android validado contra assetlinks.json "
        f"para {args.package} ({fingerprint})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
