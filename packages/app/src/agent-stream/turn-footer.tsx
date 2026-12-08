import type { AgentMetric } from "@getpaseo/protocol/agent-types";
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { SPACING, type Theme } from "@/styles/theme";
import type { TurnTiming } from "@/timeline/turn-time";
import { getAssistantReply, isAgentToolCallItem, type StreamItem } from "@/types/stream";
import {
  collectAssistantResponseContentForStreamRenderStrategy,
  type StreamStrategy,
} from "./strategy";
import { resolveAssistantTurnForkBoundary, type AssistantTurnForkBoundary } from "./turn-boundary";
import {
  AssistantTurnFooter,
  LiveElapsed,
  STREAM_METADATA_FONT_SIZE,
  type AssistantForkTarget,
} from "@/components/message";
import type { TurnFooterHost } from "./layout";
import { formatTokenCount } from "@/components/context-window-meter.utils";
import { AssistantForkMenu } from "@/components/assistant-fork-menu";
import { SyncedLoader } from "@/components/synced-loader";
import { useRetainedPanelActive } from "@/components/retained-panel";

const ThemedSyncedLoader = withUnistyles(SyncedLoader);
const workingIndicatorColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
export const TURN_FOOTER_BOTTOM_SPACING = SPACING[8];
// Every footer variant (running, completed with Copy, completed with only its duration) gets
// this content height, so a turn ending swaps the footer's controls without moving the rows
// above it.
const TURN_FOOTER_CONTENT_HEIGHT = 24;

export type TurnContentStrategy = StreamStrategy;
export type AssistantTurnForkHandler = (input: {
  target: AssistantForkTarget;
  boundary: AssistantTurnForkBoundary;
}) => Promise<void> | void;
/**
 * Fork handler for the turn that is still streaming. It deliberately takes no
 * boundary: `selectForkContextRows` projects the entire timeline when neither
 * boundary field is given, which is what captures the partially streamed text
 * the user is watching. Pinning a boundary here would silently drop the live
 * response — the opposite of what a fork button next to the loader promises.
 *
 * Kept separate from `AssistantTurnForkHandler` (whose `boundary` stays
 * required) so the compiler keeps enforcing that completed turns always pin one.
 */
export type InFlightTurnForkHandler = (target: AssistantForkTarget) => Promise<void> | void;

function toolCallOutputText(item: StreamItem): string | undefined {
  if (!isAgentToolCallItem(item)) return;
  const { name, detail } = item.payload.data;
  // The detail contains both model arguments and execution results. Only
  // serialize fields that describe the tool invocation.
  let args: unknown;
  switch (detail.type) {
    case "shell":
      args = { command: detail.command, cwd: detail.cwd };
      break;
    case "read":
      args = { path: detail.filePath, offset: detail.offset, limit: detail.limit };
      break;
    case "edit":
      args = { path: detail.filePath, oldString: detail.oldString, newString: detail.newString };
      break;
    case "write":
      args = { path: detail.filePath, content: detail.content };
      break;
    case "search":
      args = { query: detail.query, mode: detail.mode };
      break;
    case "fetch":
      args = { url: detail.url, prompt: detail.prompt };
      break;
    case "unknown":
      args = detail.input;
      break;
  }
  return JSON.stringify({ name, arguments: args });
}

export function estimateTurnOutputTokens(
  tail: readonly StreamItem[],
  head: readonly StreamItem[],
  turnId: string | null,
  startedAt: Date | null,
): number {
  if (turnId === null && startedAt === null) return 0;
  const seen = new Set<string>();
  let estimate = 0;
  for (const items of [head, tail]) {
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index];
      if (item.turnId !== undefined && turnId !== null) {
        if (item.turnId !== turnId) break;
      } else if (startedAt === null || item.timestamp < startedAt) {
        break;
      }
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const text =
        item.kind === "thought"
          ? item.text
          : (getAssistantReply(item)?.text ?? toolCallOutputText(item));
      if (!text) continue;
      // A rough cross-model estimate. CJK characters and emoji tend to take
      // more tokens per character than Latin text.
      for (const character of text) {
        estimate += character.length > 1 || character.charCodeAt(0) >= 0x2e80 ? 1 : 0.25;
      }
    }
  }
  return Math.ceil(estimate);
}

