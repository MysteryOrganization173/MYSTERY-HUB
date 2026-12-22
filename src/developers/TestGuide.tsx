import { useState } from 'react';
import { testFixtures, testRoot } from '../../shared/developerPreview';
import { Code } from './Example';
import { json } from './model';
import { workspace } from './routes';

export function TestGuide({ compact = false }: { compact?: boolean }) {
  const [op, set] = useState<keyof typeof testFixtures>('ping');
  const url = 'https://mysterybundlehub.com' + testRoot + '/' + op;
  return (
    <div className="test-guide">
      <div className="languages">
        {(Object.keys(testFixtures) as (keyof typeof testFixtures)[]).map((k) => (
          <button key={k} aria-pressed={op === k} onClick={() => set(k)}>
            {k}
          </button>
        ))}
      </div>
      <Code label="GET · Server terminal" value={'curl -H "Authorization: Bearer $MH_TEST_KEY" ' + url} />
      <Code
        label="200 · Example response"
        value={json({ ...testFixtures[op], requestId: '<generated UUID>' })}
      />
      {!compact && (
        <a className="try" href={workspace + '#keys'}>
          Open console → API keys
        </a>
      )}
    </div>
  );
}
