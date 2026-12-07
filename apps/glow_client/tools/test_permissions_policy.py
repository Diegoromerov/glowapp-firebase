import json
import re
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

        nginx_path = Path(__file__).resolve().parents[1] / "nginx.conf"
        nginx_config = nginx_path.read_text(encoding="utf-8")
        nginx_match = re.search(
            r'add_header\s+Permissions-Policy\s+"([^"]+)"\s+always;',
            nginx_config,
        )
        self.assertIsNotNone(nginx_match, "Nginx must send Permissions-Policy")
        nginx_policy = nginx_match.group(1)

        for server, server_policy in (
            ("Firebase Hosting", policy),
            ("Railway Nginx", nginx_policy),
        ):
            with self.subTest(server=server):
                self.assertIn("microphone=(self)", server_policy)
                self.assertNotIn("microphone=()", server_policy)
                self.assertIn("camera=(self)", server_policy)
                self.assertIn("geolocation=(self)", server_policy)


if __name__ == "__main__":
    unittest.main()
