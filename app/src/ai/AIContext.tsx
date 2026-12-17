// src/ai/AIContext.tsx
import React, { useContext, useState, useCallback, useRef, useEffect } from 'react';
import type { AIConfig, AIMessage, AIContextElement } from './types';
import { OFF, isAgent, isAgentTab, newTab, onAgentEvent, restoreTabs, savedTabs, type AgentState, type TabKind } from './agentSessions';
import { endAgentTurn } from './agentFeed';
import { withContextElements, withWhere } from './utils/contextPrompt';
import { desktopDriver, isDesktop, type AgentStartResult } from '@/services/desktopDriver';
import { parseKey } from '@/store/types';
import { selectResolvedStaticMarkup } from '@/store/selectors';
import { useEditorDoc } from '@/store';
import { useTool } from '@/context';
import { stableContext } from '@/utils/stableContext';
import { useAgentFiles } from './agentFiles/useAgentFiles';
import { whereYouAre } from './tools/autoContext';
import { onAgentKeysAdded } from '@/services/agentCanvasActivity';

const STORAGE_KEY = 'starquix:ai-config';
const TOUCHED_STORAGE_KEY = 'starquix:ai-touched';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function loadTouchedKeys(): string[] {
  try {
    const raw = localStorage.getItem(TOUCHED_STORAGE_KEY);
    if (!raw) return [];
    const map: Record<string, number> = JSON.parse(raw);
    const now = Date.now();
    return Object.entries(map)
      .filter(([, ts]) => now - ts < SEVEN_DAYS_MS)
      .map(([key]) => key);
  } catch {
    return [];
  }
}

function persistTouchedKey(key: string, currentKeys: string[]): string[] {
  try {
    const raw = localStorage.getItem(TOUCHED_STORAGE_KEY);
    const map: Record<string, number> = raw ? JSON.parse(raw) : {};
    const now = Date.now();
    map[key] = now;
    // Prune old entries
    for (const k of Object.keys(map)) {
      if (now - map[k] >= SEVEN_DAYS_MS) delete map[k];
    }
    localStorage.setItem(TOUCHED_STORAGE_KEY, JSON.stringify(map));
    return Object.keys(map);
  } catch {
    return currentKeys.includes(key) ? currentKeys : [...currentKeys, key];
  }
}

function cleanHTML(html: string): string {
  return html
    .replace(/\s*data-key="[^"]*"/g, '')
    .replace(/\s*data-sq-source="[^"]*"/g, '');
}

/** A reply that leaves 'streaming' records when — "Worked for Ns" in the chat. */
function settled(m: AIMessage, updates: Partial<AIMessage>): AIMessage {
  return updates.status && updates.status !== 'streaming' && !updates.endedAt ? { ...m, endedAt: Date.now() } : m;
}

export interface ChatSession {
  id: string;
  messages: AIMessage[];
  /** Missing = 'builtin' (the built-in agent): old callers and test mocks keep working. */
  kind?: TabKind;
  /** Agent tabs: the agent's own session id (ACP), kept across reloads and the Terminal toggle. */
  sessionId?: string;
  view?: 'chat' | 'terminal';
  agent?: AgentState;
}

