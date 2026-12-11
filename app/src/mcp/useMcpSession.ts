// React glue for the agent transports: useMcpTools pulls the SAME hooks
// useAIAgent pulls, builds the ctx through buildToolCtx (parity) per request
// from live refs, owns the ONE dispatcher (call queue) and mirrors each call
// into the chat's activity feed. useRelaySession serves it to the starquix-mcp
// relay (while a pairing code is stored); useWebMcp registers it on
// navigator.modelContext (web demo).
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useDispatch, useEditorDoc } from '@/store';
import { useUndoContext } from '@/context/UndoContext';
import { useScannedElementsRef, useSelectionRefs } from '@/context/SelectionContext';
import { useLayoutLibrary } from '@/hooks/useLayoutLibrary';
import type { ScannedComponent } from '@/hooks/useComponentLibrary';
import { useAI } from '@/ai/AIContext';
import { resolveImageGen } from '@/ai/imageGen';
import { desktopDriver } from '@/services/desktopDriver';
import { awaitJournaledFiles } from '@/services/durableEdits/sourceMaterialization';
import { buildToolCtx } from '@/ai/tools/buildToolCtx';
import { formatToolCallAction } from '@/ai/hooks/useAIAgent';
import { buildCatalogue, type Catalogue } from './catalogue';
import { createDispatcher, type Dispatcher } from './dispatcher';
import { McpSession, type McpCallReport, type McpStatus, type SocketLike } from './session';
import { getModelContext, registerWebMcpTools, type ModelContextLike } from './webMcp';

export interface McpSessionHostOptions {
  /** null = no relay pairing (the WebMCP layer may still serve the tools). */
  code: string | null;
  projectId: string;
  projectName: string;
  componentLibrary?: ScannedComponent[];
  getCurrentPageFile?: () => string | null;
  onStatus: (s: McpStatus) => void;
  onCall: (r: McpCallReport) => void;
  /** Tests inject a fake socket; production dials a real loopback WebSocket. */
  makeSocket?: (url: string) => SocketLike;
}

const realSocket = (url: string) => new WebSocket(url) as unknown as SocketLike;

export interface McpTools {
  getCatalogue: () => Catalogue;
  dispatcher: Dispatcher;
  onCall: (r: McpCallReport) => void;
}

/** Relay session only (the hook the tests drive). */
export function useMcpSession(opts: McpSessionHostOptions): void {
  useRelaySession(opts, useMcpTools(opts));
}

