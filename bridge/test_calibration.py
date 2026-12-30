"""Software-only fixtures; never copy these values into private/c6-calibration.csv."""
import unittest
from calibration import validate, valid
class Calibration(unittest.TestCase):
    def test_nvs_profiles(self):
        for mode in ("service","unified"):
            self.assertEqual(validate("0,0,0,0",mode),"0,0,0,0")
            with self.assertRaises(ValueError): validate("1400,9800,1800,12600",mode)
    def test_fixture(self):
        self.assertEqual(validate("1400,9800,1800,12600\n","telemetry"),"1400,9800,1800,12600")
    def test_divider(self):
        for low,high in ((1390,1769),(1414,1800),(1439,1831)):
            self.assertTrue(valid((low,9900,high,12600)))
        for points in ((1650,9900,2100,12600),(1500,9900,1909,12600),
                       (1400,9800,1770,12600),(1400,9800,1830,12600),
                       (1540,9900,1960,12600),(1297,9900,1651,12600)):
            self.assertFalse(valid(points))
    def test_invalid(self):
        for record in ("0,0,0,0","1400,9800,1400,12600","1400,9800,2000,11700",
                       "1099,9800,1800,12600","1400,9800,1800,12601","1400, 9800,1800,12600",
                       "1400,9800,1800,12600,0","1400,9800,1800,12600;echo x","1400,9800,1800,12600\n0,0,0,0"):
            with self.subTest(record=record), self.assertRaises(ValueError): validate(record,"telemetry")
if __name__=="__main__": unittest.main()
