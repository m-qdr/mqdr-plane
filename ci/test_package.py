from package import image, chips, pins
import hashlib
for target,idnum in chips.items():
    pins(target)
    # Small synthetic, checksummed image for validating the offline checker.
    b=bytearray(48)
    b[0]=233
    b[1]=1
    b[12]=idnum
    b[23]=1
    b[28]=4
    b[47]=239
    b+=hashlib.sha256(b).digest()
    image(b,target)
    for n in [0,12,23,28,32,47,79]:
        bad=b.copy()
        bad[n]^=1
        try: image(bad,target)
        except ValueError: continue
        raise AssertionError(n)
print('PASS image rejection for all profiles')

import json, os, struct, subprocess, sys, tempfile, zipfile
from pathlib import Path
from package import partition_size, boot, part, app, docs


def entry(start, length, kind=1):
    return struct.pack('<HBBII20x', 0x50aa, kind, 0, start, length)


factory = entry(0x10000, 0x100000, 0)
nvs = entry(0x9000, 0x6000)
table = factory + nvs + entry(0xf000, 0x1000) + b'\xff'*32
assert partition_size(table) == 0x100000
for extra in [entry(0xa000, 1), entry(0xf000, 0x1001), entry(0x8000, 1),
              entry(0x400000, 1), entry(0xf000, 0), factory]:
    try:
        partition_size(factory + nvs + extra)
    except ValueError:
        continue
    raise AssertionError('invalid partition accepted')

# Exercise both CLI stages in an isolated repository with a synthetic builder.
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    env = dict(PATH=os.environ['PATH'], HOME=tmp, MQDR_BUILD_ROOT='build-fixture')
    cli = [sys.executable, '-B', str(Path(__file__).resolve().with_name('package.py'))]

    def run(*args, error=None):
        result = subprocess.run(args, cwd=root, env=env, capture_output=True, text=True)
        if error:
            assert result.returncode and error in result.stderr, result.stderr
        else:
            assert result.returncode == 0, result.stderr
        return result.stdout.strip()

    def put(name, value):
        path = root/name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(value if isinstance(value, (bytes, bytearray))
                         else value.encode())

    target = 'esp32c6'
    b[12] = chips[target]
    b[-32:] = hashlib.sha256(b[:-32]).digest()
    put('bridge/build.sh', 'cp -R fixture/. "$MQDR_BUILD_ROOT/$1/"\n')
    for name in docs:
        put(name, 'fixture')
    put('fixture/'+boot, b)
    version = (Path(__file__).resolve().parents[1]/'VERSION').read_text().strip()
    put('VERSION', version+'\n')
    program = bytearray(b[:32]) + bytearray(80)
    program[28] = 64
    program[48:80] = (version+'-bench').encode().ljust(32,b'\0')
    program[-1] = 239
    for octet in program[32:96]:
        program[-1] ^= octet
    program += hashlib.sha256(program).digest()
    put('fixture/'+app, program)
    put('fixture/'+part, table)
    put('fixture/flash_args', f'--flash-mode dio --flash-freq 80m --flash-size 4MB\n0 {boot}\n8000 {part}\n10000 {app}\n')
    put('fixture/project_description.json', json.dumps(dict(target=target, project_name='mqdr_crsf',
        project_version=version+'-bench', git_revision='fixture')))
    put('fixture/compile_commands.json', json.dumps([dict(file='/bridge/main/app.c',
        command='-DBRIDGE_MAP=RX_PIN=2,S1=18,S2=19,S3=20,ESC=3')]))
    put('fixture/sdkconfig', ''.join('CONFIG_'+x+'\n' for x in (
        'ESP_TASK_WDT_EN=y','ESP_TASK_WDT_INIT=y','ESP_TASK_WDT_PANIC=y',
        'ESP_TASK_WDT_TIMEOUT_S=1','FREERTOS_HZ=1000','ESPTOOLPY_FLASHSIZE_4MB=y')))
    run('git','init','-q')
    run('git','add','VERSION','bridge','radio','docs','fixture')
    commit = ['git','-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm']
    run(*commit, 'fixture')
    run(*cli, target, error='missing build provenance')
    run(*cli, '--build', target)
    run(*cli, '--build', target, error='FileExistsError')
    env['RELEASE_TAG'] = 'v'+version+'0'
    run(*cli, target, error='release tag mismatch')
    env['RELEASE_TAG'] = 'v'+version
    run(*cli, target)
    archive, = (root/'build-release').glob('MQDR_Plane-*.zip')
    with zipfile.ZipFile(archive) as z:
        manifest = json.loads(z.read('manifest.json'))
        assert manifest['commit'] == run('git','rev-parse','HEAD')
        assert manifest['release'] == 'v'+version
        assert manifest['firmware'] == version+'-bench'
    run(*cli, target, error='checksum already exists')
    path = Path(env['MQDR_BUILD_ROOT'])/target/app
    put(path, 'changed')
    run(*cli, target, error='build inputs changed')
    put(path, program)
    put(docs[0], 'changed')
    run(*cli, target, error='uncommitted build')
    run(*commit, 'another snapshot', docs[0])
    run(*cli, target, error='build commit mismatch')
print('PASS partition bounds, overlap, build provenance and CLI packaging')
