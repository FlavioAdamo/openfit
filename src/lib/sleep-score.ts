import type { DashboardData } from '@/types'

// Google's Health API does not return a sleep score, and the Google Health app
// computes its own privately. This is an estimate built from fields the API does
// return. It is always labeled as an estimate in the UI.
//
//   Duration   50 points  minutes asleep against the sleep goal (8 h if none is set)
//   Quality    25 points  deep + REM share of time asleep, full marks at 40% or more
//   Efficiency 25 points  minutes asleep / minutes in bed, 75% earns 0, 95% or more earns full marks
//
// Parts with no data are left out and the rest is scaled to 100.

const DEFAULT_GOAL_MINUTES = 480
const QUALITY_TARGET_SHARE = 0.4
const EFFICIENCY_FLOOR = 75
const EFFICIENCY_FULL = 95

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const present = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)

export function estimateSleepScore(sleep: DashboardData['sleep']): number | null {
  if (!present(sleep.totalMinutes) || sleep.totalMinutes <= 0) return null

  let earned = 0
  let possible = 0

  const goal = present(sleep.goalMinutes) && sleep.goalMinutes > 0 ? sleep.goalMinutes : DEFAULT_GOAL_MINUTES
  earned += 50 * clamp01(sleep.totalMinutes / goal)
  possible += 50

  const minutes = (key: string) => sleep.stages.find((stage) => stage.key === key)?.minutes ?? 0
  const restorative = minutes('deep') + minutes('rem')
  const asleepFromStages = restorative + minutes('light')
  if (asleepFromStages > 0) {
    earned += 25 * clamp01(restorative / asleepFromStages / QUALITY_TARGET_SHARE)
    possible += 25
  }

  if (present(sleep.efficiency)) {
    earned += 25 * clamp01((sleep.efficiency - EFFICIENCY_FLOOR) / (EFFICIENCY_FULL - EFFICIENCY_FLOOR))
    possible += 25
  }

  return Math.round((earned / possible) * 100)
}

export function resolveSleepScore(sleep: DashboardData['sleep']): { value: number; estimated: boolean } | null {
  if (present(sleep.score)) return { value: sleep.score, estimated: false }
  const estimate = estimateSleepScore(sleep)
  return estimate === null ? null : { value: estimate, estimated: true }
}
