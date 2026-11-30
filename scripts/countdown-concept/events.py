import numpy as np,soundfile as sf,librosa,json
fx,SR=sf.read('fx.wav'); m=fx.mean(1).astype(np.float32)
o=librosa.onset.onset_detect(y=m,sr=SR,units='time',delta=0.2)
ev=[]
for t in o:
    i=int(t*SR); seg=m[i:i+int(0.15*SR)]; r=20*np.log10(np.sqrt(np.mean(seg**2))+1e-9)
    L=np.sqrt(np.mean(fx[i:i+int(.15*SR),0]**2)); R=np.sqrt(np.mean(fx[i:i+int(.15*SR),1]**2))
    ev.append(dict(t=round(float(t),3),db=round(float(r),1),pan=round(float((R-L)/(R+L+1e-9)),2)))
mx=max(e['db'] for e in ev)
for e in ev: e['s']=round(float(np.clip(1+(e['db']-mx)/24,0.15,1)),2)
json.dump(dict(T0=12.0,dur=30.0,bursts=ev),open('events.json','w'))
print(len(ev))
