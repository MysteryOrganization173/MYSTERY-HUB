"""Concept mix: real recordings only. Music (Pixabay, Amaksi) and fireworks (Freesound CC0) stay separate stems."""
import numpy as np, soundfile as sf, librosa, pyloudnorm as pyln, json, scipy.signal as ss
SR=48000; DUR=30.0; T0=12.0
FS='/home/user/assets-dl/freesound/'; PX='/home/user/assets-dl/pixabay/'
def load(p, start, length):
    y,_=librosa.load(p,sr=SR,mono=False,offset=max(0,start),duration=length)
    if y.ndim==1: y=np.stack([y,y])
    if start<0: y=np.concatenate([np.zeros((2,int(-start*SR))),y],1)
    return y
def fade(y, fi=0.0, fo=0.0):
    n=y.shape[1]; e=np.ones(n)
    if fi>0: k=int(fi*SR); e[:k]=np.linspace(0,1,k)**2
    if fo>0: k=int(fo*SR); e[-k:]=np.linspace(1,0,k)**2
    return y*e
def place(bus, y, at, gain_db):
    i=int(at*SR); y=y*10**(gain_db/20); j=min(bus.shape[1],i+y.shape[1]); bus[:,i:j]+=y[:,:j-i]
def lufs(y): return pyln.Meter(SR).integrated_loudness(y.T)
def norm(y, target):
    return y*10**((target-lufs(y))/20)
N=int(DUR*SR)
# ---- music: drop of "Celebration Christmas Movie Trailer" lands on midnight
MUS_DROP=47.84
music=load(PX+'amaksi-celebration-christmas-movie-trailer-204651.mp3', MUS_DROP-T0, DUR)[:, :N]
music=fade(music, 1.2, 2.2); music=norm(music, -17.0)
fx=np.zeros((2,N))
layers=[ # file, source start, place at, length, gain dB (relative, before stem normalisation), fade in, fade out
 ('372088.ogg', 30.0, 0.0, 11.4, -7, 1.5, 1.6),   # city fireworks in the distance before midnight (Athens NYE, felix.blume)
 ('212673.ogg', 13.40, T0-0.05, 9.0, 5, 0.0, 2.5),   # midnight: one big shell with its outdoor echo (monotraum)
 ('141253.ogg', 3.0, T0+0.2, 17.8, -10, 1.4, 1.5),   # New Year crowd (OroborosNZ)
 ('106219.ogg', 4.8, T0+0.45, 7.5, 1, 0.05, 1.2),  # deep separated shells (ericstrausser)
 ('15000.ogg', 17.0, T0+1.3, 9.5, -6, 0.1, 1.5),    # whistling shells (Mr Sensible)
 ('367486.ogg', 57.0, T0+6.0, 12.0, -6, 1.0, 0.0),  # escalating finale (Andy_Gardner)
]
for f,s,at,l,g,fi,fo in layers:
    y=load(FS+f,s,l); y=fade(y,fi,fo); place(fx,y,at,g)
fx=fx[:, :N]
# fx stem level: post-midnight loudness about the music's, peaks well above it (no compression, a true-peak limiter only)
post=fx[:, int(T0*SR):]; g=10**((-14.0-lufs(post))/20); fx*=g
fx=fade(fx,0,0.4)
def limit(y, ceil_db=-1.0):
    c=10**(ceil_db/20); a=np.abs(y).max(0); env=np.maximum(a/c,1.0)
    # 2 ms look-ahead peak hold + 60 ms release gain smoothing
    hold=int(0.002*SR); env=ss.maximum_filter1d(env,hold*2+1) if hasattr(ss,'maximum_filter1d') else env
    from scipy.ndimage import maximum_filter1d, uniform_filter1d
    env=maximum_filter1d(env, hold*2+1); gr=1/env
    # release smoothing: one-pole on gain
    out=np.empty_like(gr); r=np.exp(-1/(0.06*SR)); cur=1.0
    for i,x in enumerate(gr):
        cur = x if x<cur else r*cur+(1-r)*x; out[i]=cur
    return y*out
mix=limit(music+fx,-1.0)
sf.write('/home/user/work/concept/music.wav',music.T,SR); sf.write('/home/user/work/concept/fx.wav',fx.T,SR); sf.write('/home/user/work/concept/mix.wav',mix.T,SR)
print('music LUFS',round(lufs(music),1),'fx post-midnight',round(lufs(fx[:,int(T0*SR):]),1),'mix',round(lufs(mix),1),'peak dBFS',round(20*np.log10(np.abs(mix).max()),2))
