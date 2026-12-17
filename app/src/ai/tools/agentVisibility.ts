// Which tools CLI agents (Claude Code, Codex, OpenCode) are not offered in a files-truth project. One list, no imports:
// the MCP catalogue, generateCommandTools and the AGENTS.md tool list all read it.

/** Tools with no file-level meaning, hidden in files-truth projects: doc-runtime blog tools and a doc-only concept. */
export const LOCAL_HIDDEN_TOOLS = new Set([
  'update_blog_card_classes', 'rename_collection', 'rename_collection_field',
  'delete_instance_child',
]);

/** Starquix AI's chat only: CLI agents ask in their own UI and a Skip button cannot appear for them. */
export const CHAT_ONLY_TOOLS = new Set(['ask_user']);

/** Not offered to CLI agents in a files-truth project (the only kind that gets AGENTS.md). */
export const NOT_FOR_CLI_AGENTS = new Set([...CHAT_ONLY_TOOLS, ...LOCAL_HIDDEN_TOOLS]);
