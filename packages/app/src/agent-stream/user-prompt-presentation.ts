import type { StreamItem, UserMessageItem } from "@/types/stream";

function canJoinPrompts(previous: UserMessageItem, item: UserMessageItem): boolean {
  return (
    item.batchId !== undefined &&
    item.batchId === previous.batchId &&
    !item.sender &&
    !previous.sender &&
    !item.attachments?.length &&
    !previous.attachments?.length &&
    !item.images?.length &&
    !previous.images?.length
  );
}

export function presentUserPrompts(items: StreamItem[]) {
  const byPrompt = new Map<string, Array<{ id: string; text: string }>>();
  const promptRows = new Map<string, string>();
  const lastPromptByTurn = new Map<string, string>();
  const rows: StreamItem[] = [];
  let changed = false;

  for (const item of items) {
    if (item.kind === "user_message") {
      const previous = rows.at(-1);
      const joinsPrevious = previous?.kind === "user_message" && canJoinPrompts(previous, item);
      const rowId = joinsPrevious ? previous.id : item.id;
      if (item.messageId) promptRows.set(item.messageId, rowId);
      if (item.turnId) lastPromptByTurn.set(item.turnId, rowId);
      if (joinsPrevious) {
        rows[rows.length - 1] = { ...previous, text: `${previous.text}\n\n${item.text}` };
        changed = true;
        continue;
      }
    }
    if (item.kind === "notification" && item.steering) {
      const { promptMessageId } = item.steering;
      const rowId =
        (promptMessageId ? promptRows.get(promptMessageId) : undefined) ??
        (item.turnId ? lastPromptByTurn.get(item.turnId) : undefined);
      if (rowId) {
        const notes = byPrompt.get(rowId) ?? [];
        notes.push({ id: item.id, text: item.message });
        byPrompt.set(rowId, notes);
        changed = true;
        continue;
      }
    }
    rows.push(item);
  }
  return { tail: changed ? rows : items, steeringByPrompt: byPrompt };
}
