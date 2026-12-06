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
  it("shows one prompt with two paragraphs and attaches guidance to that prompt", () => {
    const { tail, steeringByPrompt } = presentUserPrompts([first, second, steering]);
    expect(tail).toEqual([{ ...first, text: "First\n\nSecond" }]);
    expect(steeringByPrompt.get(first.id)).toEqual([{ id: "steer", text: "Guidance" }]);
  });

  it("keeps independent prompts separate within a turn", () => {
    const prompts = [
      { ...first, batchId: undefined },
      { ...second, batchId: undefined },
    ];
    expect(presentUserPrompts(prompts).tail).toBe(prompts);
  });

  it("keeps orphaned guidance visible when the corresponding prompt is unavailable", () => {
    expect(presentUserPrompts([steering]).tail).toEqual([steering]);
  });
});
