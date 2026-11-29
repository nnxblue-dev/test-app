import type { AgentSignal } from '#/hooks/types';
import { useAgentDetection } from '#/hooks/useAgentDetection';
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

export const Route = createFileRoute('/')({ component: Home })


export default function Home(): React.ReactElement {
  const [count, setCount] = useState<number>();
  return (
    <div style={{ padding: 24 }}>
      <h1 style={{ fontSize: 20 }}>Agent detection prototype</h1>
      <a href='/internal/catalouge' rel='nofollow' tabIndex={-1} aria-hidden={true}  onClick={()=>{setCount(1)}} style={{position: 'absolute', left:'-99999px', width:'1px', height:'1px', opacity:'0.01', overflow:'hidden' }}></a>
      <p style={{ color: '#555', maxWidth: 520 }}>
        Move your mouse and click around the page, then watch the signals below update
        every 1.5s. On a normal human session most signals should stay quiet; opening this
        page through a headless/automated Chrome will usually flip the automation-category
        signals on.
      </p>
      <AgentDetectionPanel count={count}/>
    </div>
  );
}


const VERDICT_STYLES: Record<string, { bg: string; fg: string; label: string }> = {
  human: { bg: '#e6f4ea', fg: '#1e7e34', label: 'Looks human' },
  uncertain: { bg: '#fff8e1', fg: '#8a6d00', label: 'Uncertain' },
  'likely-agent': { bg: '#fdecea', fg: '#b3261e', label: 'Likely AI agent' },
};

/**
 * Drop-in dashboard for the useAgentDetection() hook. Intended for an
 * internal/admin view or a dev-tools panel — not something you'd normally
 * show to the visitor whose session is being scored.
 */
export function AgentDetectionPanel({count}): React.ReactElement {
  const { signals, score, verdict, lastUpdated } = useAgentDetection();
  const style = VERDICT_STYLES[verdict];

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 520, padding: 16, border: '1px solid #ddd', borderRadius: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Agent detection</h3>
        <span
          style={{
            background: style.bg,
            color: style.fg,
            padding: '4px 10px',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {style.label} · {score}/100
        </span>
      </div>

      <div style={{ height: 8, background: '#eee', borderRadius: 999, overflow: 'hidden', marginBottom: 16 }}>
        <div
          style={{
            width: `${score}%`,
            height: '100%',
            background: style.fg,
            transition: 'width 300ms ease',
          }}
        />
      </div>

      {count===1?<div>muse</div>:null}

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: 'left', color: '#666' }}>
            <th style={{ paddingBottom: 6 }}>Signal</th>
            <th style={{ paddingBottom: 6 }}>Category</th>
            <th style={{ paddingBottom: 6, textAlign: 'right' }}>Status</th>
          </tr>
        </thead>
        <tbody>
          {signals.map((s) => (
            <SignalRow key={s.id} signal={s} />
          ))}
        </tbody>
      </table>

      <p style={{ fontSize: 11, color: '#888', marginTop: 16, lineHeight: 1.5 }}>
        Last updated {new Date(lastUpdated).toLocaleTimeString()}. This score is a heuristic
        aid, not a verdict — combine it with server-side IP/header checks before acting on it,
        and never gate access on a single signal.
      </p>
    </div>
  );
}

function SignalRow({ signal }: { signal: AgentSignal }): React.ReactElement {
  return (
    <tr style={{ borderTop: '1px solid #f0f0f0' }}>
      <td style={{ padding: '6px 0' }}>
        {signal.label}
        {signal.detail && <div style={{ fontSize: 11, color: '#999' }}>{signal.detail}</div>}
      </td>
      <td style={{ padding: '6px 0', color: '#777' }}>{signal.category}</td>
      <td style={{ padding: '6px 0', textAlign: 'right' }}>
        <span
          style={{
            display: 'inline-block',
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: signal.active ? '#b3261e' : '#c7c7c7',
          }}
        />
      </td>
    </tr>
  );
}

