import json
import unittest
from pathlib import Path


class FirebasePermissionsPolicyTest(unittest.TestCase):
    def test_same_origin_voice_input_is_allowed(self):
        config_path = Path(__file__).resolve().parents[1] / "firebase.json"
        config = json.loads(config_path.read_text(encoding="utf-8"))
        headers = config["hosting"]["headers"]
        policy = next(
            header["value"]
            for rule in headers
            for header in rule["headers"]
            if header["key"].lower() == "permissions-policy"
        )

        self.assertIn("microphone=(self)", policy)
        self.assertNotIn("microphone=()", policy)
        self.assertIn("camera=(self)", policy)
        self.assertIn("geolocation=(self)", policy)


if __name__ == "__main__":
    unittest.main()
