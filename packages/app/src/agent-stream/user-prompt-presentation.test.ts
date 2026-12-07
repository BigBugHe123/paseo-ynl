import { describe, expect, it } from "vitest";
import { createUserMessage, type NotificationItem } from "@/types/stream";
import { presentUserPrompts } from "./user-prompt-presentation";

const timestamp = new Date(0);
const first = createUserMessage({
  messageId: "first",
  batchId: "batch",
  turnId: "turn",
  text: "First",
  timestamp,
});
const second = createUserMessage({
  messageId: "second",
  batchId: "batch",
  turnId: "turn",
  text: "Second",
  timestamp,
});
const steering: NotificationItem = {
  kind: "notification",
  sourceType: "notification",
  id: "steer",
  turnId: "turn",
  timestamp,
  level: "info",
  message: "Guidance",
  steering: { promptMessageId: "second" },
};

describe("user prompt presentation", () => {
  it("attaches guidance to the referenced prompt and preserves both prompts' identities", () => {
    const { tail, steeringByPrompt, hostIdByNote } = presentUserPrompts([first, second, steering]);
    expect(tail).toEqual([first, second]);
    expect(steeringByPrompt.get(second.id)).toEqual([steering]);
    expect(hostIdByNote.get(steering.id)).toBe(second.id);
  });

  it("uses the client ID of a projected prompt", () => {
    const prompt = { ...second, clientMessageId: "client-second", messageId: "provider-batch" };
    const note = { ...steering, steering: { promptMessageId: "client-second" } };
    expect(presentUserPrompts([first, prompt, note]).steeringByPrompt.get(prompt.id)).toEqual([
      note,
    ]);
  });

  it("does not attach guidance to a different prompt in the same turn", () => {
    const items = [first, steering];
    expect(presentUserPrompts(items).tail).toBe(items);
  });

  it("keeps orphaned guidance visible when the corresponding prompt is unavailable", () => {
    expect(presentUserPrompts([steering]).tail).toEqual([steering]);
  });
});
