import json,sys
from pathlib import Path
profiles=json.loads(Path(__file__).with_name('profiles.json').read_text())
reserved={'esp32c6':{4,5,8,9,12,13,15,16,17},'esp32c5':{2,7,11,12,13,14,25,27,28,*range(16,23)},
'esp32c3':{2,8,9,18,19,20,21,*range(12,18)},'esp32':{0,1,2,3,5,12,15,16,17,*range(6,12)},
'esp32s2':{0,19,20,45,46,43,44,*range(22,33)},'esp32s3':{0,3,19,20,43,44,45,46,*range(22,38)}}
def pins(t):
    p=profiles[t]
    if len(p)!=5 or len(set(p))!=5 or set(p)&reserved[t] or not all(type(i)==int and 0<=i<49 for i in p):
        raise ValueError(t)
    return p
if __name__=='__main__':
    print(','.join(f'{k}={v}' for k,v in zip(('RX_PIN','S1','S2','S3','ESC'),pins(sys.argv[1]))))
