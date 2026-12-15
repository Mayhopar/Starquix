/** Desktop project tabs: tells main while this project's chat or an outside agent works, so its pill shimmers. Rendered
 *  under AIProvider as its own leaf, so a streamed token re-renders only this. */
import { useEffect } from 'react';
import { useAI } from '@/ai/AIContext';
import { useAgentActivity } from '@/services/agentPresence';
import { desktopTabs } from '@/services/desktopTabs';

export function TabWorkingReport({ projectId }: { projectId: string }): null {
  const { isGenerating } = useAI();
  const agent = useAgentActivity();
  const working = isGenerating || agent?.projectId === projectId;
  useEffect(() => { desktopTabs()?.report({ working }); }, [working]);
  return null;
}
