import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

export type UnitSystem = 'metric' | 'imperial'

const STORAGE_KEY = 'openfit.unitSystem'
const KM_PER_MILE = 1.609344
const LB_PER_KG = 2.2046226218
const ML_PER_FL_OZ = 29.5735295625

export function convertDistance(km: number, system: UnitSystem) {
  return system === 'imperial' ? km / KM_PER_MILE : km
}

export function convertWeight(kg: number, system: UnitSystem) {
  return system === 'imperial' ? kg * LB_PER_KG : kg
}

export function convertVolume(ml: number, system: UnitSystem) {
  return system === 'imperial' ? ml / ML_PER_FL_OZ : ml
}

export function volumeToMl(value: number, system: UnitSystem) {
  return system === 'imperial' ? value * ML_PER_FL_OZ : value
}

export function weightToKg(value: number, system: UnitSystem) {
  return system === 'imperial' ? value / LB_PER_KG : value
}

export function distanceToKm(value: number, system: UnitSystem) {
  return system === 'imperial' ? value * KM_PER_MILE : value
}

/** Absolute temperature. */
export function convertTemperature(celsius: number, system: UnitSystem) {
  return system === 'imperial' ? celsius * 9 / 5 + 32 : celsius
}

/** A difference between two temperatures, such as skin temperature variation: no +32 offset. */
export function convertTemperatureDelta(celsius: number, system: UnitSystem) {
  return system === 'imperial' ? celsius * 9 / 5 : celsius
}

export function formatPace(secondsPerMeter: number | null | undefined, system: UnitSystem) {
  if (secondsPerMeter === null || secondsPerMeter === undefined || !Number.isFinite(secondsPerMeter) || secondsPerMeter <= 0) return null
  const perUnit = Math.round(secondsPerMeter * (system === 'imperial' ? KM_PER_MILE * 1000 : 1000))
  return `${Math.floor(perUnit / 60)}:${String(perUnit % 60).padStart(2, '0')} ${system === 'imperial' ? 'min/mi' : 'min/km'}`
}

export function readStoredSystem(): UnitSystem {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value === 'imperial' ? 'imperial' : 'metric'
  } catch {
    return 'metric'
  }
}

function persistSystem(system: UnitSystem) {
  try {
    window.localStorage.setItem(STORAGE_KEY, system)
  } catch {
    // Storage can be unavailable; the choice then lasts for this session only.
  }
}

export interface Units {
  system: UnitSystem
  setSystem: (system: UnitSystem) => void
  distance: (km: number) => number
  weight: (kg: number) => number
  volume: (ml: number) => number
  temperature: (celsius: number) => number
  temperatureDelta: (celsius: number) => number
  pace: (secondsPerMeter: number | null | undefined) => string | null
  distanceUnit: 'km' | 'mi'
  weightUnit: 'kg' | 'lb'
  volumeUnit: 'ml' | 'fl oz'
  temperatureUnit: '°C' | '°F'
}

function buildUnits(system: UnitSystem, setSystem: (system: UnitSystem) => void): Units {
  return {
    system,
    setSystem,
    distance: (km) => convertDistance(km, system),
    weight: (kg) => convertWeight(kg, system),
    volume: (ml) => convertVolume(ml, system),
    temperature: (celsius) => convertTemperature(celsius, system),
    temperatureDelta: (celsius) => convertTemperatureDelta(celsius, system),
    pace: (secondsPerMeter) => formatPace(secondsPerMeter, system),
    distanceUnit: system === 'imperial' ? 'mi' : 'km',
    weightUnit: system === 'imperial' ? 'lb' : 'kg',
    volumeUnit: system === 'imperial' ? 'fl oz' : 'ml',
    temperatureUnit: system === 'imperial' ? '°F' : '°C',
  }
}

const UnitsContext = createContext<Units>(buildUnits('metric', () => {}))

export function UnitsProvider({ children }: { children: ReactNode }) {
  const [system, setSystemState] = useState<UnitSystem>(readStoredSystem)
  const setSystem = useCallback((next: UnitSystem) => {
    setSystemState(next)
    persistSystem(next)
  }, [])
  const units = useMemo(() => buildUnits(system, setSystem), [system, setSystem])
  return <UnitsContext.Provider value={units}>{children}</UnitsContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUnits() {
  return useContext(UnitsContext)
}
