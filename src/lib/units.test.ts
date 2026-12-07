import { describe, expect, it } from 'vitest'
import { convertDistance, convertTemperature, convertTemperatureDelta, convertWeight, formatPace } from './units'

describe('unit conversion', () => {
  it('leaves metric values unchanged', () => {
    expect(convertDistance(5, 'metric')).toBe(5)
    expect(convertWeight(70, 'metric')).toBe(70)
    expect(convertTemperature(37, 'metric')).toBe(37)
  })

  it('converts to imperial', () => {
    expect(convertDistance(1.609344, 'imperial')).toBeCloseTo(1, 6)
    expect(convertWeight(100, 'imperial')).toBeCloseTo(220.46, 2)
    expect(convertTemperature(37, 'imperial')).toBeCloseTo(98.6, 1)
  })

  it('does not offset temperature differences', () => {
    expect(convertTemperatureDelta(1, 'imperial')).toBeCloseTo(1.8, 6)
    expect(convertTemperatureDelta(-0.5, 'imperial')).toBeCloseTo(-0.9, 6)
  })

  it('formats pace per kilometer or mile', () => {
    expect(formatPace(0.3, 'metric')).toBe('5:00 min/km')
    expect(formatPace(0.3, 'imperial')).toBe('8:03 min/mi')
    expect(formatPace(0, 'metric')).toBeNull()
    expect(formatPace(null, 'imperial')).toBeNull()
  })
})

describe('input conversion', () => {
  it('converts entered values back to metric', async () => {
    const { weightToKg, distanceToKm } = await import('./units')
    expect(weightToKg(220.46226218, 'imperial')).toBeCloseTo(100, 4)
    expect(weightToKg(70, 'metric')).toBe(70)
    expect(distanceToKm(1, 'imperial')).toBeCloseTo(1.609344, 6)
    expect(distanceToKm(5, 'metric')).toBe(5)
  })
})

describe('volume', () => {
  it('converts milliliters and US fluid ounces', async () => {
    const { convertVolume, volumeToMl } = await import('./units')
    expect(convertVolume(500, 'metric')).toBe(500)
    expect(convertVolume(29.5735295625, 'imperial')).toBeCloseTo(1, 6)
    expect(volumeToMl(16, 'imperial')).toBeCloseTo(473.18, 2)
  })
})
