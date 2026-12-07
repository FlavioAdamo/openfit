import { useEffect, useState, type FormEvent } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { distanceToKm, useUnits, volumeToMl, weightToKg } from '@/lib/units'
import { activityIconFor } from './activity-icon'
import { BodyIcon, NutritionIcon, WaterIcon, type AppIcon } from './icons'
import type { FitbitAuthStatus, LogEntry, LoggedEntry, MealKind, WorkoutKind } from '@/types'

type LogKind = LogEntry['kind']
type View = LogKind | 'entries'

const KINDS: Array<[View, string]> = [
  ['weight', 'Weight'],
  ['water', 'Water'],
  ['food', 'Food'],
  ['workout', 'Workout'],
  ['entries', 'History'],
]

const WORKOUTS: Array<[WorkoutKind, string]> = [
  ['walk', 'Walk'],
  ['run', 'Run'],
  ['strength', 'Strength training'],
  ['bike', 'Bike ride'],
  ['swim', 'Swim'],
  ['yoga', 'Yoga'],
  ['hike', 'Hike'],
  ['other', 'Other'],
]

const MEALS: Array<[MealKind, string]> = [
  ['BREAKFAST', 'Breakfast'],
  ['LUNCH', 'Lunch'],
  ['DINNER', 'Dinner'],
  ['SNACK', 'Snack'],
]

const WATER_PRESETS = { metric: [250, 500, 750], imperial: [8, 16, 24] }

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function toLocalInput(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function defaultTime(selectedDate: string) {
  const now = new Date()
  if (selectedDate === toLocalInput(now).slice(0, 10)) return toLocalInput(now)
  return `${selectedDate}T12:00`
}

function optionalNumber(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const number = Number(trimmed)
  return Number.isFinite(number) ? number : Number.NaN
}

function formatAmount(value: number, digits = 1) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value)
}

