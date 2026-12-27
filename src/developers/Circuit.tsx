import {useRef,useEffect} from 'react';
// Each slab uses the same isometric outline. The traces continue into the hero margins.
export function Circuit() {
  const ref=useRef<SVGSVGElement>(null);
  useEffect(()=>{
    const svg=ref.current!;
    let visible=false;
    const sync=()=>svg.classList.toggle('animating',visible&&!document.hidden);
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()});
    observer.observe(svg);document.addEventListener('visibilitychange',sync);
    return ()=>{observer.disconnect();document.removeEventListener('visibilitychange',sync)};
  },[]);
  const outline =
    'M-165 -10 L-18 -91 Q0 -101 18 -91 L165 -10 Q183 0 165 10 L18 91 Q0 101 -18 91 L-165 10 Q-183 0 -165 -10Z';
  return (
    <svg ref={ref} className="circuit" viewBox="-360 -255 720 510" fill="none" aria-hidden="true">
      <defs>
        <pattern id="mesh" width="72" height="40" patternUnits="userSpaceOnUse">
          <path d="M0 0L72 40M0 40L72 0" stroke="#59eab6" opacity=".12" />
          <circle cx="36" cy="20" r="1.3" fill="#77edbb" opacity=".38" />
        </pattern>
        <linearGradient id="edge">
          <stop stopColor="#18413a" />
          <stop offset=".06" stopColor="#35685a" />
          <stop offset=".46" stopColor="#102823" />
          <stop offset=".5" stopColor="#387866" />
          <stop offset=".56" stopColor="#091915" />
          <stop offset=".97" stopColor="#18362e" />
          <stop offset="1" stopColor="#498775" />
        </linearGradient>
        <linearGradient id="glass" x2="1" y2="1">
          <stop stopColor="#00a96e" />
          <stop offset=".5" stopColor="#016f49" />
          <stop offset="1" stopColor="#00e48a" />
        </linearGradient>
        <linearGradient id="rim">
          <stop stopColor="#67ffbc" />
          <stop offset=".3" stopColor="#00b26c" />
          <stop offset=".5" stopColor="#a1ffdb" />
          <stop offset=".6" stopColor="#00ff94" />
          <stop offset="1" stopColor="#009d61" />
        </linearGradient>
        <filter id="light" x="-50%" y="-100%" width="200%" height="300%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
        <path id="tile" d={outline} />
        <g id="wire">
          {[0, 1, 2, 3].map((i) => (
            <g key={i} transform={`translate(${i * 21} ${i * -12})`}>
              <path d="M65 69l85 47h75l180 100" stroke={i === 1 ? '#18df92' : '#23745c'} strokeWidth="1.3" />
              <circle cx="225" cy="116" r="3" fill="#5effb7" />
              {i === 1 && <circle cx="225" cy="116" r="12" fill="#00ff88" filter="url(#light)" />}
            </g>
          ))}
          <path d="M0 66l96 54v35l160 88M0 87l71 40v37l104 58M0 110l46 25v36l44 25" stroke="#29916e" />
          <circle cx="90" cy="196" r="4" stroke="#37f399" />
        </g>
      </defs>
      <rect x="-500" y="-300" width="1000" height="600" fill="url(#mesh)" />
      {['1 1', '-1 1', '1 -1', '-1 -1'].map((s) => (
        <use key={s} href="#wire" transform={`translate(0 34) scale(${s})`} />
      ))}
      {[72, 16, -48, -112].map((y, i) => (
        <g className={"stack layer"+i} key={y} transform={`translate(0 ${y + 16})`}>
          <use href="#tile" stroke="#00ff98" strokeWidth="10" filter="url(#light)" opacity=".55" y="17" />
          <path
            d="M-174 0v20q0 6 9 10L-18 111Q0 121 18 111L165 30q9 -4 9 -10V0"
            fill={i === 3 ? 'url(#rim)' : 'url(#edge)'}
            stroke={i === 3 ? '#8cffc5' : '#487166'}
          />
          <use
            href="#tile"
            fill={i === 3 ? 'url(#glass)' : '#0d231e'}
            stroke={i === 3 ? '#adffdd' : '#69c3aa'}
            strokeWidth="2"
          />
          <use href="#tile" transform="scale(.91)" stroke="#91ffda" opacity=".45" />
          {i !== 3 ? (
            <>
              <use
                href="#tile"
                transform="scale(.77)"
                stroke="#12ff99"
                strokeWidth="5"
                filter="url(#light)"
              />
              {[0, 1, 2].map((k) => (
                <circle key={k} cx={111 + k * 13} cy={55 - k * 7} r="2.8" fill="#5effbf" />
              ))}
            </>
          ) : (
            <>
              <use href="#tile" fill="url(#mesh)" />
              <g
                transform="matrix(1 .55 -1 .55 0 0)"
                stroke="white"
                strokeWidth="10"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M-26 -17l-19 19 19 19M26 -17l19 19-19 19M9 -32l-18 64" />
              </g>
            </>
          )}
        </g>
      ))}
    </svg>
  );
}
