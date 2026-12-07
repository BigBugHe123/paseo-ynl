import type { NotificationItem, StreamItem, UserMessageItem } from "@/types/stream";

const EMPTY_STEERING: ReadonlyMap<string, NotificationItem[]> = new Map();

export function presentUserPrompts(items: StreamItem[]) {
  const prompts = new Map<string, UserMessageItem>();
  const steeringByPrompt = new Map<string, NotificationItem[]>();
  const hostIdByNote = new Map<string, string>();
  const tail = items.filter((item) => {
    if (item.kind === "user_message") {
      const messageId = item.clientMessageId ?? item.messageId;
      if (messageId) prompts.set(messageId, item);
      return true;
    }
    if (item.kind !== "notification" || !item.steering?.promptMessageId) return true;

    const prompt = prompts.get(item.steering.promptMessageId);
    if (!prompt || prompt.turnId !== item.turnId) return true;

    const notes = steeringByPrompt.get(prompt.id) ?? [];
    notes.push(item);
    steeringByPrompt.set(prompt.id, notes);
    hostIdByNote.set(item.id, prompt.id);
    return false;
  });
  return {
    tail: hostIdByNote.size > 0 ? tail : items,
    steeringByPrompt: hostIdByNote.size > 0 ? steeringByPrompt : EMPTY_STEERING,
    hostIdByNote,
  };
}
