from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse, hashlib, hmac, io, json, os, threading, time

# Run using the existing Qwen3-TTS environment. No model or credentials in source.
def torch_synth(args,reference,reference_text):
    import torch
    from qwen_tts import Qwen3TTSModel
    torch.set_num_threads(args.threads)
    torch.set_num_interop_threads(1)
    model=Qwen3TTSModel.from_pretrained(args.model,device_map='cpu',dtype=torch.float32,attn_implementation='sdpa')
    size=model.model.tts_model_size
    if model.model.tts_model_type!='base' or (args.expected_size and size!=args.expected_size):
        raise SystemExit('Unexpected Qwen3-TTS checkpoint type or size')
    prompt=model.create_voice_clone_prompt(ref_audio=str(reference),ref_text=reference_text)
    def synthesize(text):
        with torch.inference_mode():
            torch.manual_seed(181807)
            waves,rate=model.generate_voice_clone(
                text=text,language='Chinese',voice_clone_prompt=prompt,
                max_new_tokens=2048,top_p=.85,temperature=.65,subtalker_temperature=.65,
            )
        return waves[0],rate
    return synthesize,f'qwen3-tts-{size}-base','05-full-reference'


# These isolated native chunks were measured with the 05/Y07 Q8 voice.
# Do not apply globally: some phrases run longer with a terminal stop.
_TERMINAL_PAUSE = frozenset((
    '你可以先明确会议的主题和重点，',
    '你可以先与新同事进行深入的沟通，',
    '你可以先整理好手头的资料，',
))


def stream_phrase(text):
    return text[:-1]+'。' if text in _TERMINAL_PAUSE else text


def short_stream_limit(text):
    # 12 Hz codec. Bound runaway streaming only for short Mandarin phrases.
    import re
    if len(text)<=16 and re.fullmatch(r'[一-鿿，。！？、；：]+', text):
        return max(72, 24+6*len(text))
    return 2048


