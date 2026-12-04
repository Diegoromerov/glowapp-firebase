import json
import tempfile
import unittest
from pathlib import Path

from validate_assetlinks import certificate_fingerprint, validate, validate_fingerprint


class ValidateAssetLinksTest(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.root = Path(self.temp_dir.name)
        self.certificate = b"stable production certificate fixture"
        self.fingerprint = certificate_fingerprint(self.certificate)
        self.certificate_path = self.root / "certificate.der"
        self.certificate_path.write_bytes(self.certificate)
        self.assetlinks_path = self.root / "assetlinks.json"

    def write_declarations(self, fingerprint=None, package="com.glowapp.glow_client"):
        entry = {
            "relation": ["delegate_permission/common.handle_all_urls"],
            "target": {
                "namespace": "android_app",
                "package_name": package,
                "sha256_cert_fingerprints": [fingerprint or self.fingerprint],
            },
        }
        self.assetlinks_path.write_text(json.dumps([entry]), encoding="utf-8")

    def test_accepts_matching_live_certificate(self):
        self.write_declarations()
        self.assertEqual(
            validate(
                self.assetlinks_path,
                self.certificate_path,
                "com.glowapp.glow_client",
            ),
            self.fingerprint,
        )

    def test_accepts_matching_apk_fingerprint(self):
        self.write_declarations()
        self.assertEqual(
            validate_fingerprint(
                self.assetlinks_path,
                self.fingerprint.lower(),
                "com.glowapp.glow_client",
            ),
            self.fingerprint,
        )

    def test_rejects_mismatched_apk_fingerprint(self):
        self.write_declarations()
        other_fingerprint = "00:" + ":".join(["00"] * 31)
        with self.assertRaisesRegex(ValueError, "no declara la huella"):
            validate_fingerprint(
                self.assetlinks_path, other_fingerprint, "com.glowapp.glow_client"
            )

    def test_rejects_malformed_apk_fingerprint(self):
        self.write_declarations()
        with self.assertRaisesRegex(ValueError, "formato inválido"):
            validate_fingerprint(
                self.assetlinks_path, "not-a-fingerprint", "com.glowapp.glow_client"
            )

    def test_rejects_certificate_not_declared(self):
        self.write_declarations("00:" + ":".join(["00"] * 31))
        with self.assertRaisesRegex(ValueError, "no declara la huella"):
            validate(
                self.assetlinks_path,
                self.certificate_path,
                "com.glowapp.glow_client",
            )

    def test_rejects_declaration_for_another_package(self):
        self.write_declarations(package="com.glowapp.glow_provider")
        with self.assertRaisesRegex(ValueError, "no declara la huella"):
            validate(
                self.assetlinks_path,
                self.certificate_path,
                "com.glowapp.glow_client",
            )

    def test_rejects_invalid_json(self):
        self.assetlinks_path.write_text("{invalid", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "assetlinks.json válido"):
            validate(
                self.assetlinks_path,
                self.certificate_path,
                "com.glowapp.glow_client",
            )


if __name__ == "__main__":
    unittest.main()
