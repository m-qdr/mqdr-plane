"""Generate a USB-only C6 experiment from the exact ESP-SDR tree."""
from pathlib import Path
import subprocess
import shutil
import json
root = Path.cwd()
src = root/'.cache/esp-sdr'
dst = root/'build-sdr-src'
rev = '3ab3b65bb62f2d9427ee33c2c3b627427e729294'
def head(p):
    return subprocess.check_output(['git','-C',p,'rev-parse','HEAD'],text=True).strip()
assert head(src) == rev
profiles = json.loads((src/'firmware-targets.json').read_text())['profiles']
assert head(root/'.sdk/idf') == next(x['idf_ref'] for x in profiles if x['id']=='esp32c6')
if not (dst/'.prepared').exists():
    dst.mkdir(exist_ok=True)
    with subprocess.Popen(['git','-C',src,'archive',rev],stdout=subprocess.PIPE) as p:
        subprocess.run(['tar','xf','-','-C',dst],stdin=p.stdout,check=True)
        assert p.wait()==0
    (dst/'.prepared').write_text(rev)
assert (dst/'.prepared').read_text()==rev
path = Path('main/families/c5_c6_c61/receiver.c')
s = subprocess.check_output(['git','-C',src,'show',rev+':'+str(path)],text=True)
s=s[:s.index('    esp_err_t e = nvs_flash_init')] + s[s.index('    usb_serial_jtag_driver_config_t usb'):]
s=s.replace('wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();','wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();\n    cfg.nvs_enable = 0;')
marker='static void handle_command(char *line) {'
s="#include \"esp_system.h\"\n"+s.replace(marker,marker+'\n'+(root/'research/sdr/command.inc').read_text())
assert 'nvs_flash_erase(' not in s and 'MQDR1' in s
(dst/path).write_text(s)
cfg='sdkconfig.defaults.esp32c6'
lines=(src/cfg).read_text().splitlines()
lines=[x for x in lines if not x.startswith(('CONFIG_ESP_SDR_UART','CONFIG_ESP_CONSOLE_UART_DEFAULT','CONFIG_ESPTOOLPY_FLASHSIZE_2MB'))]
(dst/cfg).write_text('\n'.join(lines)+'''
CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y
CONFIG_ESP_CONSOLE_NONE=y
CONFIG_ESP_SDR_UART_ENABLED=n
CONFIG_ESP_PHY_CALIBRATION_AND_DATA_STORAGE=n
CONFIG_ESP_WIFI_NVS_ENABLED=n
''')
serial=Path('main/common/burst_serial.c')
(dst/serial).write_text((src/serial).read_text().replace('    burst_gpio_init();','    /* No GPIO initialization on this bench build. */'))
dsp=src/'components/esp-dsp'
assert head(dsp)=='a53a0756833c045311ea1d79a2badf495cdfde4c'
if not (dst/'components/esp-dsp/CMakeLists.txt').exists():
    shutil.copytree(dsp,dst/'components/esp-dsp',dirs_exist_ok=True,ignore=shutil.ignore_patterns('._*','.git'))
chip=root/'.cache/ChiplessLRS'
assert head(chip)=='4bc68f3bd149d2d458c58d5184c8b6714aebbc8f'
for file in ('lora_rx.c','lora_rx.h'):
    code=subprocess.check_output(['git','-C',chip,'show','HEAD:esp-sdr-main/main/targets/esp32s3/'+file],text=True)
    if file.endswith('.c'):
        assert code.count('#ifdef ESP_PLATFORM')==2
        code=code.replace('#ifdef ESP_PLATFORM','#if 0 /* MQDR C6 uses the portable FFT instead of S3 assembly */')
    (dst/'main'/file).write_text(code)
cm=Path('main/CMakeLists.txt')
(dst/cm).write_text((src/cm).read_text().replace('SRCS "${receiver}"','SRCS "lora_rx.c" "${receiver}"'))
(dst/path).write_text('#include "esp_heap_caps.h"\n#include "../../lora_rx.h"\n'+s)
