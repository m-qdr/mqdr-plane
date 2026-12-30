"""Package only listed bench artifacts. No programming or hardware discovery."""
import hashlib, json, os, re, struct, subprocess, sys, zipfile
from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from bridge.profile import pins

chips={'esp32':0,'esp32s2':2,'esp32c3':5,'esp32s3':9,'esp32c6':13,'esp32c5':23}
boot='bootloader/bootloader.bin'
part='partition_table/partition-table.bin'
app='mqdr_crsf.bin'
docs=['docs/RELEASE.md','radio/models/README.md','radio/models/GX12/MQDR.yml','radio/models/TX15-MAX/MQDR.yml']

def check(ok,msg):
    if not ok:
        raise ValueError(msg)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def image(data,chip):
    check(data[0]==0xe9 and data[23]==1 and int.from_bytes(data[12:14],'little')==chips[chip],'image target')
    check(sha(data[:-32])==data[-32:].hex(),'image SHA256')
    pos=24
    crc=0xef
    for _ in range(data[1]):
        length=struct.unpack_from('<I',data,pos+4)[0]
        pos+=8
        check(pos+length<len(data)-32,'segment overflow')
        for b in data[pos:pos+length]:
            crc ^= b
        pos+=length
    check(data[(pos//16)*16+15]==crc,'image checksum')

inputs = [boot, part, app, 'flash_args', 'project_description.json',
          'compile_commands.json', 'sdkconfig']
stamp = 'build-source.json'


def snapshot():
    commit = subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
    status = subprocess.check_output(['git','status','--porcelain','--untracked-files=all',
                                      '--','VERSION','bridge','ci','.github/workflows',*docs])
    check(not status, 'uncommitted build or packaging inputs')
    return commit


def build_path(chip, commit):
    check(chip in chips, 'unknown target')
    base = os.environ.get('MQDR_BUILD_ROOT', 'build-source-' + commit[:10])
    check(re.fullmatch(r'build-[A-Za-z0-9._-]+', base) and '..' not in base, 'invalid build root')
    return Path(base)/chip


def record(commit, chip, data):
    return dict(commit=commit, target=chip, sha256={n:sha(data[n]) for n in inputs})


def build(chip):
    commit = snapshot()
    root = build_path(chip, commit)
    # Never attest pre-existing or incremental outputs.
    root.mkdir(parents=True, exist_ok=False)
    subprocess.run(['sh','bridge/build.sh',chip], check=True,
                   env=dict(os.environ, MQDR_BUILD_ROOT=str(root.parent)))
    data = {n:(root/n).read_bytes() for n in inputs}
    check(snapshot() == commit, 'source changed during build')
    with (root/stamp).open('x') as f:
        json.dump(record(commit, chip, data), f, sort_keys=True)


def partition_size(table):
    check(0 < len(table) <= 4096 and len(table)%32 == 0, 'partition table length')
    ranges = []
    factory = []
    ended = False
    for i in range(0,len(table),32):
        row = table[i:i+32]
        magic,t,sub,start,size = struct.unpack_from('<HBBII',row)
        if row == b'\xff'*32:
            ended = True
            continue
        check(not ended, 'entry after partition terminator')
        if magic == 0xebeb:
            ended = True
            continue
        check(magic == 0x50aa and size and start >= 0x9000 and start+size <= 4194304,
              'invalid partition')
        ranges.append((start,start+size))
        if (t,sub) == (0,0):
            check(start == 65536, 'factory address')
            factory.append(size)
    ranges.sort()
    for left,right in zip(ranges,ranges[1:]):
        check(left[1] <= right[0], 'partition overlap')
    check(len(factory) == 1, 'factory partition')
    return factory[0]


def package(chip):
    commit = snapshot()
    root = build_path(chip, commit)
    check((root/stamp).is_file(), 'missing build provenance, use --build in a fresh root')
    source = json.loads((root/stamp).read_text())
    check(source['commit'] == commit, 'build commit mismatch')
    data = {n:(root/n).read_bytes() for n in inputs}
    check(source == record(commit, chip, data), 'build inputs changed')
    p=pins(chip)
    desc=json.loads(data['project_description.json'].decode())
    check(desc['target']==chip and desc['project_name']=='mqdr_crsf','wrong build')
    keys=('RX_PIN','S1','S2','S3','ESC')
    gpio=dict(zip(keys,p))
    signature='-DBRIDGE_MAP='+','.join(f'{k}={v}' for k,v in gpio.items())
    commands=json.loads(data['compile_commands.json'].decode())
    check(any(c['file'].endswith('/bridge/main/app.c') and signature in c['command'] for c in commands),'stale GPIO')
    check(not any('-DMQDR_ADC' in c['command'] or c['file'].endswith('/adc_c6.c') for c in commands),'ADC forbidden in release')
    config=data['sdkconfig'].decode().splitlines()
    for option in ['ESP_TASK_WDT_EN=y','ESP_TASK_WDT_INIT=y','ESP_TASK_WDT_PANIC=y','ESP_TASK_WDT_TIMEOUT_S=1','FREERTOS_HZ=1000','ESPTOOLPY_FLASHSIZE_4MB=y']:
        check('CONFIG_'+option in config,option)
    files={n:data[n] for n in [boot,part,app,'flash_args']}
    for n in (boot,app):
        image(files[n],chip)
    offset={'esp32':4096,'esp32s2':4096,'esp32c5':8192}.get(chip,0)
    lines=files['flash_args'].decode().strip().splitlines()
    check(re.fullmatch(r'--flash-mode dio --flash-freq (40|80)m --flash-size 4MB',lines[0].replace('_','-')),'flash settings')
    addresses={name:int(a,16) for a,name in (line.split() for line in lines[1:])}
    check(len(lines)==4 and addresses=={boot:offset,part:32768,app:65536},'flash layout')
    check(len(files[boot])+offset<=32768 and len(files[part])<=4096,'overlap')
    capacity = partition_size(files[part])
    check(len(files[app]) <= capacity, 'app partition')
    for n in docs:
        check(not Path(n).is_symlink(),'symlink')
        files[n]=Path(n).read_bytes()
    check(snapshot() == commit, 'source changed during packaging')
    version=os.environ.get('RELEASE_TAG') or 'local-'+commit[:10]
    check(re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+|local-[0-9a-f]{10}',version),'version')
    base = Path('VERSION').read_text().strip()
    check(re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', base), 'invalid VERSION')
    check(desc['project_version'] == base + '-bench', 'firmware version mismatch')
    check(data[app][48:80].split(b'\0')[0] == desc['project_version'].encode(), 'app version mismatch')
    check(not version.startswith('v') or version == 'v' + base, 'release tag mismatch')
    manifest=dict(telemetry=False,project='MQDR_Plane',target=chip,profile=gpio,release=version,commit=commit,
                  firmware=desc['project_version'],idf=desc['git_revision'],edgetx='2.12.6',
                  status='offline build only, bench validation required',instructions='docs/RELEASE.md',
                  offsets=addresses,partition_bytes=capacity,app_bytes=len(files[app]),
                  sha256={n:sha(b) for n,b in files.items()})
    files['manifest.json']=(json.dumps(manifest,indent=2,sort_keys=True)+'\n').encode()
    files['SHA256SUMS']=''.join(f'{sha(files[n])}  {n}\n' for n in sorted(files)).encode()
    dest=Path('build-release')/f'MQDR_Plane-{version}-{chip}.zip'
    dest.parent.mkdir(exist_ok=True)
    check(not dest.with_suffix('.zip.sha256').exists(), 'checksum already exists')
    with zipfile.ZipFile(dest,'x') as z:
        for n,b in sorted(files.items()):
            z.writestr(zipfile.ZipInfo(n),b,compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(dest) as z:
        check(z.testzip() is None and {n:z.read(n) for n in z.namelist()}==files,'zip readback')
    with dest.with_suffix('.zip.sha256').open('x') as f:
        f.write(f'{sha(dest.read_bytes())}  {dest.name}\n')
    print(dest,len(files[app]),capacity)
if __name__=='__main__':
    if len(sys.argv)==3 and sys.argv[1]=='--build':
        build(sys.argv[2])
    elif len(sys.argv)==2:
        package(sys.argv[1])
    else:
        sys.exit('usage: ci/package.py [--build] TARGET')
