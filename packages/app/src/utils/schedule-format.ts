import type { ScheduleCadence, ScheduleSummary } from "@getpaseo/protocol/schedule/types";
import { validateCronExpression } from "@getpaseo/protocol/schedule/cron-expression";

import { i18n } from "@/i18n/i18next";

export type IntervalUnit = "minutes" | "hours" | "days";
type CronCadence = Extract<ScheduleCadence, { type: "cron" }>;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = MS_PER_MINUTE * 60;
const MS_PER_DAY = MS_PER_HOUR * 24;

const UNIT_MS: Record<IntervalUnit, number> = {
  minutes: MS_PER_MINUTE,
  hours: MS_PER_HOUR,
  days: MS_PER_DAY,
};

const CRON_FIELD_KEYS = new Map<string, string>([
  ["minute", "schedules.cadence.minute"],
  ["hour", "schedules.cadence.hour"],
  ["day-of-month", "schedules.cadence.dayOfMonth"],
  ["month", "schedules.cadence.month"],
  ["day-of-week", "schedules.cadence.dayOfWeek"],
] as const);

const CRON_ERROR_KEYS = new Map<string, string>([
  ["field", "schedules.cadence.invalidField"],
  ["step", "schedules.cadence.invalidStep"],
  ["range", "schedules.cadence.invalidRange"],
  ["value", "schedules.cadence.invalidValue"],
] as const);

export function isNewAgentSchedule(schedule: ScheduleSummary): boolean {
  return schedule.target.type === "new-agent";
}

export function resolveScheduleTitle(schedule: ScheduleSummary, t = i18n.t): string {
  const name = schedule.name?.trim();
  if (name) {
    return name;
  }
  if (schedule.target.type === "new-agent") {
    const configTitle = schedule.target.config.title?.trim();
    if (configTitle) {
      return configTitle;
    }
  }
  const firstPromptLine = schedule.prompt
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return (
    firstPromptLine ||
    t(
      schedule.target.type === "agent"
        ? "schedules.row.untitledHeartbeat"
        : "schedules.row.untitledSchedule",
    )
  );
}

function pluralize(value: number, noun: string): string {
  return value === 1 ? `1 ${noun}` : `${value} ${noun}s`;
}

export function everyMsToParts(ms: number): { value: number; unit: IntervalUnit } {
  if (!Number.isFinite(ms) || ms <= 0) {
    return { value: 1, unit: "hours" };
  }
  if (ms % MS_PER_DAY === 0) {
    return { value: ms / MS_PER_DAY, unit: "days" };
  }
  if (ms % MS_PER_HOUR === 0) {
    return { value: ms / MS_PER_HOUR, unit: "hours" };
  }
  return { value: Math.max(1, Math.round(ms / MS_PER_MINUTE)), unit: "minutes" };
}

export function partsToEveryMs(value: number, unit: IntervalUnit): number {
  const normalized = Number.isFinite(value) ? Math.max(1, Math.round(value)) : 1;
  return normalized * UNIT_MS[unit];
}

const UNIT_NOUN: Record<IntervalUnit, string> = {
  minutes: "minute",
  hours: "hour",
  days: "day",
};

function formatEvery(everyMs: number, t: typeof i18n.t, locale: string | undefined): string {
  const { value, unit } = everyMsToParts(everyMs);
  const interval =
    locale === "en" || !locale
      ? pluralize(value, UNIT_NOUN[unit])
      : t(`common.time.${unit}`, { count: value, value });
  return t("schedules.cadence.interval", { interval });
}

export function formatCadence(
  cadence: ScheduleCadence,
  t = i18n.t,
  locale = i18n.resolvedLanguage,
): string {
  if (cadence.type === "every") {
    return formatEvery(cadence.everyMs, t, locale);
  }
  return describeCron(cadence, t, locale) ?? cadence.expression;
}

