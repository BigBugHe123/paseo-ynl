import { test, expect } from "../support/fixtures";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { openSettingsSection } from "../support/helpers/settings";
import { buildSchedulesRoute } from "../../src/utils/host-routes";

test("Settings language selector switches General labels", async ({ page }) => {
  test.setTimeout(120_000);

  await gotoAppShell(page);
  await openSettings(page);
  await openSettingsSection(page, "general");

  await expect(page.getByText("Language", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "System", exact: true }).click();
  await page.getByRole("menuitem", { name: "简体中文 - Simplified Chinese", exact: true }).click();

  await expect(page.getByText("语言", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "简体中文", exact: true }).click();
  await page.getByRole("menuitem", { name: "English - 英语", exact: true }).click();

  await expect(page.getByText("Language", { exact: true }).first()).toBeVisible();
});

test("Settings language selector switches to Korean", async ({ page }) => {
  test.setTimeout(120_000);

  await gotoAppShell(page);
  await openSettings(page);
  await openSettingsSection(page, "general");

  await page.getByRole("button", { name: "System", exact: true }).click();
  await page.getByRole("menuitem", { name: "한국어 - Korean", exact: true }).click();

  await expect(page.getByText("언어", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "한국어", exact: true }).click();
  await page.getByRole("menuitem", { name: "English - 영어", exact: true }).click();

  await expect(page.getByText("Language", { exact: true }).first()).toBeVisible();
});

test("Schedules localizes the create form in Simplified Chinese", async ({ page }) => {
  test.setTimeout(120_000);

  await gotoAppShell(page);
  await openSettings(page);
  await openSettingsSection(page, "general");

  await page.getByRole("button", { name: "System", exact: true }).click();
  await page.getByRole("menuitem", { name: "简体中文 - Simplified Chinese", exact: true }).click();
  await expect(page.getByText("语言", { exact: true }).first()).toBeVisible();

  await page.goto(buildSchedulesRoute());
  const createButton = page
    .getByTestId("schedules-new")
    .or(page.getByTestId("schedules-empty-new"));
  await expect(createButton.first()).toHaveText("新建计划");
  await createButton.first().click();

  const form = page.getByTestId("schedule-form-sheet");
  await expect(form.getByTestId("schedule-form-submit")).toHaveText("创建计划");
  await expect(form.getByText("执行频率", { exact: true })).toBeVisible();
  await expect(form.getByTestId("schedule-cadence-preset-trigger")).toHaveText("每小时");
  await form.getByTestId("cadence-cron-expression").fill("60 * * * *");
  await expect(form.getByText("Cron 的「分钟」值无效", { exact: true })).toBeVisible();
});
