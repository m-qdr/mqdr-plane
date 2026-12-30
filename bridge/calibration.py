"""Validate the bench ADC calibration before a telemetry build (no nominal fallback)."""
import argparse
import re
from pathlib import Path

def valid(points):
    if len(points)!=4: return False
    a,p,b,q=points
    if not (1100<=a<=1600 and 1601<=b<=1900 and 8500<=p<=11000 and 11500<=q<=12600):
        return False
    d=b-a; v=q-p
    return d>=200 and 67*d<=10*v<=73*d and 67*a<=10*p<=73*a and 67*b<=10*q<=73*b

def validate(text,mode):
    text=text.rstrip("\r\n")
    if len(text)>24 or not re.fullmatch(r"[0-9]{1,5},[0-9]{1,5},[0-9]{1,5},[0-9]{1,5}",text):
        raise ValueError("Invalid calibration record format")
    points=tuple(int(x) for x in text.split(","))
    if mode in ("service","unified"):
        if points!=(0,0,0,0): raise ValueError("Runtime NVS profiles require zero build-time points")
    elif mode=="telemetry":
        if not valid(points): raise ValueError("Measured calibration points outside accepted limits")
    else: raise ValueError("Invalid ADC mode")
    return ",".join(str(x) for x in points)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--mode",choices=("service","unified","telemetry"),required=True)
    group=parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--points")
    group.add_argument("--file",type=Path)
    args=parser.parse_args()
    try:
        if args.file is not None:
            if not args.file.is_file() or args.file.is_symlink() or args.file.stat().st_size>64:
                raise ValueError("Measured calibration file missing or invalid")
            record=args.file.read_text()
        else: record=args.points
        print(validate(record,args.mode))
    except (OSError,ValueError) as exc:
        # Never include the calibration data itself in an error.
        parser.exit(2, f"Calibration rejected: {exc if isinstance(exc,ValueError) else 'cannot read measured calibration file'}\n")
if __name__=="__main__": main()