/**
 * Humanize a handful of common 5-field cron shapes. Returns null when the
 * expression is valid but not one of the recognized patterns (callers fall
 * back to showing the raw expression).
 */
export function describeCron(
  cadence: CronCadence,
  t = i18n.t,
  locale = i18n.resolvedLanguage,
): string | null {
  const trimmed = cadence.expression.trim();
  if (validateCronExpression(trimmed) !== null) {
    return null;
  }

  const [minute, hour, dayOfMonth, month, dayOfWeek] = trimmed.split(/\s+/);

  // Only humanize the simple "fixed time" family: literal minute/hour with the
  // date fields either wildcarded or a recognized day-of-week constraint.
  if (month !== "*" || dayOfMonth !== "*") return null;

  if (minute === "*" && hour === "*" && dayOfWeek === "*") {
    return t("schedules.cadence.everyMinute");
  }

  if (!/^\d+$/.test(minute)) return null;
  const minuteNum = Number.parseInt(minute, 10);

  // "Every hour" / "Every hour at :MM"
  if (hour === "*") {
    if (dayOfWeek !== "*") {
      return null;
    }
    return minuteNum === 0
      ? t("schedules.cadence.everyHour")
      : t("schedules.cadence.hourAt", { minute: pad2(minuteNum) });
  }

  if (!/^\d+$/.test(hour)) {
    return null;
  }
  const time = `${pad2(Number.parseInt(hour, 10))}:${pad2(minuteNum)}`;
  const timezone = cadence.timezone ?? "UTC";
  const timing = { time, timezone };
  if (dayOfWeek === "*") {
    return t("schedules.cadence.dailyAt", timing);
  }
  if (dayOfWeek === "1-5") {
    return t("schedules.cadence.weekdaysAt", timing);
  }
  if (dayOfWeek === "0,6" || dayOfWeek === "6,0") {
    return t("schedules.cadence.weekendsAt", timing);
  }
  if (/^[0-6]$/.test(dayOfWeek)) {
    // 2026-01-04 is a Sunday, the start of the cron weekday index.
    const date = new Date(Date.UTC(2026, 0, 4 + Number(dayOfWeek)));
    const day = date.toLocaleDateString(locale, { weekday: "long", timeZone: "UTC" });
    return t("schedules.cadence.weeklyAt", { day, ...timing });
  }
  return null;
}

export function validateCron(expr: string, t = i18n.t): string | null {
  const trimmed = expr.trim();
  if (!trimmed) {
    return t("schedules.cadence.required");
  }

  const error = validateCronExpression(trimmed);
  if (!error) return null;
  if (error === "Cron expressions must have 5 fields") return t("schedules.cadence.fieldCount");

  const match =
    /^Invalid cron (\S+) (field|step|range|value)(: use \* or a range before \/)?$/.exec(error);
  const fieldKey = match && CRON_FIELD_KEYS.get(match[1]);
  const errorKey =
    match && (match[3] ? "schedules.cadence.invalidNumericStep" : CRON_ERROR_KEYS.get(match[2]));
  return fieldKey && errorKey
    ? t(errorKey, { field: t(fieldKey) })
    : t("schedules.cadence.invalid");
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * Forward-relative description of the next run, e.g. "in 3h", "in 2d", "soon".
 * Returns "" when there is no scheduled next run.
 */
export function formatNextRun(iso: string | null, t = i18n.t): string {
  if (!iso) {
    return "";
  }
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) {
    return "";
  }

  const diffMs = target - Date.now();
  if (diffMs < MS_PER_MINUTE) return t("schedules.row.soon");

  let unit: IntervalUnit = "days";
  if (diffMs < MS_PER_HOUR) unit = "minutes";
  else if (diffMs < MS_PER_DAY) unit = "hours";
  const count = Math.round(diffMs / UNIT_MS[unit]);
  const duration = t(`common.time.${unit}`, { value: count, count });
  return t("schedules.row.in", { duration });
}