export const TurnFooter = memo(function TurnFooter({
  isRunning,
  liveOutputTokens = 0,
  activeTurnId,
  inFlightTurnStartedAt,
  host,
  strategy,
  supportsTimelineCursor,
  onForkAssistantTurn,
  onForkInFlightTurn,
}: {
  isRunning: boolean;
  liveOutputTokens?: number;
  activeTurnId?: string | null;
  inFlightTurnStartedAt: Date | null;
  host: TurnFooterHost | null;
  strategy: TurnContentStrategy;
  supportsTimelineCursor: boolean;
  onForkAssistantTurn?: AssistantTurnForkHandler;
  onForkInFlightTurn?: InFlightTurnForkHandler;
}) {
  if (isRunning) {
    return (
      <TurnFooterRow>
        <RunningTurnFooter
          key={activeTurnId ?? inFlightTurnStartedAt?.getTime()}
          liveOutputTokens={liveOutputTokens}
          inFlightTurnStartedAt={inFlightTurnStartedAt}
          onForkInFlightTurn={onForkInFlightTurn}
        />
      </TurnFooterRow>
    );
  }
  if (!host) {
    return null;
  }
  return (
    <CompletedTurnFooterRow
      strategy={strategy}
      items={host.items}
      timing={host.timing}
      startIndex={host.startIndex}
      turnMetrics={host.turnMetrics}
      supportsTimelineCursor={supportsTimelineCursor}
      onForkAssistantTurn={onForkAssistantTurn}
    />
  );
});

export const CompletedTurnFooterRow = memo(function CompletedTurnFooterRow({
  strategy,
  items,
  timing,
  startIndex,
  turnMetrics,
  supportsTimelineCursor,
  onForkAssistantTurn,
}: {
  strategy: TurnContentStrategy;
  items: StreamItem[];
  timing?: TurnTiming;
  startIndex: number;
  turnMetrics?: AgentMetric[];
  supportsTimelineCursor: boolean;
  onForkAssistantTurn?: AssistantTurnForkHandler;
}) {
  return (
    <TurnFooterRow>
      <CompletedTurnFooter
        strategy={strategy}
        items={items}
        timing={timing}
        startIndex={startIndex}
        turnMetrics={turnMetrics}
        supportsTimelineCursor={supportsTimelineCursor}
        onForkAssistantTurn={onForkAssistantTurn}
      />
    </TurnFooterRow>
  );
});

function LiveOutputStats({ tokens, active }: { tokens: number; active: boolean }) {
  const latestTokens = useRef(tokens);
  const [speed, setSpeed] = useState<number | null>(null);
  useEffect(() => {
    latestTokens.current = tokens;
  }, [tokens]);
  useEffect(() => {
    if (!active) return;
    let previousTokens = latestTokens.current;
    let previousTime = performance.now();
    const interval = setInterval(() => {
      const now = performance.now();
      const currentTokens = latestTokens.current;
      setSpeed(
        Math.round((Math.max(0, currentTokens - previousTokens) * 1000) / (now - previousTime)),
      );
      previousTokens = currentTokens;
      previousTime = now;
    }, 1000);
    return () => clearInterval(interval);
  }, [active]);
  if (tokens === 0) return null;
  return (
    <Text style={stylesheet.workingElapsed} numberOfLines={1} testID="turn-live-output-stats">
      ≈{formatTokenCount(tokens)} tokens{speed === null ? "" : ` · ${speed} tok/s`}
    </Text>
  );
}

const WorkingIndicator = memo(function WorkingIndicator({
  inFlightTurnStartedAt = null,
  liveOutputTokens,
  onForkInFlightTurn,
}: {
  inFlightTurnStartedAt?: Date | null;
  liveOutputTokens: number;
  onForkInFlightTurn?: InFlightTurnForkHandler;
}) {
  const active = useRetainedPanelActive();
  return (
    <View style={stylesheet.turnFooterContent}>
      <View style={stylesheet.workingLoader}>
        <ThemedSyncedLoader size={14} uniProps={workingIndicatorColorMapping} />
      </View>
      {/* Match the completed-turn footer: actions precede timing metadata. */}
      {onForkInFlightTurn ? <AssistantForkMenu onFork={onForkInFlightTurn} /> : null}
      {inFlightTurnStartedAt ? (
        <LiveElapsed
          startedAt={inFlightTurnStartedAt}
          active={active}
          style={stylesheet.workingElapsed}
          testID="turn-working-elapsed"
        />
      ) : null}
      <LiveOutputStats tokens={liveOutputTokens} active={active} />
    </View>
  );
});

