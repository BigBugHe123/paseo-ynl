import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gotoAppShell } from "../support/helpers/app";
import { approveClientPluginsInUi } from "../support/helpers/plugin-execution-approval";
import { pluginRequirements } from "../support/helpers/plugin-fixture";
import { expect, test } from "../support/fixtures";
import { expectAgentIdle } from "../support/helpers/agent-stream";
import {
  attachComposerTestImage,
  cancelAgent,
  composerLocator,
  configureComposerQueueSend,
  enterComposerFullscreen,
  expectAttachmentPill,
  expectComposerDraft,
  expectComposerVisible,
  exitComposerFullscreen,
  fillComposerDraft,
  sendDraftToQueue,
} from "../support/helpers/composer";
import {
  cancelQueuedMessage,
  editQueuedMessage,
  expectDeliveredImage,
  expectComposerOnScreen,
  expectDeliveredOnce,
  expectSenderIconUnsquashed,
  openSecondClient,
  queuedRow,
  queuedRows,
  queueMessage,
  queuePausedNotice,
  queueThroughHost,
  reopenAgent,
  scrollQueueFrom,
  seedAgentWithOpenTurn,
  sendQueuedMessageNow,
} from "../support/helpers/composer-queue";
import { openAgentRoute } from "../support/helpers/mock-agent";

