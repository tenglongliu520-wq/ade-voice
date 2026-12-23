# Export only the seven reviewed, fixed 05/Y07 phrases, never session audio.
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'src'))
from fixed_openings import PHRASES, load_openings


def export(root, public):
    manifest = json.loads((root/'voices/selected.json').read_text(encoding='utf-8-sig'))
    clips = load_openings(root, manifest)
    data = b''.join(clips[text] for text in PHRASES)
    digest = hashlib.sha256(data).hexdigest()
    target = public/'voice-05'/('openings-'+digest+'.bin')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    print(json.dumps([digest, [len(clips[t]) for t in PHRASES]]))


if __name__ == '__main__':
    export(Path(sys.argv[1]), Path(sys.argv[2]))
