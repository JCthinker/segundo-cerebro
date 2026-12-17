import { toDay } from '@shared/dates'
import { BRIEF_RETRY_AFTER, morningDue, waitedEnough } from '@shared/pace'
import * as db from './db'
import { generateBrief } from './agent/brief'
import { markAiFailure, markAiOk } from './agent/client'
import { dataChanged } from './events'
import { getSettings } from './settings'
import { syncAllCalendars } from './sources'
import { maybeSyncJira } from './jira'
import { maybePlanMeasurements } from './measure'
import { maybeReviewNews } from './novedades'

let briefRunning = false
let briefFailedAt: number | null = null

/**
 * Mientras la app está abierta.
 * Lo normal: una sola ronda al día, a la hora del brief (Jira, calendarios, novedades y el plan del día).
 * Si activas «Actualizar también durante el día»: además, calendarios cada 30 minutos, novedades cada 2 horas y Jira cada 3.
 */
export function startScheduler(): void {
  // Solo mira el reloj: no gasta nada hasta que toca.
  setInterval(() => void maybeMorningBrief(), 5 * 60_000)
  setTimeout(() => void maybeMorningBrief(), 20_000)

  const duringDay = () => getSettings().onboarded && getSettings().dayUpdates
  const calendars = () => {
    if (duringDay()) void syncAllCalendars()
  }
  const jira = () => {
    if (duringDay()) void maybeSyncJira().then(() => maybePlanMeasurements())
  }
  const news = () => {
    const h = new Date().getHours()
    if (duringDay() && h >= 8 && h < 20) void maybeReviewNews()
  }
  setTimeout(calendars, 60_000)
  setInterval(calendars, 30 * 60_000)
  setTimeout(jira, 90_000)
  setInterval(jira, 30 * 60_000)
  setTimeout(news, 4 * 60_000)
  setInterval(news, 30 * 60_000)
}

async function maybeMorningBrief(): Promise<void> {
  const s = getSettings()
  if (!s.onboarded || briefRunning) return
  const now = new Date()
  if (!morningDue(s.briefHour, now, !!db.getBrief(toDay(now))?.byAI)) return
  if (!waitedEnough(briefFailedAt, BRIEF_RETRY_AFTER, now.getTime())) return
  briefRunning = true
  try {
    // Primero Jira, para que el plan del día salga con lo último.
    await maybeSyncJira().catch(() => undefined)
    await maybePlanMeasurements().catch(() => undefined)
    // El brief ya lee calendarios, tus herramientas y las novedades antes de ordenar el día.
    await generateBrief(true)
    briefFailedAt = null
    markAiOk()
    dataChanged('brief')
    dataChanged('jira')
  } catch (e) {
    briefFailedAt = Date.now()
    markAiFailure(e)
  } finally {
    briefRunning = false
  }
}
