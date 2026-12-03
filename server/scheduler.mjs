// ============================================================
// Mihomo Forge Server — 零依赖时区感知每日定时调度器
// ============================================================

export function parseDailyTime(raw) {
  const s = String(raw || "04:00").trim();
  const match = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) {
    throw new Error(`SCHEDULE_TIME 格式无效（需 HH:MM，如 04:00），当前值: ${s}`);
  }
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function getZonedClockParts(date, tz) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
  const map = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const hour = map.hour === "24" ? 0 : Number(map.hour);
  return {
    dateKey: `${map.year}-${map.month}-${map.day}`,
    hour,
    minute: Number(map.minute)
  };
}

/**
 * 每日定时调度器：每 20 秒检查一次目标时区的时钟，当天到达目标 HH:MM 时触发一次。
 * 相比 setTimeout 算长毫秒，能天然抵御容器休眠、夏令时与时钟校对漂移。
 */
export function startDailyScheduler({ scheduleTime, tz, onTrigger }) {
  const { hour, minute } = parseDailyTime(scheduleTime);
  let lastTriggeredDateKey = "";

  const tick = () => {
    const parts = getZonedClockParts(new Date(), tz);
    if (parts.hour === hour && parts.minute === minute && parts.dateKey !== lastTriggeredDateKey) {
      lastTriggeredDateKey = parts.dateKey;
      Promise.resolve(onTrigger(parts.dateKey)).catch((err) => {
        console.error(`[scheduler] 定时更新异常: ${err && err.message ? err.message : err}`);
      });
    }
  };

  const timer = setInterval(tick, 20000);
  if (typeof timer.unref === "function") timer.unref();
  return () => clearInterval(timer);
}