function RunningTurnFooter({
  inFlightTurnStartedAt,
  liveOutputTokens,
  onForkInFlightTurn,
}: {
  inFlightTurnStartedAt: Date | null;
  liveOutputTokens: number;
  onForkInFlightTurn?: InFlightTurnForkHandler;
}) {
  return (
    <View style={stylesheet.turnFooterSlot} testID="turn-working-indicator">
      <WorkingIndicator
        liveOutputTokens={liveOutputTokens}
        inFlightTurnStartedAt={inFlightTurnStartedAt}
        onForkInFlightTurn={onForkInFlightTurn}
      />
    </View>
  );
}

function CompletedTurnFooter({
  strategy,
  items,
  timing,
  startIndex,
  turnMetrics,
  supportsTimelineCursor,
  onForkAssistantTurn,
}: {
  strategy: TurnContentStrategy;
  items: StreamItem[];
  timing?: TurnTiming;
  startIndex: number;
  turnMetrics?: AgentMetric[];
  supportsTimelineCursor: boolean;
  onForkAssistantTurn?: AssistantTurnForkHandler;
}) {
  const getContent = useCallback(
    () =>
      collectAssistantResponseContentForStreamRenderStrategy({
        strategy,
        items,
        startIndex,
      }),
    [strategy, items, startIndex],
  );
  const boundary = resolveAssistantTurnForkBoundary({
    items,
    startIndex,
    supportsTimelineCursor,
  });
  const handleFork = useCallback(
    (target: AssistantForkTarget) => {
      if (!boundary) {
        return;
      }
      return onForkAssistantTurn?.({ target, boundary });
    },
    [boundary, onForkAssistantTurn],
  );
  return (
    <View style={stylesheet.turnFooterSlot}>
      <AssistantTurnFooter
        getContent={getAssistantReply(items[startIndex]) ? getContent : undefined}
        completedAt={timing?.completedAt}
        durationMs={timing?.durationMs}
        onFork={boundary && onForkAssistantTurn ? handleFork : undefined}
        metrics={turnMetrics}
      />
    </View>
  );
}

function TurnFooterRow({ children }: { children: ReactNode }) {
  const rowStyle = useMemo(() => [stylesheet.streamItemWrapper, stylesheet.turnFooterRow], []);
  return (
    <View style={rowStyle} testID="turn-footer">
      {children}
    </View>
  );
}

const stylesheet = StyleSheet.create((theme) => ({
  streamItemWrapper: {
    width: "100%",
    maxWidth: theme.contentMaxWidth,
    alignSelf: "center",
    paddingHorizontal: theme.spacing[2],
  },
  // The message above drops its bottom padding for the footer (compactBottom), so this margin
  // alone sets the gap. 20 puts the footer as far below the text as the text sits below a
  // tool row: 12 message padding + 4 stream gap + 5 badge padding/border, less the footer's
  // 1px taller row.
  turnFooterRow: {
    marginTop: theme.spacing[4] + theme.spacing[1],
  },
  turnFooterSlot: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    minHeight: TURN_FOOTER_CONTENT_HEIGHT + TURN_FOOTER_BOTTOM_SPACING,
    paddingBottom: TURN_FOOTER_BOTTOM_SPACING,
  },
  turnFooterContent: {
    height: TURN_FOOTER_CONTENT_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: theme.spacing[3],
  },
  workingElapsed: {
    color: theme.colors.foregroundMuted,
    fontSize: STREAM_METADATA_FONT_SIZE,
    fontVariant: ["tabular-nums"],
  },
  workingLoader: {
    marginLeft: -2,
  },
}));