test.describe("Composer queue", () => {
  test("a queued image prompt can be edited, survives a reload, and is delivered once", async ({
    page,
  }) => {
    const prompt = "Describe this screenshot.";
    const revised = "Describe this screenshot in one line.";
    const agent = await seedAgentWithOpenTurn({ repoPrefix: "queue-edit-", title: "Queue edit" });
    try {
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);

      await test.step("queue a prompt with an image", async () => {
        await attachComposerTestImage(page);
        await expectAttachmentPill(page, "composer-image-attachment-pill");
        await queueMessage(page, prompt);
        await expect(queuedRow(page, prompt)).toContainText("1 attachment");
      });

      await test.step("Edit takes the text and image back into the composer", async () => {
        await editQueuedMessage(page, prompt);
        await expect(queuedRows(page)).toHaveCount(0);
        await expectComposerDraft(page, prompt);
        await expectAttachmentPill(page, "composer-image-attachment-pill");
        await expect(composerLocator(page)).toBeFocused();
      });

      await test.step("queue the revised prompt with the same image", async () => {
        await queueMessage(page, revised);
        await expect(queuedRow(page, revised)).toContainText("1 attachment");
      });

      await test.step("the row is still there after a reload", async () => {
        await page.reload();
        await expect(queuedRow(page, revised)).toBeVisible({ timeout: 30_000 });
        await expect(queuedRows(page)).toHaveCount(1);
      });

      await test.step("the prompt is delivered once when the turn ends", async () => {
        await agent.finishTurn();
        await expectDeliveredOnce(page, revised);
        await expectDeliveredImage(page, revised);
        await expect(queuedRows(page)).toHaveCount(0);
      });
    } finally {
      await agent.cleanup();
    }
  });

  test("Stop pauses the queue until the user sends a row", async ({ page }) => {
    const prompt = "Run after I say so.";
    const agent = await seedAgentWithOpenTurn({ repoPrefix: "queue-held-", title: "Queue held" });
    try {
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);
      await queueMessage(page, prompt);
      await expect(queuePausedNotice(page)).toHaveCount(0);

      await cancelAgent(page);

      await expectAgentIdle(page);
      await expect(queuePausedNotice(page)).toBeVisible();
      await expect(queuedRow(page, prompt)).toBeVisible();

      await sendQueuedMessageNow(page, prompt);

      await expectDeliveredOnce(page, prompt);
      await expect(queuePausedNotice(page)).toHaveCount(0);
    } finally {
      await agent.cleanup();
    }
  });

  test("keeps pending rows above the input and all send actions visible in a narrow composer", async ({
    page,
  }) => {
    const agent = await seedAgentWithOpenTurn({ repoPrefix: "queue-slots-", title: "Queue slots" });
    const directory = await mkdtemp(path.join(tmpdir(), "paseo-queue-slots-"));
    const id = "queue-slots-e2e";
    const previous = await agent.client.getDaemonConfig();
    try {
      await writeFile(
        path.join(directory, "paseo-plugin.json"),
        JSON.stringify({ id, requirements: pluginRequirements }),
      );
      await writeFile(
        path.join(directory, "index.client.tsx"),
        `
import { useComposer } from "@getpaseo/plugin/client";
import { Pressable, Text, View } from "react-native";
function Pending() {
  return <View role="list" aria-label="Pending messages">
    <View role="listitem"><Text>Append · Pending text</Text></View>
  </View>;
}
function Actions() {
  const composer = useComposer();
  if (!composer.prompt.trim()) return null;
  return <View style={{ flexDirection: "row", flexWrap: "wrap", flexShrink: 1 }}>
    {["Queue text", "Append text", "Steer text"].map((label) => (
      <Pressable key={label} accessibilityRole="button" onPress={() => composer.setPrompt(label)}>
        <Text>{label}</Text>
      </Pressable>
    ))}
  </View>;
}
export default function contribute(client) {
  client.addComposerItem({ id: "pending", placement: "above", Component: Pending });
  client.addComposerItem({ id: "actions", placement: "send", Component: Actions });
  return () => {};
}
`,
      );
      await agent.client.patchDaemonConfig({ pluginsEnabled: true });
      await agent.client.installDirectoryPlugin(directory);
      await page.setViewportSize({ width: 500, height: 800 });
      await gotoAppShell(page);
      await approveClientPluginsInUi(page, [id]);
      await openAgentRoute(page, agent);
      const pending = page
        .getByRole("list", { name: "Pending messages" })
        .getByRole("listitem")
        .filter({ hasText: "Pending text" });
      await expect(pending).toBeVisible();
      const rowBounds = await pending.boundingBox();
      const inputBounds = await composerLocator(page).boundingBox();
      expect(rowBounds && inputBounds && rowBounds.y + rowBounds.height <= inputBounds.y).toBe(
        true,
      );
      await expect(page.getByRole("button", { name: "Steer text", exact: true })).toHaveCount(0);
      await fillComposerDraft(page, "First line\nSecond line\nThird line");
      for (const name of ["Queue text", "Append text", "Steer text"]) {
        await expect(page.getByRole("button", { name, exact: true })).toBeInViewport();
      }
      await enterComposerFullscreen(page);
      const fullscreen = page.getByTestId("composer-fullscreen");
      for (const name of ["Queue text", "Append text", "Steer text"]) {
        await expect(fullscreen.getByRole("button", { name, exact: true })).toBeInViewport();
      }
      await fullscreen.getByRole("button", { name: "Steer text", exact: true }).click();
      await expectComposerDraft(page, "Steer text");
      await exitComposerFullscreen(page);
      await agent.finishTurn();
      await expectAgentIdle(page);
      await expect(page.getByRole("button", { name: "Steer text", exact: true })).toHaveCount(0);
    } finally {
      await agent.client.removePlugin(id);
      await agent.client.patchDaemonConfig({ pluginsEnabled: previous.config.pluginsEnabled });
      await agent.cleanup();
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("Send now with the queue send behavior steers instead of interrupting", async ({ page }) => {
    const prompt = "Fold this into the running turn.";
    await configureComposerQueueSend(page);
    const agent = await seedAgentWithOpenTurn({ repoPrefix: "queue-steer-", title: "Queue steer" });
    try {
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);
      await queueMessage(page, prompt);

      await sendQueuedMessageNow(page, prompt);

      await expectDeliveredOnce(page, prompt);
      // Steering keeps the open turn, so its plan approval is still waiting. An interrupt
      // would have replaced the turn and dropped it.
      const fetched = await agent.client.fetchAgent({ agentId: agent.agentId });
      expect(fetched?.agent.pendingPermissions).toHaveLength(1);
    } finally {
      await agent.cleanup();
    }
  });

  test("the host delivers a queued prompt with every client closed", async ({ page }) => {
    const prompt = "Continue while I am away.";
    const agent = await seedAgentWithOpenTurn({
      repoPrefix: "queue-closed-",
      title: "Queue closed",
    });
    try {
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);
      await queueMessage(page, prompt);

      await page.close();
      await agent.finishTurn();
      await agent.client.waitForFinish(agent.agentId, 30_000);
      const reopened = await reopenAgent(page, agent);

      await expectDeliveredOnce(reopened, prompt);
      await expect(queuedRows(reopened)).toHaveCount(0);
    } finally {
      await agent.cleanup();
    }
  });

  test("two clients share one queue", async ({ browser, page }) => {
    const unwanted = "Do not run this one.";
    const urgent = "Run this one now.";
    const agent = await seedAgentWithOpenTurn({ repoPrefix: "queue-sync-", title: "Queue sync" });
    try {
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);
      const second = await openSecondClient(browser, page, agent);
      try {
        await expectComposerVisible(second.page);

        await test.step("a row queued on one client appears on the other", async () => {
          await queueMessage(page, unwanted);
          await expect(queuedRow(second.page, unwanted)).toBeVisible();
          await fillComposerDraft(second.page, urgent);
          await sendDraftToQueue(second.page);
          await expect(queuedRows(page)).toContainText([unwanted, urgent]);
        });

        await test.step("Cancel on one client removes the row on the other", async () => {
          await cancelQueuedMessage(second.page, unwanted);
          await expect(queuedRow(page, unwanted)).toHaveCount(0);
        });

        await test.step("Send now on one client updates the other", async () => {
          await sendQueuedMessageNow(page, urgent);
          await expectDeliveredOnce(second.page, urgent);
          await expect(
            second.page.getByTestId("user-message").filter({ hasText: unwanted }),
          ).toHaveCount(0);
        });
      } finally {
        await second.close();
      }
    } finally {
      await agent.cleanup();
    }
  });

  test("switching away from a retained agent tab and returning catches up on queue changes", async ({
    page,
  }) => {
    const initial = "Initial queued row.";
    const hidden = "Arrived while hidden.";
    const agent = await seedAgentWithOpenTurn({
      repoPrefix: "queue-hidden-",
      title: "Queue first",
    });
    try {
      await agent.client.createAgent({
        provider: "mock",
        cwd: agent.cwd,
        workspaceId: agent.workspaceId,
        title: "Queue second",
        modeId: "load-test",
        model: "e2e-fast-stream",
      });
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);
      await queueMessage(page, initial);

      await page.getByRole("button", { name: "Queue second", exact: true }).click();
      await queueThroughHost(agent, [hidden]);

      await page.getByRole("button", { name: "Queue first", exact: true }).click();
      await expect(queuedRows(page)).toContainText([initial, hidden]);
    } finally {
      await agent.cleanup();
    }
  });

  test("a long queue scrolls without pushing the composer off screen", async ({ page }) => {
    const texts = Array.from({ length: 20 }, (_, index) => `Queued update ${index + 1}.`);
    const first = "Queued update 1.";
    const last = "Queued update 20.";
    const agent = await seedAgentWithOpenTurn({ repoPrefix: "queue-long-", title: "Queue long" });
    try {
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);
      await queueThroughHost(agent, texts);
      await expect(queuedRows(page)).toHaveCount(20);

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
        // A phone with its keyboard open.
        { width: 390, height: 500 },
      ]) {
        await test.step(`${viewport.width}x${viewport.height}`, async () => {
          await page.setViewportSize(viewport);
          await expect(queuedRow(page, first)).toBeVisible();
          await expectComposerOnScreen(page);

          await scrollQueueFrom(page, first, 5000);
          // Scrolled to the end, a fractional frame height can clip a sub-pixel of the row.
          await expect(queuedRow(page, last)).toBeInViewport({ ratio: 0.99 });
          await expectComposerOnScreen(page);

          await scrollQueueFrom(page, last, -5000);
          await expect(queuedRow(page, first)).toBeInViewport({ ratio: 1 });
        });
      }
    } finally {
      await agent.cleanup();
    }
  });

  test("a message queued by another agent can be cancelled but not edited", async ({ page }) => {
    const message = "The release notes are ready for review.";
    const agent = await seedAgentWithOpenTurn({
      repoPrefix: "queue-sender-",
      title: "Queue recipient",
    });
    try {
      const sender = await agent.client.createAgent({
        provider: "mock",
        cwd: agent.cwd,
        workspaceId: agent.workspaceId,
        title: "Release coordination and changelog verification helper for the mobile team",
        model: "e2e-fast-stream",
      });
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);

      await agent.client.sendAgentMessage(agent.agentId, message, {
        sourceAgentId: sender.id,
        activeTurnBehavior: "queue",
      });

      const row = queuedRow(page, message);
      await expect(row).toContainText("Sent by Release coordination");
      await expect(row.getByRole("button", { name: "Send queued message now" })).toBeEnabled();
      await expect(row.getByRole("button", { name: "Cancel queued message" })).toBeEnabled();
      await expect(row.getByRole("button", { name: "Edit queued message" })).toHaveCount(0);

      await test.step("a long sender name truncates without squashing its icon", async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(row).toBeInViewport();
        await expectSenderIconUnsquashed(row);
      });

      await cancelQueuedMessage(page, message);

      await expect(queuedRows(page)).toHaveCount(0);
    } finally {
      await agent.cleanup();
    }
  });

  test("editing a queued image prompt on a short phone viewport keeps remaining queued rows visible", async ({
    page,
  }) => {
    const withImage = "Describe this screenshot.";
    const remaining = Array.from({ length: 4 }, (_, index) => `Remaining update ${index + 1}.`);
    const agent = await seedAgentWithOpenTurn({
      repoPrefix: "queue-compact-edit-",
      title: "Queue compact edit",
    });
    try {
      await openAgentRoute(page, agent);
      await expectComposerVisible(page);

      await attachComposerTestImage(page);
      await expectAttachmentPill(page, "composer-image-attachment-pill");
      await queueMessage(page, withImage);
      await queueThroughHost(agent, remaining);
      await expect(queuedRows(page)).toHaveCount(5);

      await page.setViewportSize({ width: 390, height: 500 });
      await editQueuedMessage(page, withImage);
      await expectComposerDraft(page, withImage);
      await expectAttachmentPill(page, "composer-image-attachment-pill");
      await expect(composerLocator(page)).toBeInViewport({ ratio: 1 });
      await expect(
        page.getByRole("button", { name: "Send and steer", exact: true }),
      ).toBeInViewport({
        ratio: 1,
      });

      // The queue scroll viewport must keep a readable slice (>= 90px) above the restored image pill,
      // not collapse to a sliver inside a 0.6*viewport slot clamp.
      const scrollFrameHeight = await page
        .getByRole("list", { name: "Queued messages" })
        .evaluate((list) => {
          const scrollView = list.parentElement?.parentElement;
          return scrollView ? scrollView.getBoundingClientRect().height : 0;
        });
      expect(scrollFrameHeight).toBeGreaterThanOrEqual(90);
    } finally {
      await agent.cleanup();
    }
  });
});
