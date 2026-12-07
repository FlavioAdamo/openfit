import { describe, expect, it } from 'vitest'
import { estimateSleepScore, resolveSleepScore } from './sleep-score'
import type { DashboardData } from '@/types'

const stage = (key: string, minutes: number) => ({ name: key, key, minutes, color: '#000' })
const sleep = (overrides: Record<string, unknown> = {}) => ({
  totalMinutes: 480, goalMinutes: 480, score: null, efficiency: 95,
  stages: [stage('deep', 96), stage('light', 288), stage('rem', 96), stage('wake', 30)],
  ...overrides,
}) as unknown as DashboardData['sleep']

describe('estimateSleepScore', () => {
  it('gives 100 for a full night with strong stages and efficiency', () => {
    expect(estimateSleepScore(sleep())).toBe(100)
  })

  it('scales down short sleep, thin deep+REM and low efficiency', () => {
    // 6h of 8h goal: 37.5; restorative 20%: 12.5; efficiency 85: 12.5
    const value = estimateSleepScore(sleep({ totalMinutes: 360, efficiency: 85, stages: [stage('deep', 36), stage('light', 288), stage('rem', 36)] }))
    expect(value).toBe(63)
  })

  it('leaves out missing parts and rescales the rest', () => {
    expect(estimateSleepScore(sleep({ stages: [], efficiency: null }))).toBe(100)
    expect(estimateSleepScore(sleep({ stages: [], efficiency: null, totalMinutes: 240 }))).toBe(50)
  })

  it('returns null with no sleep time', () => {
    expect(estimateSleepScore(sleep({ totalMinutes: null }))).toBeNull()
    expect(estimateSleepScore(sleep({ totalMinutes: 0 }))).toBeNull()
  })

  it('falls back to an 8 hour goal', () => {
    expect(estimateSleepScore(sleep({ goalMinutes: null, totalMinutes: 240, stages: [], efficiency: null }))).toBe(50)
  })
})

describe('resolveSleepScore', () => {
  it('prefers a score supplied by the data over an estimate', () => {
    expect(resolveSleepScore(sleep({ score: 82 }))).toEqual({ value: 82, estimated: false })
    expect(resolveSleepScore(sleep())).toEqual({ value: 100, estimated: true })
    expect(resolveSleepScore(sleep({ totalMinutes: null }))).toBeNull()
  })
})
