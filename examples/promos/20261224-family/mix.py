from pathlib import Path
import wave,json,subprocess,sys
import numpy as np
sys.path.insert(0,'lib')
import imageio_ffmpeg
ff=imageio_ffmpeg.get_ffmpeg_exe()
R=48000
def read(id):
 with wave.open(str(id)+'.wav') as w:
  assert w.getframerate()==R
  return np.frombuffer(w.readframes(w.getnframes()),'<i2').reshape(-1,2).mean(axis=1)
def write(file,x):
 with wave.open(file,'wb') as w:
  w.setparams((1,2,R,0,'NONE','NONE'));w.writeframes(np.clip(x,-32767,32767).astype('<i2').tobytes())
def pitch(x,p):
 return np.frombuffer(subprocess.check_output([ff,'-v','error','-f','s16le','-ar','48000','-ac','1','-i','-','-af','rubberband=pitch='+str(p),'-f','s16le','-'],input=x.astype('<i2').tobytes()),'<i2').astype(float)
lines=json.loads(Path('lines.json').read_text('utf-8-sig'))
for i,L in enumerate(lines):
 v=np.zeros(R*30)
 def put(a,b,source,start,ratio=1):
  x=read(source)[round(start*R):round(start*R)+round((b-a)*R)]
  if ratio!=1:x=pitch(x,ratio)
  x=x[:round((b-a)*R)]
  x*=min(6500/np.percentile(abs(x),96),27000/max(abs(x)))
  x[:480]*=np.linspace(0,1,480);x[-480:]*=np.linspace(1,0,480)
  v[round(a*R):round(a*R)+len(x)]=x
 for j,(a,b,s) in enumerate(L):
  put(a,b,i,a,.81 if i==0 and j in [1,3] else 1)
 for key in ['mom','girl']:
  for k,j,start,end in json.loads(Path(key+'.json').read_text('utf-8-sig')):
   if k==i and (key=='mom' or (i,j) in [(1,1),(3,1),(3,3),(3,4)]):
    a,b,_=L[j];put(a,b,key,start,0.94 if key=='mom' else 1)
 for k,a,b,start in [(0,15,19.5,28.4),(1,15,17.5,4.9),(2,3,6,7.9),(2,15,19.6,11.4)]:
  if k==i:put(a,b,'take',start)
 put(26,30,1,26)
 write('voice%d.wav'%i,v)
 bed=read('bed');bed*=390/np.std(bed)
 write('mix%d.wav'%i,v+bed)
