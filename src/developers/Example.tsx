import { useState } from 'react';
import { Check, Copy, Play } from 'lucide-react';

const scenarios = ['Available packages', 'Empty catalogue', 'Invalid network'];
const networks = ['demo', 'empty', 'invalid'];
function request(index: number) {
  return (
    'GET /example/packages?network=' +
    networks[index] +
    ' HTTP/1.1\nHost: api.example.invalid\nAccept: application/json'
  );
}
function response(index: number) {
  return JSON.stringify(
    index === 2
      ? { error: 'unknown_network' }
      : {
          packages:
            index === 1
              ? []
              : [
                  { id: 'demo_01', allowance: '1 GB' },
                  { id: 'demo_02', allowance: '2 GB' },
                ],
        },
    null,
    2,
  );
}

function Code({ label, value }: { label: string; value: string }) {
  const [state, set] = useState('Copy');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      set('Copied');
    } catch {
      set('Select text to copy');
    }
    setTimeout(() => set('Copy'), 2400);
  }
  return (
    <div className="sample">
      <div>
        {label}
        <button onClick={copy} aria-live="polite">
          {state === 'Copied' ? <Check /> : <Copy />}
          {state}
        </button>
      </div>
      <pre tabIndex={0}>
        <code>
          {value.split(/("[^"]*"|GET|Host|Accept)/g).map((s, i, parts) =>
            i % 2 ? (
              <span key={i} style={{ color: parts[i + 1]?.startsWith(':') ? '#97caff' : '#60e6ac' }}>
                {s}
              </span>
            ) : (
              s
            ),
          )}
        </code>
      </pre>
    </div>
  );
}
export function Example({ section }: { section: string }) {
  const [index, choose] = useState(0);
  const [runs, run] = useState(0);
  if (section === 'Try a lookup')
    return (
      <>
        <div className="scenario">
          <label>
            Scenario
            <select
              value={index}
              onChange={(e) => {
                choose(Number(e.target.value));
                run(0);
              }}
            >
              {scenarios.map((s, i) => (
                <option key={s} value={i}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <button className="action primary" onClick={() => run(runs + 1)}>
            <Play />
            Run simulation
          </button>
        </div>
        <Code label="Illustrative request" value={request(index)} />
        <div aria-live="polite">
          {runs > 0 && (
            <Code
              key={runs}
              label={'Simulation ' + runs + ' · ' + (index === 2 ? '400' : '200')}
              value={response(index)}
            />
          )}
        </div>
      </>
    );
  const fields =
    section === 'Request'
      ? [['network', 'string', 'Required query filter']]
      : [
          ['packages', 'array', 'Matching offers'],
          ['id', 'string', 'Package identifier'],
          ['allowance', 'string', 'Display label'],
        ];
  return (
    <>
      {section !== 'Errors' && (
        <div className="fields" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Type</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((row) => (
                <tr key={row[0]}>
                  {row.map((v) => (
                    <td key={v}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Code
        label={
          'Illustrative · ' +
          (section === 'Request' ? 'HTTP' : section === 'Errors' ? '400 Bad Request' : '200 OK')
        }
        value={section === 'Request' ? request(0) : response(section === 'Errors' ? 2 : 0)}
      />
    </>
  );
}