function describeEntry(entry: LoggedEntry, units: ReturnType<typeof useUnits>): { icon: AppIcon; title: string; detail: string } {
  const time = new Date(entry.startMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (entry.kind === 'weight') return { icon: BodyIcon, title: `${formatAmount(units.weight(entry.weightKg))} ${units.weightUnit}`, detail: `Weight · ${time}` }
  if (entry.kind === 'water') return { icon: WaterIcon, title: `${formatAmount(units.volume(entry.milliliters), 0)} ${units.volumeUnit}`, detail: `Water · ${time}` }
  if (entry.kind === 'food') return { icon: NutritionIcon, title: entry.name, detail: `${formatAmount(entry.kcal, 0)} kcal · ${MEALS.find(([value]) => value === entry.meal)?.[1] ?? 'Meal'} · ${time}` }
  const label = entry.workout === 'other' && entry.name ? entry.name : WORKOUTS.find(([value]) => value === entry.workout)?.[1] ?? 'Workout'
  const parts = [`${entry.durationMinutes} min`]
  if (entry.distanceKm) parts.push(`${formatAmount(units.distance(entry.distanceKm))} ${units.distanceUnit}`)
  parts.push(time)
  return { icon: activityIconFor(label), title: label, detail: parts.join(' · ') }
}

function cleanMessage(problem: unknown, fallback: string) {
  const message = problem instanceof Error ? problem.message : fallback
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function LogDialog({
  open,
  status,
  selectedDate,
  onOpenChange,
  onReauthorize,
  onLogged,
}: {
  open: boolean
  status: FitbitAuthStatus
  selectedDate: string
  onOpenChange: (open: boolean) => void
  onReauthorize: () => void
  onLogged: (date: string, summary: string) => void
}) {
  const units = useUnits()
  const [kind, setKind] = useState<View>('weight')
  const [when, setWhen] = useState(() => defaultTime(selectedDate))
  const [weight, setWeight] = useState('')
  const [water, setWater] = useState('')
  const [foodName, setFoodName] = useState('')
  const [kcal, setKcal] = useState('')
  const [meal, setMeal] = useState<MealKind>('SNACK')
  const [workout, setWorkout] = useState<WorkoutKind>('walk')
  const [workoutName, setWorkoutName] = useState('')
  const [duration, setDuration] = useState('')
  const [distance, setDistance] = useState('')
  const [calories, setCalories] = useState('')
  const [heartRate, setHeartRate] = useState('')
  const [saving, setSaving] = useState(false)
  const [entries, setEntries] = useState<LoggedEntry[] | null>(null)
  const [entriesError, setEntriesError] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setWhen(defaultTime(selectedDate))
    setError(null)
    setEditing(null)
    setConfirmId(null)
  }, [open, selectedDate])

  const canWrite = status.provider === 'google-health' && Boolean(status.writeAccess)

  const loadEntries = async () => {
    if (!window.fitbit) return
    setEntriesError(null)
    try {
      setEntries(await window.fitbit.listEntries(selectedDate))
    } catch (problem) {
      setEntries([])
      setEntriesError(cleanMessage(problem, 'Could not load your entries.'))
    }
  }

  useEffect(() => {
    if (open && canWrite && kind === 'entries') void loadEntries()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, canWrite, kind, selectedDate])

  const reset = () => {
    setWeight(''); setWater(''); setFoodName(''); setKcal(''); setWorkoutName('')
    setDuration(''); setDistance(''); setCalories(''); setHeartRate('')
  }

  const buildEntry = (): { entry: LogEntry; summary: string } => {
    if (kind === 'entries') throw new Error('Choose what to log.')
    const startMs = new Date(when).getTime()
    if (!Number.isFinite(startMs)) throw new Error('Choose a valid date and time.')
    const base = { startMs, utcOffsetSeconds: -new Date(startMs).getTimezoneOffset() * 60 }
    const required = (value: string, label: string) => {
      const number = Number(value)
      if (!value.trim() || !Number.isFinite(number) || number <= 0) throw new Error(`Enter ${label}.`)
      return number
    }
    const optional = (value: string, label: string) => {
      const number = optionalNumber(value)
      if (number !== undefined && (Number.isNaN(number) || number < 0)) throw new Error(`${label} must be a number.`)
      return number
    }

    if (kind === 'weight') {
      const value = required(weight, 'your weight')
      return { entry: { ...base, kind, weightKg: weightToKg(value, units.system) }, summary: `Logged ${value} ${units.weightUnit}.` }
    }
    if (kind === 'water') {
      const value = required(water, `an amount in ${units.volumeUnit}`)
      return { entry: { ...base, kind, milliliters: volumeToMl(value, units.system) }, summary: `Logged ${value} ${units.volumeUnit} of water.` }
    }
    if (kind === 'food') {
      if (!foodName.trim()) throw new Error('Enter what you ate.')
      const energy = Number(kcal)
      if (!kcal.trim() || !Number.isFinite(energy) || energy < 0) throw new Error('Enter the calories.')
      return { entry: { ...base, kind, name: foodName.trim(), kcal: energy, meal }, summary: `Logged ${foodName.trim()}.` }
    }
    const minutes = required(duration, 'the duration in minutes')
    const distanceValue = optional(distance, 'Distance')
    const entry: LogEntry = {
      ...base,
      kind: 'workout',
      workout,
      name: workoutName.trim() || undefined,
      durationMinutes: minutes,
      distanceKm: distanceValue === undefined ? undefined : distanceToKm(distanceValue, units.system),
      calories: optional(calories, 'Calories'),
      averageHeartRate: optional(heartRate, 'Heart rate'),
    }
    return { entry, summary: `Logged ${WORKOUTS.find(([value]) => value === workout)?.[1].toLowerCase() ?? 'workout'}.` }
  }

  const startEdit = (entry: LoggedEntry) => {
    if (!entry.id) return
    setError(null)
    setEditing(entry.id)
    setKind(entry.kind)
    setWhen(toLocalInput(new Date(entry.startMs)))
    const trim = (value: number) => String(Math.round(value * 100) / 100)
    if (entry.kind === 'weight') setWeight(trim(units.weight(entry.weightKg)))
    if (entry.kind === 'water') setWater(trim(units.volume(entry.milliliters)))
    if (entry.kind === 'food') { setFoodName(entry.name); setKcal(trim(entry.kcal)); setMeal(entry.meal) }
    if (entry.kind === 'workout') {
      setWorkout(entry.workout)
      setWorkoutName(entry.name ?? '')
      setDuration(String(entry.durationMinutes))
      setDistance(entry.distanceKm ? trim(units.distance(entry.distanceKm)) : '')
      setCalories(entry.calories ? trim(entry.calories) : '')
      setHeartRate(entry.averageHeartRate ? trim(entry.averageHeartRate) : '')
    }
  }

  const cancelEdit = () => {
    setEditing(null)
    setError(null)
    reset()
    setKind('entries')
  }

  const removeEntry = async (entry: LoggedEntry) => {
    if (!window.fitbit || !entry.id) return
    setBusyId(entry.id)
    setEntriesError(null)
    try {
      await window.fitbit.deleteEntry(entry.id, selectedDate)
      setConfirmId(null)
      onLogged(selectedDate, 'Entry deleted.')
      await loadEntries()
    } catch (problem) {
      setEntriesError(cleanMessage(problem, 'Could not delete this entry.'))
    } finally {
      setBusyId(null)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!window.fitbit || saving) return
    setError(null)
    let built: ReturnType<typeof buildEntry>
    try {
      built = buildEntry()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Check the form and try again.')
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await window.fitbit.updateEntry(editing, built.entry, selectedDate)
        reset()
        setEditing(null)
        setKind('entries')
        onLogged(selectedDate, 'Entry updated.')
      } else {
        const result = await window.fitbit.logEntry(built.entry)
        reset()
        onOpenChange(false)
        onLogged(result.date, built.summary)
      }
    } catch (problem) {
      setError(cleanMessage(problem, 'Could not save this entry.'))
    } finally {
      setSaving(false)
    }
  }

  const needsPermission = status.provider === 'google-health' && !status.writeAccess
  const dayLabel = selectedDate === toLocalInput(new Date()).slice(0, 10) ? 'today' : selectedDate

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="settings-dialog log-dialog" showCloseButton>
        <DialogHeader>
          <DialogTitle>Log to Google Health</DialogTitle>
          <DialogDescription>Entries are saved to your Google Health account and sync to your phone.</DialogDescription>
        </DialogHeader>

        {status.provider !== 'google-health' ? (
          <div className="log-notice"><p>Logging works with the Google Health connection. Switch the provider in Settings first.</p></div>
        ) : needsPermission ? (
          <div className="log-notice">
            <p>OpenFit currently has read-only access. Approve the new write permissions to log entries.</p>
            <Button type="button" onClick={() => { onOpenChange(false); onReauthorize() }}>Reauthorize</Button>
          </div>
        ) : (
          <form onSubmit={submit} className="settings-form log-form">
            {editing ? (
              <div className="log-editing">
                <span>Editing an entry</span>
                <button type="button" onClick={cancelEdit}>Cancel</button>
              </div>
            ) : (
            <div className="log-kind-picker" role="radiogroup" aria-label="What to log">
              {KINDS.map(([value, label]) => (
                <label key={value} className={cn(kind === value && 'active')}>
                  <input className="sr-only" type="radio" name="log-kind" value={value} checked={kind === value} onChange={() => { setKind(value); setError(null); setConfirmId(null) }} />
                  {label}
                </label>
              ))}
            </div>
            )}

            {kind === 'entries' && (
              <div className="log-entries">
                <p className="log-entries-note">Entries you logged from OpenFit {dayLabel}. Data from your watch or phone can't be edited here.</p>
                {entries === null ? (
                  <div className="log-entries-empty"><LoaderCircle className="spin" /></div>
                ) : entries.length === 0 && !entriesError ? (
                  <div className="log-entries-empty">Nothing logged from OpenFit {dayLabel}.</div>
                ) : (
                  <ul>
                    {entries.map((entry, index) => {
                      const { icon: Icon, title, detail } = describeEntry(entry, units)
                      const key = entry.id ?? `${entry.kind}-${entry.startMs}-${index}`
                      return (
                        <li key={key}>
                          <span className="log-entry-icon"><Icon /></span>
                          <span className="log-entry-copy"><strong>{title}</strong><small>{detail}</small></span>
                          {entry.id && confirmId === entry.id ? (
                            <span className="log-entry-actions">
                              <button type="button" onClick={() => setConfirmId(null)} disabled={busyId === entry.id}>Keep</button>
                              <button type="button" className="danger" onClick={() => void removeEntry(entry)} disabled={busyId === entry.id}>{busyId === entry.id ? 'Deleting' : 'Delete'}</button>
                            </span>
                          ) : entry.id ? (
                            <span className="log-entry-actions">
                              <button type="button" onClick={() => startEdit(entry)}>Edit</button>
                              <button type="button" className="danger" onClick={() => setConfirmId(entry.id)}>Delete</button>
                            </span>
                          ) : (
                            <span className="log-entry-actions"><small>Read only</small></span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
                {entriesError && <p className="log-error" role="alert">{entriesError}</p>}
              </div>
            )}

            {kind === 'weight' && (
              <div className="form-field">
                <Label htmlFor="log-weight">Weight ({units.weightUnit})</Label>
                <Input id="log-weight" inputMode="decimal" value={weight} onChange={(event) => setWeight(event.target.value)} autoFocus />
              </div>
            )}

            {kind === 'water' && (
              <div className="form-field">
                <Label htmlFor="log-water">Amount ({units.volumeUnit})</Label>
                <Input id="log-water" inputMode="numeric" value={water} onChange={(event) => setWater(event.target.value)} autoFocus />
                <div className="log-presets">
                  {WATER_PRESETS[units.system].map((amount) => (
                    <button key={amount} type="button" onClick={() => setWater(String(amount))}>{amount} {units.volumeUnit}</button>
                  ))}
                </div>
              </div>
            )}

            {kind === 'food' && (
              <>
                <div className="form-field">
                  <Label htmlFor="log-food">What did you eat?</Label>
                  <Input id="log-food" value={foodName} maxLength={80} onChange={(event) => setFoodName(event.target.value)} autoFocus />
                </div>
                <div className="log-row">
                  <div className="form-field">
                    <Label htmlFor="log-kcal">Calories (kcal)</Label>
                    <Input id="log-kcal" inputMode="numeric" value={kcal} onChange={(event) => setKcal(event.target.value)} />
                  </div>
                  <div className="form-field">
                    <Label htmlFor="log-meal">Meal</Label>
                    <select id="log-meal" className="log-select" value={meal} onChange={(event) => setMeal(event.target.value as MealKind)}>
                      {MEALS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                </div>
              </>
            )}

            {kind === 'workout' && (
              <>
                <div className="log-row">
                  <div className="form-field">
                    <Label htmlFor="log-workout">Type</Label>
                    <select id="log-workout" className="log-select" value={workout} onChange={(event) => setWorkout(event.target.value as WorkoutKind)}>
                      {WORKOUTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                  <div className="form-field">
                    <Label htmlFor="log-duration">Duration (min)</Label>
                    <Input id="log-duration" inputMode="numeric" value={duration} onChange={(event) => setDuration(event.target.value)} />
                  </div>
                </div>
                {workout === 'other' && (
                  <div className="form-field">
                    <Label htmlFor="log-workout-name">Name</Label>
                    <Input id="log-workout-name" value={workoutName} maxLength={60} onChange={(event) => setWorkoutName(event.target.value)} />
                  </div>
                )}
                <div className="log-row log-row-3">
                  <div className="form-field">
                    <Label htmlFor="log-distance">Distance ({units.distanceUnit})</Label>
                    <Input id="log-distance" inputMode="decimal" placeholder="Optional" value={distance} onChange={(event) => setDistance(event.target.value)} />
                  </div>
                  <div className="form-field">
                    <Label htmlFor="log-calories">Calories</Label>
                    <Input id="log-calories" inputMode="numeric" placeholder="Optional" value={calories} onChange={(event) => setCalories(event.target.value)} />
                  </div>
                  <div className="form-field">
                    <Label htmlFor="log-hr">Avg. bpm</Label>
                    <Input id="log-hr" inputMode="numeric" placeholder="Optional" value={heartRate} onChange={(event) => setHeartRate(event.target.value)} />
                  </div>
                </div>
              </>
            )}

            {kind !== 'entries' && (
            <div className="form-field">
              <Label htmlFor="log-when">{kind === 'workout' ? 'Start time' : 'When'}</Label>
              <Input id="log-when" type="datetime-local" value={when} max={toLocalInput(new Date())} onChange={(event) => setWhen(event.target.value)} />
            </div>
            )}

            {error && <p className="log-error" role="alert">{error}</p>}

            <DialogFooter className="settings-footer">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{kind === 'entries' ? 'Close' : 'Cancel'}</Button>
              {kind !== 'entries' && (
                <Button type="submit" disabled={saving}>{saving ? <LoaderCircle className="spin" /> : null} {editing ? 'Save changes' : 'Save to Google Health'}</Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