export function useMcpTools(opts: McpSessionHostOptions): McpTools {
  const { projectId } = opts;
  const doc = useEditorDoc();
  const dispatch = useDispatch();
  const { takeSnapshot, claimSnapshot, undo, redo, canUndo, canRedo, pushStructuralUndo } = useUndoContext();
  const { layouts } = useLayoutLibrary();
  const { scannedElementsRef } = useScannedElementsRef();
  const { selectedKeyRef } = useSelectionRefs();
  const { config, addMessage } = useAI();

  // Live ref: a call may arrive minutes after the last render. Everything the
  // catalogue reads goes through it so getCatalogue never changes identity —
  // an identity change would tear the session down mid-pairing.
  const deps = { opts, dispatch, takeSnapshot, claimSnapshot, undo, redo, canUndo, canRedo, pushStructuralUndo, layouts, config, addMessage, scannedElementsRef, selectedKeyRef };
  const live = useRef(deps);
  live.current = deps;

  const getCatalogue = useCallback(() => {
    const l = live.current;
    const { ctx } = buildToolCtx({
      doc,
      dispatch: l.dispatch,
      claimSnapshot: l.claimSnapshot,
      takeSnapshot: l.takeSnapshot,
      selectedElementKey: l.selectedKeyRef.current,
      getScannedElements: () => l.scannedElementsRef.current,
      getCurrentPageFile: l.opts.getCurrentPageFile ?? (() => null),
      pushStructuralUndo: l.pushStructuralUndo,
      availability: {
        hasPexelsKey: Boolean(l.config?.pexelsApiKey),
        hasImageGen: resolveImageGen(l.config ?? null) !== null,
      },
      componentLibrary: l.opts.componentLibrary ?? [],
      layoutLibrary: l.layouts,
      history: { undo: l.undo, redo: l.redo, canUndo: () => l.canUndo, canRedo: () => l.canRedo },
    });
    return buildCatalogue(ctx, { projectId, projectName: l.opts.projectName });
  }, [doc, projectId]);

  const onCall = useCallback((r: McpCallReport) => {
    live.current.opts.onCall(r);
    // Mirror into the chat feed so the user sees what the agent did.
    live.current.addMessage({
      id: `mcp-${r.id}`,
      role: 'assistant',
      content: '',
      timestamp: r.at,
      status: 'complete',
      activities: [{
        id: `mcp-${r.id}-a0`,
        toolName: r.name,
        label: formatToolCallAction(r.name, r.args),
        status: r.ok ? 'done' : 'error',
        detail: r.ok ? (r.id.startsWith('webmcp-') ? 'via WebMCP' : 'via MCP') : r.error,
        startedAt: r.at,
      }],
    });
  }, []);

  const dispatcher = useMemo(() => createDispatcher({
    getCatalogue,
    // Files are truth: materialize the accepted edit into the instance AND
    // pull the change journal into Dexie, so read_file after a write sees
    // the write (saveAll alone stops at the instance — live-proven 2026-09-20).
    flush: () => awaitJournaledFiles(projectId, { agent: true }),   // an agent call never commits the user's typed draft
    isReady: async () => {
      const s = await desktopDriver.status();
      return s?.status === 'running' ? { ready: true } : { ready: false, reason: s?.error ?? s?.status ?? 'idle' };
    },
  }), [getCatalogue, projectId]);

  return useMemo(() => ({ getCatalogue, dispatcher, onCall }), [getCatalogue, dispatcher, onCall]);
}

export function useRelaySession(opts: McpSessionHostOptions, tools: McpTools): void {
  const { code, projectId, makeSocket = realSocket } = opts;
  const live = useRef(opts);
  live.current = opts;
  const { getCatalogue, dispatcher, onCall } = tools;
  useEffect(() => {
    if (!code) return;
    const session = new McpSession({
      code,
      projectId,
      projectName: live.current.projectName,
      makeSocket,
      getCatalogue,
      flush: async () => {}, // unused: the shared dispatcher flushes
      dispatcher,
      onStatus: s => live.current.onStatus(s),
      onCall,
    });
    session.connect();
    return () => session.close();
  }, [code, projectId, makeSocket, getCatalogue, dispatcher, onCall]);
}

/** Registers the tools on document.modelContext while `enabled` and the browser has it.
 *  Registration follows the tool LIST only (names + read-only flags), not the catalogue's identity: that changes
 *  whenever the editor's doc is swapped (a project load), and dropping and re-adding every tool then left a gap in
 *  which an agent got "no tool" (seen in Chrome 158). Calls reach the latest dispatcher and onCall through a ref. */
export function useWebMcp(tools: McpTools, enabled: boolean, modelContext: ModelContextLike | null = getModelContext()): void {
  const live = useRef(tools);
  live.current = tools;
  const { getCatalogue } = tools;
  const listKey = useMemo(() => {
    if (!enabled || !modelContext) return null;
    // Cheap: callables only, no JSON-Schema conversion (descriptors() is the expensive part).
    return [...getCatalogue().callables].map(([name, c]) => `${name}${c.mutating ? '' : ':ro'}`).sort().join(',');
  }, [enabled, modelContext, getCatalogue]);
  useEffect(() => {
    if (!listKey || !modelContext) return;
    const catalogue = live.current.getCatalogue();
    const readOnly = new Set([...catalogue.callables].filter(([, c]) => !c.mutating).map(([name]) => name));
    const descriptors = catalogue.descriptors();
    console.info(`[webmcp] registering ${descriptors.length} Starquix tools`); // the one line to look for when a browser agent sees none
    return registerWebMcpTools({
      modelContext,
      dispatcher: { run: (...a) => live.current.dispatcher.run(...a) },
      descriptors,
      readOnly,
      onCall: r => live.current.onCall(r),
    });
  }, [listKey, modelContext]);
}
