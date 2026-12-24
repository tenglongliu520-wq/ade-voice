import numpy as np,wave,subprocess,imageio_ffmpeg as ff
R=48000
def read(k):
 with wave.open((k if k in ['full','fx'] else '../.cut1224/'+k)+'.wav') as w:
  assert w.getframerate()==R
  return np.frombuffer(w.readframes(w.getnframes()),'<i2').reshape(-1,w.getnchannels()).mean(1)
v=np.zeros(30*R)
def put(t,k,a,b,speed=1,gain=4800):
 x=read(k)[round(a*R):round(b*R)]
 if speed!=1:x=np.frombuffer(subprocess.check_output([ff.get_ffmpeg_exe(),'-loglevel','error','-f','s16le','-ar','48000','-ac','1','-i','-','-af','atempo='+str(speed),'-f','s16le','-'],input=x.astype('<i2').tobytes()),'<i2').astype(float)
 x*=min(gain/np.percentile(abs(x),95),23000/max(abs(x)))
 x[:480]*=np.linspace(0,1,480);x[-960:]*=np.linspace(1,0,960)
 i=round(t*R);v[i:i+len(x)]+=x
put(.06,'voice1',0,3.91)
put(4,'girl',.3,3.30)
put(10,'girl',4.3,9.3,1,4100)
put(15,'voice1',15,17.5)
put(17.98,'full',19.59,20.61,.83,3800)
put(22.07,'voice1',22,25,.90)
put(26.23,'full',26,28.225,.74)
np.save('voice',v)
put(7.47,'fx',0,2.1,.75,3100)
put(21.65,'fx',.82,1.02,1.6,1500)
b=read('bed');v+=b*380/b.std()
with wave.open('mix.wav','wb') as w:
 w.setparams((1,2,R,0,'NONE','NONE'));w.writeframes(np.clip(v,-32000,32000).astype('<i2').tobytes())


