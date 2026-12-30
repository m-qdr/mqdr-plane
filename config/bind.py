"""Prepare only the four ChiplessLRS link bytes locally, never touch USB."""
import getpass
import hashlib
import os
from pathlib import Path
import sys
import tempfile
import warnings

def link_uid(phrase):
    raw = phrase.encode('utf-8')
    if not 1 <= len(raw) <= 116 or any(c < 32 for c in raw):
        raise ValueError('Нужна фраза длиной 1–116 байт UTF-8 без управляющих символов.')
    flag = b'-DMY_BINDING_PHRASE="' + raw + b'"'
    return hashlib.md5(flag, usedforsecurity=False).digest()[2:6]

def save(directory, uid):
    directory.mkdir(mode=0o700, exist_ok=True)
    if directory.is_symlink():
        raise ValueError('Каталог private не должен быть ссылкой.')
    with tempfile.NamedTemporaryFile(dir=directory, delete=False) as f:
        f.write(uid)
    os.replace(f.name, directory/'link.uid')

def main():
    if sys.argv[1:] == ['--test']:
        with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parents[1]/'build-host') as d:
            save(Path(d), link_uid('MQDR-test'))
            assert (Path(d)/'link.uid').read_bytes() == bytes.fromhex('e3cd6949')
        print('PASS synthetic UID')
        return
    if len(sys.argv)!=1 or not sys.stdin.isatty():
        raise SystemExit('Запустите из терминала без аргументов.')
    warnings.simplefilter('error', getpass.GetPassWarning)
    value = getpass.getpass('Bind phrase передатчика: ')
    if value != getpass.getpass('Повторите: '):
        raise SystemExit('Ввод не совпал. Файл не изменён.')
    save(Path(__file__).resolve().parents[1]/'private', link_uid(value))
    print('Локальный UID подготовлен. На плату ничего не отправлено.')

if __name__ == '__main__':
    main()
