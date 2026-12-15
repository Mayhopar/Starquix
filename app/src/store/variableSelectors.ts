// app/src/store/variableSelectors.ts

import * as Y from 'yjs';
import type { VariableCollection, DesignVariable } from '@/core/variables/types';
import { yMapToCollection } from './variableCommands';

export function selectVariableCollections(doc: Y.Doc): VariableCollection[] {
  const result: VariableCollection[] = [];
  doc.getMap('variableCollections').forEach((yMap) => {
    result.push(yMapToCollection(yMap as Y.Map<unknown>));
  });
  return result;
}

export function selectVariableCollection(doc: Y.Doc, collectionId: string): VariableCollection | undefined {
  const collections = doc.getMap('variableCollections');
  const yMap = collections.get(collectionId) as Y.Map<unknown> | undefined;
  if (!yMap) return undefined;
  return yMapToCollection(yMap);
}

export function selectAllColorVariables(doc: Y.Doc): DesignVariable[] {
  return selectVariableCollections(doc).flatMap(col =>
    col.variables.filter(v => v.type === 'color')
  );
}

/** Names of every text style (type "text"; the class ts-<name>), once each. Reads only type and name:
 *  it runs on every doc update while the Typography block is open. */
export function selectTextStyleNames(doc: Y.Doc): string[] {
  const names = new Set<string>();
  doc.getMap('variableCollections').forEach(col =>
    ((col as Y.Map<unknown>).get('variables') as Y.Array<Y.Map<unknown>> | undefined)?.forEach(v => {
      if (v.get('type') === 'text') names.add(v.get('name') as string);
    }));
  return [...names];
}
