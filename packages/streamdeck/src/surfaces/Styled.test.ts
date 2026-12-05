import { assert, it } from '@effect/vitest';
import { fill, holdOf, styled } from './Styled.ts';

const face = { icon: 'cpu', title: 'CPU', value: '39 %', tone: 'neutral' } as const;
const vars = { ram: { title: 'RAM', value: '34.7 GB' } };

it('fills {variables} from the face and from the named sources; unknown ones are empty', () => {
  assert.strictEqual(fill('{value} · {ram}', face, vars), '39 % · 34.7 GB');
  assert.strictEqual(fill('{ram.title}: {ram.value}', face, vars), 'RAM: 34.7 GB');
  assert.strictEqual(fill('{title}{nothing}', face, vars), 'CPU');
});

it('a surface’s own texts, icon and colours go over its face', () => {
  const look = styled(
    { face, activity: 'idle' },
    {
      label: 'Load',
      value: '{value} / {ram}',
      icon: 'gauge',
      color: '#ff6b6b',
      background: '#1b3a63',
    },
    vars,
  );
  assert.deepInclude(look.face, { title: 'Load', value: '39 % / 34.7 GB', icon: 'gauge' });
  assert.strictEqual(look.color, '#ff6b6b');
  assert.strictEqual(look.background, '#1b3a63');
  // Nothing set, the face is as it is.
  assert.deepStrictEqual(styled({ face, activity: 'idle' }, {}, {}).face, face);
  assert.strictEqual(holdOf({ holdMs: 900 }), '900 millis');
  assert.strictEqual(holdOf(undefined), '500 millis');
});
