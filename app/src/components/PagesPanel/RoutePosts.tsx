// The posts under a collection route's row in the Pages list (growth ledger, T): grouped by date — year, then month —
// or by tags / categories, each then by date. A group's rows exist only while it is open: a blog of thousands of posts
// costs what the open month costs.
import { useMemo, useState } from 'react';
import { usePages } from '@/context/PagesContext';
import { usePostEditor } from '@/context/PostEditorContext';
import { useEditorDoc } from '@/store/hooks';
import { ensureLocalPage } from '@/store/useProjectSync';
import { localPageId, postPath } from '@/utils/localMode';
import { groupPosts, type PostGroup, type PostGrouping } from '@/utils/groupPosts';
import type { RoutePosts as Posts } from '@/hooks/useRoutePosts';
import { Row } from '@/components/ui';
import { FolderIcon, PageIcon } from '@/assets/icons';

const label = (text: string) => <span className="text-xs truncate select-none font-normal">{text}</span>;

/** A post under a page's row — a Blog page's posts and a route's grouped posts look the same. */
export function PostRow({ title, selected, ...row }: { title: string; selected: boolean; depth: number; onClick: () => void; onDoubleClick: () => void; rowProps?: Record<string, string> }) {
  return (
    <Row {...row} selected={selected} title={label(title)} className="h-7 px-2 rounded gap-1"
      left={[{ type: 'chevron', expanded: false, visible: false }, { type: 'icon', icon: <PageIcon className={selected ? 'w-4 h-4 text-text-muted' : 'w-4 h-4'} /> }]} />
  );
}

export function RoutePosts({ route, found, grouping, depth, memory }: { /** `/[...slug]`. */ route: string; found: Posts; grouping: PostGrouping; depth: number;
  /** Where which groups are open is kept (sessionStorage): the panel unmounts on every switch of tabs. */ memory: string }) {
  const doc = useEditorDoc();
  const { activePageId, setActivePage } = usePages();
  const { clearPreviewPost, openPost } = usePostEditor();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(JSON.parse(sessionStorage.getItem(memory) ?? '[]') as string[]));
  const groups = useMemo(() => groupPosts(found.posts, grouping), [found.posts, grouping]);
  const toggle = (key: string) => { const next = new Set(open); if (!next.delete(key)) next.add(key); sessionStorage.setItem(memory, JSON.stringify([...next])); setOpen(next); };

  if (found.loading) return ( // the rows to come, in their loading state
    <div role="status" aria-label="Loading posts">
      {['2026', '2025', '2024'].map((year) => (
        <Row key={year} skeleton depth={depth} title={year} rightText="12" className="h-7 px-2 rounded gap-1"
          left={[{ type: 'chevron', expanded: false }, { type: 'icon', icon: <FolderIcon className="w-4 h-4" /> }]} />
      ))}
    </div>
  );
  const rows = (list: PostGroup[], at: number): React.ReactNode => list.map((group) => (
    <div key={group.key} className="space-y-px">
      <Row rowProps={{ 'data-testid': 'route-group' }} depth={at} title={label(group.label)} rightText={String(group.count)} className="h-7 px-2 rounded gap-1"
        left={[{ type: 'chevron', expanded: open.has(group.key), onToggle: () => toggle(group.key) }, { type: 'icon', icon: <FolderIcon className="w-4 h-4" /> }]}
        onClick={() => toggle(group.key)} />
      {open.has(group.key) && (group.groups ? rows(group.groups, at + 1) : group.posts!.map((post) => {
        const path = postPath(route, post.id);
        return (
          <PostRow key={post.id} rowProps={{ 'data-testid': 'route-post', title: path }} depth={at + 1} selected={activePageId === localPageId(path)} title={post.title}
            onClick={() => { setActivePage(ensureLocalPage(doc, path)); clearPreviewPost(); }}
            onDoubleClick={() => openPost(found.collection, post.id)} />
        );
      }))}
    </div>
  ));
  return <>{rows(groups, depth)}</>;
}
