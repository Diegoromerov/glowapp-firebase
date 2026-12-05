import json
import tempfile
import unittest
from pathlib import Path

from select_assetlinks import copy_assetlinks, select_assetlinks_file


class SelectAssetLinksTest(unittest.TestCase):
    def setUp(self):
        self.source_directory = (
            Path(__file__).resolve().parents[1] / "web" / ".well-known"
        )

    def test_preview_and_staging_select_qa_declaration(self):
        expected = self.source_directory / "assetlinks.qa.json"
        self.assertEqual(select_assetlinks_file("preview", self.source_directory), expected)
        self.assertEqual(select_assetlinks_file("staging", self.source_directory), expected)

    def test_live_selects_empty_declaration_until_live_certificate_is_known(self):
        selected = select_assetlinks_file("live", self.source_directory)
        self.assertEqual(selected.name, "assetlinks.live.json")
        self.assertEqual(json.loads(selected.read_text(encoding="utf-8")), [])

    def test_legacy_qa_assetlinks_matches_channel_specific_qa_declaration(self):
        legacy = json.loads((self.source_directory / "assetlinks.json").read_text())
        qa = json.loads((self.source_directory / "assetlinks.qa.json").read_text())
        self.assertEqual(legacy, qa)

    def test_copy_uses_selected_channel_file(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            destination = Path(temporary_directory) / ".well-known" / "assetlinks.json"
            source = copy_assetlinks("staging", self.source_directory, destination)
            self.assertEqual(source.name, "assetlinks.qa.json")
            self.assertEqual(destination.read_bytes(), source.read_bytes())

    def test_unknown_channel_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "Canal App Links desconocido"):
            select_assetlinks_file("unknown", self.source_directory)


if __name__ == "__main__":
    unittest.main()
