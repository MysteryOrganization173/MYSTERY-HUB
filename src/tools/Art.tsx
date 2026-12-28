import { useId } from 'react';
import { ArrowUpRight, Merge, RotateCw, Scissors, Trash2, LayoutGrid } from 'lucide-react';
import type { Tool } from './registry';

export function Art({ tool: t }: { tool: Tool }) {
  const uid = useId();
  const photo = t.id === 'images-to-pdf',
    pictures = t.id === 'pdf-to-images';
  const Icon = {
    'merge-pdf': Merge,
    'split-pdf': Scissors,
    'rotate-pdf': RotateCw,
    'extract-pdf-pages': ArrowUpRight,
    'delete-pdf-pages': Trash2,
    'organize-pdf': LayoutGrid,
    'images-to-pdf': Merge,
    'pdf-to-images': Merge,
  }[t.id];
  return (
    <svg aria-hidden="true" className="mt-art" viewBox="0 0 72 68" style={{ color: t.color }}>
      <defs>
        <linearGradient id={uid} x2=".4" y2="1">
          <stop stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" style={{ filter: 'brightness(.75)' }} />
        </linearGradient>
      </defs>
      <g transform="rotate(-12 32 40)" fill="currentColor">
        <rect x="9" y="9" width="39" height="50" rx="5" opacity=".48" />
        <rect x="11" y="10" width="39" height="48" rx="5" opacity=".42" />
      </g>
      <path d="M22 4h21l14 14v37q0 6-6 6H22q-6 0-6-6V10q0-6 6-6" fill={`url(#${uid})`} />
      <path d="M43 4v9q0 5 5 5h9" fill="white" opacity=".65" />
      <path d="M44 16l13 13V18h-9" opacity=".1" />
      {photo || pictures ? (
        <g fill="white">
          <circle cx="29" cy="26" r="4" />
          <path d="M21 43l10-11 5 5 6-9 10 15Z" />
        </g>
      ) : (
        <Icon x="23" y="22" width="27" height="27" color="white" strokeWidth="2.4" />
      )}
      {(photo || pictures) && (
        <g>
          <rect x="37" y="43" width="34" height="19" rx="4" fill={photo ? '#f34f52' : '#397cf4'} />
          <text x="54" y="56.5" textAnchor="middle" fill="white" fontWeight="800" fontSize="11">
            {photo ? 'PDF' : 'JPG'}
          </text>
        </g>
      )}
    </svg>
  );
}
export function Flight() {
  return (
    <svg viewBox="0 0 460 230" className="mt-flight" aria-hidden="true">
      <defs>
        <linearGradient id="wing" x2="1" y2=".6">
          <stop stopColor="#b6ffdf" />
          <stop offset="1" stopColor="#1aea9c" />
        </linearGradient>
        <linearGradient id="fold" x2=".35" y2="1">
          <stop stopColor="#48ffb1" />
          <stop offset="1" stopColor="#00aa69" />
        </linearGradient>
        <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.1" fill="#34d399" opacity=".35" />
        </pattern>
        <radialGradient id="fade">
          <stop stopColor="white" />
          <stop offset="1" />
        </radialGradient>
        <mask id="veil">
          <ellipse cx="245" cy="118" rx="215" ry="114" fill="url(#fade)" />
        </mask>
      </defs>
      <path fill="url(#dots)" mask="url(#veil)" d="M0 0h460v230H0z" />
      <path
        fill="none"
        stroke="#18c783"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray="6 7"
        d="M8 156C84 223 166 188 156 151C145 111 81 169 151 176Q192 181 238 136"
      />
      <path fill="url(#wing)" d="M170 86L365 29 240 115Z" />
      <path fill="#008956" d="M240 115L365 29 253 162Z" />
      <path fill="#006646" d="M253 162L265 129 291 142Z" />
      <path fill="url(#fold)" d="M265 129L365 29 329 182Z" />
      <path fill="#d1ffef" d="M265 129L365 29 270 129 329 182Z" opacity=".55" />
      {[
        [159, 52, 9],
        [389, 104, 7],
        [220, 191, 5],
        [82, 109, 4],
        [359, 167, 3],
      ].map(([x, y, r]) => (
        <path
          key={x}
          transform={`translate(${x} ${y}) scale(${r})`}
          fill="#2de9a0"
          d="M0 -1Q.1 -.1 1 0Q.1 .1 0 1Q-.1 .1 -1 0Q-.1 -.1 0 -1"
        />
      ))}
    </svg>
  );
}