const newChatId = (): string =>
  `chat-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Browser-tab close logic: activate the tab to the RIGHT of the closed one,
 *  else the left neighbor. Returns null when no tabs remain. */
export function nextActiveAfterClose(
  ids: readonly string[],
  activeId: string,
  closedId: string,
): string | null {
  const remaining = ids.filter(id => id !== closedId);
  if (remaining.length === 0) return null;
  if (closedId !== activeId) return activeId;
  const closedIdx = ids.indexOf(closedId);
  return remaining[Math.min(closedIdx, remaining.length - 1)];
}

interface AIState {
  isGenerating: boolean;
  streamedContent: string;
  generatedHTML: string | null;
  error: string | null;
  messages: AIMessage[];
  sessions: ChatSession[];
  activeSessionId: string;
  config: AIConfig | null;
  contextElements: AIContextElement[];
  activeKeys: string[];
  recentlyTouchedKeys: string[];
}

interface AIContextValue extends AIState {
  setConfig: (config: AIConfig) => void;
  setIsGenerating: (v: boolean) => void;
  setStreamedContent: (v: string) => void;
  setGeneratedHTML: (v: string | null) => void;
  setError: (v: string | null) => void;
  addMessage: (msg: AIMessage) => void;
  updateMessage: (id: string, updates: Partial<AIMessage>) => void;
  truncateMessagesAfter: (id: string) => void;
  newSession: (kind?: TabKind) => void;
  switchSession: (id: string) => void;
  closeSession: (id: string) => void;
  /** Closes any tab kind: an agent tab's agent and terminal stop with it. */
  closeTab: (tab: ChatSession) => void;
  startAgent: (tab: ChatSession) => Promise<void>;
  sendAgentPrompt: (tab: ChatSession, text: string, elements: AIContextElement[]) => Promise<void>;
  cancelAgent: (tab: ChatSession) => void;
  answerAgentPermission: (tab: ChatSession, optionId: string | null) => void;
  setAgentView: (tab: ChatSession, view: 'chat' | 'terminal') => Promise<void>;
  addContextElement: (el: AIContextElement) => void;
  removeContextElement: (key: string) => void;
  clearContextElements: () => void;
  markActiveKey: (key: string) => void;
  clearActiveKeys: () => void;
  recordTouchedKey: (key: string) => void;
  abortRef: React.MutableRefObject<AbortController | null>;
}

const AIContext = stableContext<AIContextValue | null>('AIContext', null);

/** Read the persisted AI config. Exported for non-React callers (AI image tools). */
export function loadAIConfig(): AIConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** A desktop call made while the project is still opening rejects with AbortError (no desktop owner yet): try again every
 *  second, like TerminalView's attach, while `alive()` holds. Undefined: it stopped waiting. Other errors reject. */
async function whenOpen<T>(call: () => Promise<T>, alive: () => boolean): Promise<T | undefined> {
  for (;;) {
    try { return await call(); } catch (e) { if ((e as Error)?.name !== 'AbortError') throw e; }
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (!alive()) return undefined;
  }
}

const failed = (e: unknown) => ({ error: 'failed' as const, detail: String((e as Error)?.message ?? e) });

function saveConfig(config: AIConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // localStorage may not be available
  }
}

export const AIProvider: React.FC<{ children: React.ReactNode; projectId?: string }> = ({ children, projectId }) => {
  const doc = useEditorDoc();
  const { activeTool } = useTool();
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamedContent, setStreamedContent] = useState('');
  const [generatedHTML, setGeneratedHTML] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Browser-style chat tabs: `messages` is always the ACTIVE session's list;
  // new messages target the active session; updates target the message identity. One state object so
  // session list + active id transition atomically (no ref mirror, no
  // setState inside another updater).
  const [chatState, setChatState] = useState<{ sessions: ChatSession[]; activeId: string }>(
    { sessions: [{ id: 'chat-1', messages: [] }], activeId: 'chat-1' },
  );
  const { sessions, activeId: activeSessionId } = chatState;
  const messages = sessions.find(s => s.id === activeSessionId)?.messages ?? [];
  const setMessages = useCallback((updater: (prev: AIMessage[]) => AIMessage[]) => {
    setChatState(prev => ({
      ...prev,
      sessions: prev.sessions.map(s => (s.id === prev.activeId ? { ...s, messages: updater(s.messages) } : s)),
    }));
  }, []);
  const [config, setConfigState] = useState<AIConfig | null>(loadAIConfig);
  const [contextElements, setContextElements] = useState<AIContextElement[]>([]);
  const [activeKeys, setActiveKeys] = useState<string[]>([]);
  const [recentlyTouchedKeys, setRecentlyTouchedKeys] = useState<string[]>(loadTouchedKeys);
  const abortRef = useRef<AbortController | null>(null);

  const setConfig = useCallback((c: AIConfig) => {
    setConfigState(c);
    saveConfig(c);
  }, []);

  const addMessage = useCallback((msg: AIMessage) => {
    setMessages(prev => [...prev, msg]);
  }, []);

  const updateMessage = useCallback((id: string, updates: Partial<AIMessage>) => {
    setChatState(prev => ({
      ...prev,
      sessions: prev.sessions.map(s => s.messages.some(m => m.id === id)
        ? { ...s, messages: s.messages.map(m => m.id === id ? settled({ ...m, ...updates }, updates) : m) }
        : s),
    }));
  }, []);

  const newSession = useCallback((kind: TabKind = 'builtin') => {
    setError(null);
    const fresh = newTab(newChatId(), kind);
    setChatState(prev => ({ sessions: [...prev.sessions, fresh], activeId: fresh.id }));
  }, []);

  const switchSession = useCallback((id: string) => {
    setError(null);
    setChatState(prev => ({ ...prev, activeId: id }));
  }, []);

  const closeSession = useCallback((id: string) => {
    setError(null);
    setChatState(prev => {
      const remaining = prev.sessions.filter(s => s.id !== id);
      if (remaining.length === 0) {
        // Last tab closed → fresh empty one, like a browser keeping one tab alive.
        const fresh: ChatSession = { id: newChatId(), messages: [] };
        return { sessions: [fresh], activeId: fresh.id };
      }
      return {
        sessions: remaining,
        activeId: nextActiveAfterClose(prev.sessions.map(s => s.id), prev.activeId, id) ?? prev.activeId,
      };
    });
  }, []);

  // Agent tabs (agentSessions.ts). Desktop only: the agents and terminals live in Electron main.
  const desktop = !!projectId && isDesktop();
  useAgentFiles(projectId);
  // The tabs still open and the provider still mounted: a call waiting for the project to open stops when this is false.
  const openTabs = useRef(new Set<string>());
  openTabs.current = new Set(sessions.map(s => s.id));
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []); // StrictMode remounts
  const patchTab = useCallback((tabId: string, patch: (s: ChatSession) => ChatSession) => {
    setChatState(prev => ({ ...prev, sessions: prev.sessions.map(s => (s.id === tabId ? patch(s) : s)) }));
  }, []);

  // The saved strip comes back once; every structural change after that is saved.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let live = true;
    void whenOpen(() => desktopDriver.aiTabs.read(projectId!), () => live)
      .then(saved => { const r = saved && restoreTabs(saved); if (live && r) setChatState(r); })
      .catch(() => {}).finally(() => { if (live) setRestored(true); }); // unreadable: the default strip, saved from now on
    return () => { live = false; };
  }, [desktop, projectId]);
  const saveKey = JSON.stringify(savedTabs(sessions, activeSessionId));
  useEffect(() => {
    if (desktop && restored) void desktopDriver.aiTabs.write(projectId!, JSON.parse(saveKey)).catch(() => {});
  }, [desktop, restored, projectId, saveKey]);

  useEffect(() => (desktop ? desktopDriver.agents.onEvent((channel, id, tabId, payload) => {
    if (id === projectId) patchTab(tabId, s => onAgentEvent(s, channel, payload));
  }) : undefined), [desktop, projectId, patchTab]);

  const starting = useRef(new Set<string>()); // StrictMode runs effects twice: one start per tab at a time
  const startAgent = useCallback(async (tab: ChatSession) => {
    if (!desktop || !isAgentTab(tab) || starting.current.has(tab.id)) return;
    starting.current.add(tab.id);
    patchTab(tab.id, s => ({ ...s, messages: [], agent: { ...OFF, status: 'starting', replaying: !!s.sessionId } }));
    try {
      const r: AgentStartResult | undefined = await whenOpen(
        () => desktopDriver.agents.start(projectId!, tab.id, tab.kind, tab.sessionId ?? null),
        () => mounted.current && openTabs.current.has(tab.id),
      ).catch(failed);
      if (!r) return; // the tab closed while the project opened
      patchTab(tab.id, s => ('sessionId' in r
        ? { ...s, sessionId: r.sessionId, messages: endAgentTurn(s.messages, true), agent: { ...OFF, status: 'idle' } }
        : { ...s, agent: { ...OFF, problem: { code: r.error, detail: r.detail } } }));
    } finally { starting.current.delete(tab.id); }
  }, [desktop, projectId, patchTab]);

  const sendAgentPrompt = useCallback(async (tab: ChatSession, text: string, elements: AIContextElement[]) => {
    if (!desktop) return;
    patchTab(tab.id, s => ({ ...s,
      messages: [...s.messages, { id: `msg-${Date.now().toString(36)}`, role: 'user', content: text, timestamp: Date.now(), ...(elements.length ? { contextElements: elements } : {}) }],
      agent: { ...(s.agent ?? OFF), status: 'working', problem: null } }));
    const prompt = withContextElements(text, elements);
    const r = await desktopDriver.agents.prompt(projectId!, tab.id, doc ? withWhere(prompt, whereYouAre(doc)) : prompt)
      .catch(failed);
    patchTab(tab.id, s => {
      const agent = s.agent ?? OFF;
      if (agent.status === 'off') return { ...s, messages: endAgentTurn(s.messages, false) }; // the exit event already told why
      const problem = 'error' in r ? { code: r.error, detail: r.detail }
        : r.noReply ? { code: 'no-reply' as const, detail: r.detail || undefined } : null;
      return { ...s, messages: endAgentTurn(s.messages, !('error' in r)), agent: { ...agent, status: 'idle', permission: null, problem } };
    });
  }, [desktop, projectId, patchTab, doc]);

  const cancelAgent = useCallback((tab: ChatSession) => {
    if (desktop) void desktopDriver.agents.cancel(projectId!, tab.id).catch(() => {});
  }, [desktop, projectId]);

  const answerAgentPermission = useCallback((tab: ChatSession, optionId: string | null) => {
    const ask = tab.agent?.permission; if (!desktop || !ask) return;
    patchTab(tab.id, s => ({ ...s, agent: { ...(s.agent ?? OFF), permission: null } }));
    void desktopDriver.agents.answer(projectId!, tab.id, ask.id, optionId).catch(() => {});
  }, [desktop, projectId, patchTab]);

  /** Chat ⇄ Terminal on the same session: one side holds it at a time (the toggle is offered only while idle). */
  const setAgentView = useCallback(async (tab: ChatSession, view: 'chat' | 'terminal') => {
    if (!desktop || !isAgent(tab.kind)) return;
    await (view === 'terminal' ? desktopDriver.agents.stop(projectId!, tab.id) : desktopDriver.terminal.close(projectId!, tab.id)).catch(() => {});
    patchTab(tab.id, s => ({ ...s, view, agent: OFF })); // back in Chat, the Footer starts it again: session/load
  }, [desktop, projectId, patchTab]);

  const closeTab = useCallback((tab: ChatSession) => {
    if (desktop && isAgent(tab.kind)) void desktopDriver.agents.stop(projectId!, tab.id).catch(() => {});
    if (desktop && (isAgent(tab.kind) || tab.kind === 'terminal')) void desktopDriver.terminal.close(projectId!, tab.id).catch(() => {});
    closeSession(tab.id);
  }, [desktop, projectId, closeSession]);

  const truncateMessagesAfter = useCallback((id: string) => {
    setMessages(prev => {
      const idx = prev.findIndex(m => m.id === id);
      if (idx === -1) return prev;
      return prev.slice(0, idx + 1);
    });
  }, []);

  const markActiveKey = useCallback((key: string) => {
    setActiveKeys(prev => prev.includes(key) ? prev : [...prev, key]);
  }, []);

  const clearActiveKeys = useCallback(() => {
    setActiveKeys([]);
  }, []);

  const recordTouchedKey = useCallback((key: string) => {
    setRecentlyTouchedKeys(prev => persistTouchedKey(key, prev));
  }, []);
  // An agent's canvas changes (terminal / MCP) get the same Layers touched mark
  // as the chat's (docs/plans/2026-11-10-agent-canvas-flash-design.md C13).
  useEffect(() => onAgentKeysAdded((_projectId, keys) => { for (const key of keys) recordTouchedKey(key); }), [recordTouchedKey]);

  const addContextElement = useCallback((el: AIContextElement) => {
    if (!el.key) return; // guard: skip elements with undefined/empty key
    setContextElements(prev => {
      const existingIdx = prev.findIndex(e => e.key === el.key);
      if (existingIdx >= 0) {
        // Update HTML if the new dispatch has html and the existing entry doesn't
        if (el.html && !prev[existingIdx].html) {
          const updated = [...prev];
          updated[existingIdx] = { ...prev[existingIdx], html: el.html };
          return updated;
        }
        return prev;
      }
      return [...prev, el];
    });
  }, []);

  const removeContextElement = useCallback((key: string) => {
    setContextElements(prev => prev.filter(e => e.key !== key));
  }, []);

  // Identity-stable when already empty so consumers of this provider (layers
  // tree, pages tree, …) don't re-render on every no-op clear.
  const clearContextElements = useCallback(() => {
    setContextElements(prev => (prev.length ? [] : prev));
  }, []);

  // The tray is empty outside AI mode, whatever route left it — footer tab,
  // toolbar tool button, ⌘J, preview toggle. Owned here because the state is
  // here; the Footer used to clear it from one of those four routes only, and
  // the survivors reappeared on the next visit to the AI tab.
  useEffect(() => {
    if (activeTool !== 'ai') clearContextElements();
  }, [activeTool, clearContextElements]);

  // Listen for sq:add-ai-context events from the canvas (always active when in AI mode)
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as {
        key: string;
        tagName?: string;
        classes?: string;
        html?: string;
      };

      if (!detail.key) return; // guard: skip elements with undefined/empty key

      const bridgeHTML = detail.html ? cleanHTML(detail.html) : undefined;

      // If tagName is missing this is an html-only update (e.g. from ELEMENT_SECTION_HTML response).
      if (!detail.tagName) {
        if (bridgeHTML) {
          addContextElement({ key: detail.key, elementId: detail.key, tagName: '', displayLabel: '', html: bridgeHTML });
        }
        return;
      }

      const parsed = parseKey(detail.key);

      let elementId: string;
      let html: string | undefined;
      let selector: string | undefined;
      if (!parsed || parsed.type === 'source') {
        elementId = detail.key;
        html = bridgeHTML;
      } else {
        elementId = parsed.instanceId;
        html = (selectResolvedStaticMarkup(doc, elementId) ?? undefined) || bridgeHTML;
        selector = parsed.type === 'instance-child' ? parsed.selector : undefined;
      }

      const firstClass = detail.classes
        ?.split(/\s+/)
        .find((c: string) => c && !c.startsWith('[') && c.length < 30);
      const displayLabel = firstClass
        ? `${detail.tagName}.${firstClass}`
        : detail.tagName;

      const contextEl: AIContextElement = {
        key: detail.key,
        elementId,
        tagName: detail.tagName,
        displayLabel,
        selector,
        classes: detail.classes,
        html,
      };

      addContextElement(contextEl);
    };

    window.addEventListener('sq:add-ai-context', handler);
    return () => window.removeEventListener('sq:add-ai-context', handler);
  }, [doc, addContextElement]);

  return (
    <AIContext.Provider
      value={{
        isGenerating,
        streamedContent,
        generatedHTML,
        error,
        messages,
        sessions,
        activeSessionId,
        config,
        contextElements,
        activeKeys,
        recentlyTouchedKeys,
        setConfig,
        setIsGenerating,
        setStreamedContent,
        setGeneratedHTML,
        setError,
        addMessage,
        updateMessage,
        truncateMessagesAfter,
        newSession,
        switchSession,
        closeSession,
        closeTab,
        startAgent,
        sendAgentPrompt,
        cancelAgent,
        answerAgentPermission,
        setAgentView,
        addContextElement,
        removeContextElement,
        clearContextElements,
        markActiveKey,
        clearActiveKeys,
        recordTouchedKey,
        abortRef,
      }}
    >
      {children}
    </AIContext.Provider>
  );
};

export function useAI(): AIContextValue {
  const ctx = useContext(AIContext);
  if (!ctx) throw new Error('useAI must be used within AIProvider');
  return ctx;
}
