import { Fragment, type ReactNode } from 'react';
import { num, raw, type Key, type Params } from '../shared/i18n';

/** Text mit eingebetteten Elementen: <T k="media.ends" p={{ name: <strong>Leitstand</strong> }} /> */
export function T({ k, p }: { k: Key; p: Record<string, ReactNode> }) {
  const parts = raw(k, p as Params).split(/\{(\w+)\}/);
  return <>{parts.map((x, i) => <Fragment key={i}>{i % 2 ? (typeof p[x] === 'number' ? num(p[x] as number) : p[x]) : x}</Fragment>)}</>;
}
