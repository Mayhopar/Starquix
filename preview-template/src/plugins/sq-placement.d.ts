// Type surface for sq-placement.js.
export interface PlacementNode {
  tagName: string;
  attributes?: ReadonlyArray<{ name?: string; kind?: string; value?: string }>;
}
export function isTaggablePlacementComponent(
  name: string,
  specifiers: Map<string, string>,
  attributes: PlacementNode['attributes'],
): boolean;
/** Per invocation the site its current (`s…`) id is made of, and the one of its ordinal (`q…`) id. In source order. */
export function buildIdentityByNode<T extends PlacementNode>(
  componentNodes: readonly T[],
  sourcePath: string,
  specifiers: Map<string, string>,
  filePath: string,
): Map<T, { stamped: string; ordinal: string }>;
export function placementId(parent: string, site: string, prefix: 's' | 'q'): string;
