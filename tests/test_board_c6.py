"""Offline regression tests for the documentation only."""
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ci"))
sys.dont_write_bytecode = True
import board_c6


class BoardDocumentation(unittest.TestCase):
    def test_checked_in_document(self):
        subprocess.run([sys.executable, ROOT / "ci/board_c6.py"], check=True)

    def test_profile_is_authoritative(self):
        pins = json.loads((ROOT / "bridge/profiles.json").read_text())["esp32c6"]
        rows = [line.split("|") for line in board_c6.render().splitlines() if line.startswith("| `")]
        self.assertEqual([int(row[2]) for row in rows[:len(pins)]], pins)
        self.assertEqual(len(rows), len(pins) + 3)

    def test_drift(self):
        original = Path.read_text
        cases = [
            ("config/board_c6.json", '"hardware_verified": false', '"hardware_verified": true', "unverified"),
            ("config/board_c6.json", '"channel": 1', '"channel": 2', "receiver.c"),
            ("bridge/main/profile.c", "S1,S2,S3,ESC", "S2,S1,S3,ESC", "Output order"),
            ("bridge/build.sh", "service|unified|telemetry", "service|unified", "Build modes"),
            ("bridge/main/adc_c6.c", "ADC_C6=1", "ADC_C6=0", "ADC mapping"),
        ]
        for path, old, new, error in cases:
            def modified(file, **kwargs):
                source = original(file, **kwargs)
                return source.replace(old, new) if file == ROOT / path else source

            with self.subTest(path=path), patch.object(Path, "read_text", modified):
                with self.assertRaisesRegex(ValueError, error):
                    board_c6.render()


if __name__ == "__main__":
    unittest.main()
