"""Run offline with ADE_TTS_NATIVE_GGUF_DIR and the native CPU runtime."""
import os, subprocess, sys, secrets, time, json, urllib.request, urllib.error, socket
from pathlib import Path
root=Path(__file__).resolve().parents[1]
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
key=secrets.token_hex(32)
url=f'http://127.0.0.1:{port}'
child=subprocess.Popen([sys.executable,'-B','-u',str(root/'src/serve_selected_voice.py'),
    '--model','native','--native-gguf-dir',os.environ['ADE_TTS_NATIVE_GGUF_DIR'],
    '--threads','8','--port',str(port)],env=dict(os.environ,ADE_TTS_TOKEN=key))
try:
    for i in range(180):
        assert child.poll() is None
        try:
            with urllib.request.urlopen(url,timeout=2) as r:
                assert json.load(r)['ready']
            break
        except OSError:time.sleep(.5)
    else:raise TimeoutError()
    data=json.dumps(dict(text='这周末我已经有安排了，下次再约吧。',voice='05',voice_id='Y07')).encode()
    for mode in ['unauthorized','audio/L16','audio/wav','audio/wav']:
        req=urllib.request.Request(url+'/tts',data,{'Accept':mode})
        if mode!='unauthorized':req.add_header('Authorization','Bearer '+key)
        t=time.monotonic()
        try:r=urllib.request.urlopen(req,timeout=90)
        except urllib.error.HTTPError as e:
            assert mode=='unauthorized' and e.code==401
            continue
        with r:
            assert r.headers.get_content_type()==mode.lower()
            head=r.read(3840)
            first=time.monotonic()-t
            audio=head+r.read()
            assert len(audio)>3840 and any(audio[44:])
            assert (audio[:4]==b'RIFF')==(mode=='audio/wav')
            print(mode,round(first,3),round(time.monotonic()-t,3),len(audio),flush=True)
finally:
    child.terminate()
    child.wait(timeout=10)
