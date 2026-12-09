"""Publish only the reviewed static HCI preview on the existing OpenLiteSpeed VPS.

Run over the project's existing SSH identity. Never deploys the app/API, touches a
database, installs packages or enrolls a device. Failed activation restores the
previous vhost and preview target. Artifacts/config backups remain for recovery.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tarfile
import time
from datetime import datetime, timezone
import urllib.request

ROOT = Path('/var/www/khaliduo-previews/hci-modern')
VHOST = Path('/usr/local/lsws/conf/vhosts/khaliduoapp/vhconf.conf')
BACKUPS = Path('/var/backups/khaliduo/previews')
ORIGIN = 'https://khaliduoapp.kentbusinesscollege.net'
BEGIN = '# BEGIN KHALIDUO_HCI_PREVIEW'
END = '# END KHALIDUO_HCI_PREVIEW'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def atomic_write(path, data, mode=0o644):
    temporary = path.with_name(path.name + '.preview-next')
    temporary.write_bytes(data)
    temporary.chmod(mode)
    os.replace(temporary, path)


def point_to(target):
    temporary = ROOT / 'current.next'
    if temporary.exists() or temporary.is_symlink():
        temporary.unlink()
    temporary.symlink_to(target, target_is_directory=True)
    os.replace(temporary, ROOT / 'current')


def get(url):
    with urllib.request.urlopen(url, timeout=25) as response:
        if response.status != 200:
            raise RuntimeError('HTTP check failed')
        return response.read()


def health():
    get(ORIGIN + '/dashboard')
    payload = json.loads(get('https://api.khaliduoapp.kentbusinesscollege.net/api/v1/health/db'))['data']
    if payload['database'] != 'reachable' or payload['schema'] != 'ready':
        raise RuntimeError('Existing application is unhealthy')


def service_identity():
    return subprocess.check_output(
        ['systemctl', 'show', 'khaliduo-api', 'khaliduo-dashboard',
         '-p', 'Id', '-p', 'MainPID', '-p', 'ActiveEnterTimestampMonotonic'], text=True)


def publish(archive, expected, commit):
    if not re.fullmatch(r'[0-9a-f]{64}', expected) or not re.fullmatch(r'[0-9a-f]{40}', commit):
        raise ValueError('Invalid release identity')
    if digest(archive.read_bytes()) != expected:
        raise ValueError('Archive checksum mismatch')
    release = ROOT / 'releases' / (commit[:12] + '-' + expected[:12])
    release.mkdir(parents=True, exist_ok=False, mode=0o755)
    with tarfile.open(archive) as package:
        members = package.getmembers()
        total = 0
        for member in members:
            name = PurePosixPath(member.name)
            if name.is_absolute() or '..' in name.parts or member.issym() or member.islnk():
                raise ValueError('Unsafe archive member')
            if not member.isfile() and not member.isdir():
                raise ValueError('Unsupported archive member')
            if any(part.startswith('.') for part in name.parts):
                raise ValueError('Hidden files are not publishable')
            total += member.size
            if total > 20 * 1024 * 1024:
                raise ValueError('Preview package is unexpectedly large')
        package.extractall(release, members=members, filter='data')
    manifest = json.loads((release / 'release.json').read_text())
    if manifest['commit'] != commit or manifest['review']['status'] != 'PASSED':
        raise ValueError('Unreviewed or mismatched release')
    files = manifest['files']
    actual = {p.relative_to(release).as_posix() for p in release.rglob('*') if p.is_file()}
    if actual != set(files) | {'release.json'}:
        raise ValueError('Artifact inventory mismatch')
    for name, checksum in files.items():
        path = release / name
        if path.suffix not in {'.html', '.css', '.js', '.png'} or digest(path.read_bytes()) != checksum:
            raise ValueError('Unexpected or damaged public file')
    # Retain the two previous generations of public assets; never copy their HTML,
    # server source or private configuration into the new public directory.
    older = []
    for record in sorted(BACKUPS.glob('*/publication.json'), reverse=True):
        previous = Path(json.loads(record.read_text())['release'])
        if previous.parent != release.parent or previous == release or previous in older:
            continue
        older.append(previous)
        if len(older) == 2:
            break
    retained = 0
    for previous in older:
        old_manifest = previous / 'release.json'
        if not old_manifest.is_file():
            continue
        for name, checksum in json.loads(old_manifest.read_text())['files'].items():
            if not name.startswith(('assets/', '__l5e/')):
                continue
            relative = PurePosixPath(name)
            if relative.is_absolute() or '..' in relative.parts or any(p.startswith('.') for p in relative.parts):
                raise ValueError('Invalid previous asset path')
            source = previous / name
            if digest(source.read_bytes()) != checksum:
                raise ValueError('Previous public asset is damaged')
            destination = release / name
            if destination.exists():
                if digest(destination.read_bytes()) != checksum:
                    raise ValueError('Immutable asset collision')
            else:
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, destination)
                retained += 1
    for path in [release, *release.rglob('*')]:
        path.chmod(0o755 if path.is_dir() else 0o644)
    health()
    services_before = service_identity()
    old_config = VHOST.read_bytes()
    old_mode = VHOST.stat().st_mode & 0o777
    old_target = os.readlink(ROOT / 'current') if (ROOT / 'current').is_symlink() else None
    if (ROOT / 'current').exists() and old_target is None:
        raise ValueError('Preview current path is not a managed symlink')
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup = BACKUPS / (stamp + '-' + commit[:12])
    backup.mkdir(parents=True, mode=0o700)
    (backup / 'vhost.conf').write_bytes(old_config)
    (backup / 'vhost.conf').chmod(0o600)
    text = old_config.decode()
    if BEGIN in text:
        if text.count(BEGIN) != 1 or text.count(END) != 1:
            raise ValueError('Ambiguous preview configuration')
        text = re.sub(re.escape(BEGIN) + r'[\s\S]*?' + re.escape(END), '', text)
    elif re.search(r'context\s+/hci-preview', text):
        raise ValueError('Unmanaged preview context already exists')
    config = (text.rstrip() + '\n\n' + BEGIN + '''
context /hci-preview/ {
  location                /var/www/khaliduo-previews/hci-modern/current/
  allowBrowse             1
  indexFiles              index.html
  autoIndex               0
}
''' + END + '\n').encode()
    activated = False
    reload_requested = False
    try:
        if VHOST.read_bytes() != old_config:
            raise RuntimeError('Vhost changed during staging')
        point_to(release)
        atomic_write(VHOST, config, old_mode)
        tested = subprocess.run(['/usr/local/lsws/bin/openlitespeed', '-t'], capture_output=True)
        (backup / 'configuration-check.log').write_bytes(tested.stdout + tested.stderr)
        if tested.returncode:
            raise RuntimeError('OpenLiteSpeed configuration check failed')
        reload_requested = True
        subprocess.run(['systemctl', 'reload', 'lsws'], check=True, capture_output=True)
        activated = True
        for attempt in range(5):
            try:
                served = json.loads(get(ORIGIN + '/hci-preview/release.json?release=' + commit))
                if served['commit'] == commit:
                    break
            except Exception:
                if attempt == 4:
                    raise
            time.sleep(1)
        if served['commit'] != commit:
            raise RuntimeError('Wrong preview generation served')
        for name, checksum in files.items():
            if digest(get(ORIGIN + '/hci-preview/' + name)) != checksum:
                raise RuntimeError('Served artifact checksum mismatch')
        health()
        if service_identity() != services_before:
            raise RuntimeError('Application service identity changed during static publication')
    except BaseException:
        # Do not overwrite a concurrent administrator's configuration change.
        if VHOST.read_bytes() == config:
            atomic_write(VHOST, old_config, old_mode)
        if old_target is not None:
            point_to(old_target)
        elif (ROOT / 'current').is_symlink():
            (ROOT / 'current').unlink()
        if activated or reload_requested:
            subprocess.run(['systemctl', 'reload', 'lsws'], check=True, capture_output=True)
        raise
    audit = {'commit': commit, 'archiveSha256': expected, 'sourceFingerprint': manifest['sourceFingerprint'],
             'previewUrl': ORIGIN + '/hci-preview/#/', 'backup': str(backup),
             'previousTarget': old_target, 'release': str(release), 'retainedAssets': retained,
             'applicationServicesUnchanged': True, 'artifactChecksumsVerified': len(files)}
    (backup / 'publication.json').write_text(json.dumps(audit, indent=2))
    print(json.dumps(audit))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('sha256')
    parser.add_argument('commit')
    args = parser.parse_args()
    with open('/var/lock/khaliduo-hci-preview.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        publish(args.archive, args.sha256, args.commit)
