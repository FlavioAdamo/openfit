import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const service = require('./google-health-service.cjs')
const healthCache = require('./health-cache.cjs')
const { buildLogRequest, toLoggedEntry } = service.__test

const NOW = Date.parse('2026-12-06T20:00:00Z')
const base = { startMs: Date.parse('2026-12-06T19:30:00Z'), utcOffsetSeconds: -18000 }

describe('manual log requests', () => {
  it('builds a weight data point in grams', () => {
    expect(buildLogRequest({ ...base, kind: 'weight', weightKg: 72.5 }, NOW)).toEqual({
      dataType: 'weight',
      body: { weight: { sampleTime: { physicalTime: '2026-12-06T19:30:00.000Z', utcOffset: '-18000s' }, weightGrams: 72500 } },
    })
  })

  it('builds a hydration log with a one minute interval', () => {
    const { dataType, body } = buildLogRequest({ ...base, kind: 'water', milliliters: 500 }, NOW)
    expect(dataType).toBe('hydration-log')
    expect(body.hydrationLog.amountConsumed).toEqual({ milliliters: 500 })
    expect(body.hydrationLog.interval).toEqual({
      startTime: '2026-12-06T19:30:00.000Z',
      startUtcOffset: '-18000s',
      endTime: '2026-12-06T19:31:00.000Z',
      endUtcOffset: '-18000s',
    })
  })

  it('builds an anonymous nutrition log', () => {
    const { dataType, body } = buildLogRequest({ ...base, kind: 'food', name: '  Greek yogurt ', kcal: 150.4, meal: 'SNACK' }, NOW)
    expect(dataType).toBe('nutrition-log')
    expect(body.nutritionLog).toMatchObject({ foodDisplayName: 'Greek yogurt', energy: { kcal: 150 }, mealType: 'SNACK' })
  })

  it('builds an exercise with metrics, pace and duration', () => {
    const { dataType, body } = buildLogRequest({ ...base, kind: 'workout', workout: 'run', durationMinutes: 30, distanceKm: 5, calories: 320, averageHeartRate: 150 }, NOW)
    expect(dataType).toBe('exercise')
    expect(body.exercise).toMatchObject({
      displayName: 'Run',
      exerciseType: 'RUNNING',
      activeDuration: '1800s',
      interval: { endTime: '2026-12-06T20:00:00.000Z' },
      metricsSummary: { distanceMillimeters: 5_000_000, averagePaceSecondsPerMeter: 0.36, caloriesKcal: 320, averageHeartRateBeatsPerMinute: '150' },
    })
  })

  it('keeps a custom name for other workouts', () => {
    const { body } = buildLogRequest({ ...base, kind: 'workout', workout: 'other', name: 'Rock climbing', durationMinutes: 45 }, NOW)
    expect(body.exercise).toMatchObject({ displayName: 'Rock climbing', exerciseType: 'OTHER', metricsSummary: {} })
  })

  it('rejects bad input', () => {
    expect(() => buildLogRequest({ ...base, kind: 'weight', weightKg: 5 }, NOW)).toThrow(/Weight/)
    expect(() => buildLogRequest({ ...base, kind: 'water', milliliters: 0 }, NOW)).toThrow(/Water/)
    expect(() => buildLogRequest({ ...base, kind: 'food', name: ' ', kcal: 100 }, NOW)).toThrow(/Food name/)
    expect(() => buildLogRequest({ ...base, kind: 'workout', workout: 'nope', durationMinutes: 10 }, NOW)).toThrow(/workout type/)
    expect(() => buildLogRequest({ ...base, startMs: NOW + 3_600_000, kind: 'water', milliliters: 100 }, NOW)).toThrow(/future/)
    expect(() => buildLogRequest({ ...base, kind: 'mystery' }, NOW)).toThrow(/Unknown/)
  })

  it('detects write permission from the saved token scope', () => {
    expect(service.hasWriteAccess({ scope: 'openid https://www.googleapis.com/auth/googlehealth.nutrition.writeonly' })).toBe(true)
    expect(service.hasWriteAccess({ scope: 'openid https://www.googleapis.com/auth/googlehealth.sleep.readonly' })).toBe(false)
    expect(service.hasWriteAccess(null)).toBe(false)
  })

  it('drops a cached day so the next sync refetches it', () => {
    const archive = { version: healthCache.CACHE_VERSION, lastDate: '2026-12-05', days: { '2026-12-05': { date: '2026-12-05' }, '2026-12-04': { date: '2026-12-04' } } }
    const next = healthCache.dropDay(archive, '2026-12-05')
    expect(Object.keys(next.days)).toEqual(['2026-12-04'])
  })

  it('reads written data points back into log entries', () => {
    const cases = [
      { kind: 'weight', weightKg: 72.5 },
      { kind: 'water', milliliters: 500 },
      { kind: 'food', name: 'Greek yogurt', kcal: 150, meal: 'LUNCH' },
      { kind: 'workout', workout: 'run', durationMinutes: 30, distanceKm: 5, calories: 320, averageHeartRate: 150 },
    ] as const
    const types = { weight: 'weight', water: 'hydration-log', food: 'nutrition-log', workout: 'exercise' } as const
    for (const entry of cases) {
      const built = buildLogRequest({ ...base, ...entry }, NOW)
      const name = `users/me/dataTypes/${built.dataType}/dataPoints/abc123`
      const read = toLoggedEntry(types[entry.kind], { name, ...built.body })
      expect(read).toMatchObject({ ...entry, id: name, startMs: base.startMs, utcOffsetSeconds: base.utcOffsetSeconds })
    }
  })

  it('keeps the name of an unrecognized workout type and drops unsafe ids', () => {
    const point = { name: 'users/me/dataTypes/exercise/../../evil', exercise: { displayName: 'Climbing', exerciseType: 'ROCK_CLIMBING', interval: { startTime: '2026-12-06T19:00:00Z', startUtcOffset: '0s', endTime: '2026-12-06T19:30:00Z', endUtcOffset: '0s' }, metricsSummary: {} } }
    expect(toLoggedEntry('exercise', point)).toMatchObject({ id: null, workout: 'other', name: 'Climbing', durationMinutes: 30 })
  })

  it('refuses to delete or update names outside the four logged types', async () => {
    await expect(service.deleteLoggedEntry('token', 'users/me/dataTypes/steps/dataPoints/abc')).rejects.toThrow(/cannot be changed/)
    await expect(service.updateLoggedEntry('token', 'users/me/dataTypes/weight/dataPoints/abc', { ...base, kind: 'water', milliliters: 100 }, NOW)).rejects.toThrow(/cannot change type/)
  })
})