def native_synth(args,reference,reference_text):
    from math import gcd
    import numpy as np
    import soundfile as sf
    from scipy.signal import resample_poly
    from qwentts_cpp_cpu import QwenTTS

    models=Path(args.native_gguf_dir)
    files={
        'qwen-talker-0.6b-base-Q8_0.gguf':'d54dbaf10591421fa764ed630d764efa717ae40cd959bd48c66d4eb1af226426',
        'qwen-tokenizer-12hz-Q8_0.gguf':'1883beeed99348fc35e23dd225e9082f93f6f8c109330a33d935baa8acdbfd94',
    }
    for name,expected in files.items():
        digest=hashlib.sha256()
        with (models/name).open('rb') as source:
            for chunk in iter(lambda:source.read(8*1024*1024),b''):
                digest.update(chunk)
        if digest.hexdigest()!=expected:
            raise SystemExit(f'Unexpected native model checksum: {name}')
    talker,codec=(models/name for name in files)
    model=QwenTTS(talker,codec,cpu_threads=args.threads)
    model.set_log_callback(lambda _level,_message:None)
    if model.supports_icl_prefix_cache:
        model.set_icl_prefix_cache(1)
    audio,rate=sf.read(reference,dtype='float32',always_2d=True)
    audio=audio.mean(axis=1)
    divisor=gcd(rate,24000)
    if rate!=24000:
        audio=resample_poly(audio,24000//divisor,rate//divisor)
    ref=model.extract_voice_ref(audio)

    def stream(text,limit=2048):
        chunks=model.stream(
            text=text,lang='chinese',ref_spk_emb=ref.ref_spk_emb,
            ref_codes=ref.ref_codes,ref_text=reference_text,
            seed=181807,max_new_tokens=limit,top_p=.85,temperature=.65,
            subtalker_temperature=.65,
        )
        for samples,sample_rate in chunks:
            if sample_rate!=24000:
                raise ValueError('Unexpected native sample rate')
            block=np.asarray(samples,dtype=np.float32).reshape(-1)
            if not np.isfinite(block).all():raise ValueError()
            if block.size:yield block
    def synthesize(text):
        return np.concatenate(list(stream(text))),24000
    synthesize.stream=stream
    return synthesize,'qwen3-tts-0b6-base','05-full-reference-native-q8'


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--model',required=True)
    p.add_argument('--port',type=int,default=4191)
    p.add_argument('--host',default='127.0.0.1')
    p.add_argument('--expected-size',choices=('0b6','1b7'))
    p.add_argument('--threads',type=int,default=3)
    p.add_argument('--native-gguf-dir')
    p.add_argument('--prepare-openings',action='store_true',help='Render built-in native PCM clips locally and exit')
    args=p.parse_args()
    token=os.environ.get('ADE_TTS_TOKEN','')
    if not args.prepare_openings and len(token)<24: raise SystemExit('Set ADE_TTS_TOKEN to a random secret of at least 24 characters.')
    os.environ['HF_HUB_OFFLINE']='1'
    os.environ['HF_HUB_DISABLE_TELEMETRY']='1'
    import numpy as np, soundfile as sf
    root=Path(__file__).resolve().parents[1]
    manifest=json.loads((root/'voices/selected.json').read_text(encoding='utf-8'))
    reference=root/manifest['reference']
    if hashlib.sha256(reference.read_bytes()).hexdigest()!=manifest['reference_sha256']:
        raise SystemExit('Reference hash mismatch')
    if args.native_gguf_dir and args.expected_size not in (None,'0b6'):
        p.error('Native Q8 only supports the 0b6 model')
    build=native_synth if args.native_gguf_dir else torch_synth
    synthesize,engine,profile=build(args,reference,manifest['reference_text'])
    if args.native_gguf_dir:
        started=time.monotonic()
        wave=np.concatenate(list(synthesize.stream('谢谢你的邀请。',limit=32)))
        if not wave.size or np.max(np.abs(wave))<.001:raise ValueError('Silent warmup')
        print(f'Warmup ms={round((time.monotonic()-started)*1000)}',flush=True)
    openings={}
    if args.prepare_openings and not args.native_gguf_dir:
        p.error('Opening clips require the native engine')
    if args.native_gguf_dir:
        from fixed_openings import load_openings
        render=lambda text:synthesize.stream(text,limit=96)
        openings=load_openings(root,manifest,render if args.prepare_openings else None)
        openings.update(load_openings(root,manifest,render if args.prepare_openings else None,host_only=True))
        print(f'Fixed openings ready: {len(openings)}',flush=True)
        if args.prepare_openings:return
    lock=threading.Lock()
    cache={}
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass  # Never log user text, headers or tokens.
        def respond(self,status,body,kind='application/json'):
            self.send_response(status);self.send_header('Content-Type',kind)
            self.send_header('Cache-Control','no-store');self.send_header('X-Ade-Voice','05-Y07')
            self.send_header('X-Ade-Engine',engine)
            self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
        def do_GET(self):
            self.respond(200,json.dumps({'ready':True,'voice':'05','voice_id':'Y07','engine':engine,'profile':profile}).encode())
        def do_POST(self):
            if self.path!='/tts': self.respond(404,b'{}');return
            if not hmac.compare_digest(self.headers.get('Authorization',''),'Bearer '+token):
                self.respond(401,b'{}');return
            try:
                size=int(self.headers.get('Content-Length','0'))
                if not 0<size<=24000: raise ValueError()
                payload=json.loads(self.rfile.read(size));text=payload['text']
                if payload.get('voice')!='05' or payload.get('voice_id')!='Y07' or not isinstance(text,str) or not 0<len(text.strip())<=1600: raise ValueError()
            except (ValueError,KeyError,TypeError): self.respond(400,b'{}');return
            streaming=self.headers.get('Accept')=='audio/L16' and hasattr(synthesize,'stream')
            if streaming and text.strip() in openings:
                self.respond(200,openings[text.strip()],'audio/L16; rate=24000; channels=1')
                return
            if not streaming and text.strip() in cache:self.respond(200,cache[text.strip()],'audio/wav');return
            # A cancelled stream may still be finishing its current block.
            if not lock.acquire(timeout=0.8):self.respond(429,b'{}');return
            try:
                started=time.monotonic()
                if streaming:
                    first=None
                    for block in synthesize.stream(stream_phrase(text.strip()),limit=short_stream_limit(text.strip())):
                        if first is None:
                            first=time.monotonic()
                            self.send_response(200)
                            self.send_header('Content-Type','audio/L16; rate=24000; channels=1')
                            self.send_header('Cache-Control','no-store')
                            self.send_header('X-Ade-Voice','05-Y07')
                            self.send_header('X-Ade-Engine',engine)
                            self.send_header('Connection','close')
                            self.end_headers()
                        self.wfile.write((np.clip(block,-1,1)*32767).astype('>i2').tobytes())
                        self.wfile.flush()
                    if first is None:raise ValueError()
                    print(f'PCM first_ms={round((first-started)*1000)} total_ms={round((time.monotonic()-started)*1000)}',flush=True)
                    return
                wave,rate=synthesize(text.strip())
                audio=np.asarray(wave,dtype=np.float32).reshape(-1)
                if not len(audio) or not np.isfinite(audio).all() or np.max(np.abs(audio))<.001:raise ValueError()
                audio*=min(.1/max(float(np.sqrt(np.mean(audio*audio))),1e-6),.95/max(float(np.max(np.abs(audio))),1e-6))
                out=io.BytesIO();sf.write(out,audio,rate,format='WAV',subtype='PCM_16')
                data=out.getvalue()
                if len(cache)>=64:cache.pop(next(iter(cache)))
                cache[text.strip()]=data
                print(f'WAV total_ms={round((time.monotonic()-started)*1000)}',flush=True)
                self.respond(200,data,'audio/wav')
            except (BrokenPipeError,ConnectionResetError):pass
            except Exception as error:
                print(f'{engine} synthesis failed: {type(error).__name__}',flush=True)
                if streaming and first is not None:self.close_connection=True
                else:self.respond(503,b'{}')
            finally:lock.release()
    print(f'05/Y07 {engine} ({profile}) synthesis ready on {args.host}:{args.port}',flush=True)
    ThreadingHTTPServer((args.host,args.port),Handler).serve_forever()

if __name__=='__main__': main()
