"""MQDR1 USB collector. Offline validation by default, never flashes a board."""
import argparse
import io
import json
from pathlib import Path
import struct
import zlib

N = 16380

def read_run(stream):
    rows, blocks = [], []
    for k in range(8):
        tag, seq, t, free, minimum = stream.readline(128).split()
        if tag != b'MQDR1' or int(seq) != k:
            raise ValueError('unexpected block')
        kind, count, crc, elapsed = stream.readline(128).split()
        if kind != b'DATA' or int(count) != N or int(elapsed) <= 0:
            raise ValueError('invalid DATA header')
        raw = stream.read(2*N)
        if len(raw) != 2*N or zlib.crc32(raw) != int(crc,16):
            raise ValueError('short read or CRC mismatch')
        dt = int(t)-rows[-1]['start_us'] if rows else None
        if dt is not None and dt <= 0:
            raise ValueError('nonmonotonic timer')
        iq = [(i,-q) for i,q in struct.iter_unpack('bb',raw)]
        rows.append(dict(index=k,start_us=int(t),interval_us=dt,trigger_us=int(elapsed),
                         heap=int(free),minimum=int(minimum),crc32=crc.decode(),
                         power=sum(i*i+q*q for i,q in iq)/N))
        blocks.append(raw)
    tag, need, duration, candidates = stream.readline(128).split()
    if tag != b'BENCH' or int(need)<=0 or int(duration)<-1 or int(candidates) not in (0,1):
        raise ValueError('invalid benchmark')
    bench=dict(scratch=int(need),synthetic_us=int(duration),candidates=int(candidates))
    if stream.readline(128).strip() != b'END':
        raise ValueError('incomplete run')
    return rows, blocks, bench

def test():
    raw = bytes([3,252])*N
    data = b''.join(f'MQDR1 {k} {k*50000} 60000 50000\nDATA {N} {zlib.crc32(raw):08x} 1030\n'.encode()+raw for k in range(8))+b'BENCH 8000 1234 0\nEND\n'
    rows, blocks, bench = read_run(io.BytesIO(data))
    assert bench['synthetic_us']==1234 and rows[-1]['interval_us']==50000 and rows[0]['power']==25 and len(blocks)==8
    for bad in (data[:-9],data.replace(raw,b'X'+raw[1:],1),data.replace(b'MQDR1 1',b'MQDR1 2',1)):
        try:
            read_run(io.BytesIO(bad))
        except ValueError:
            continue
        raise AssertionError('invalid input accepted')
    print('PASS offline: 8 bursts, CRC, truncation, sequence')

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--port')
    p.add_argument('--out',type=Path)
    args=p.parse_args()
    if not args.port:
        test()
    else:
        if not args.out:
            p.error('supply a fresh --out directory')
        import serial
        args.out.mkdir(parents=True,exist_ok=False)
        with serial.Serial(args.port,115200,timeout=4,write_timeout=2) as port:
            port.reset_input_buffer()
            port.write(b'MQDR1\n')
            rows, blocks, bench = read_run(port)
        for k,block in enumerate(blocks):
            (args.out/f'{k}.i-negq8').write_bytes(block)
        (args.out/'metrics.json').write_text(json.dumps(dict(bursts=rows,bench=bench),indent=2))
        print(json.dumps(dict(bursts=rows,bench=bench),indent=2))
