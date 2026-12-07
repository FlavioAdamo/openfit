import {
  ActivityIcon,
  BasketballIcon,
  BikeIcon,
  FootballIcon,
  GolfIcon,
  HikeIcon,
  MartialArtsIcon,
  RowIcon,
  SkiIcon,
  SoccerIcon,
  StairsIcon,
  StepsIcon,
  StrengthIcon,
  SwimIcon,
  TennisIcon,
  WorkoutIcon,
  YogaIcon,
  type AppIcon,
} from './icons'

// First match wins, so list specific sports before broad words like "walk".
const RULES: Array<[RegExp, AppIcon]> = [
  [/swim|\bpool\b/, SwimIcon],
  [/bik|cycl|spin(ning)?\b/, BikeIcon],
  [/hik|trek/, HikeIcon],
  [/yoga|pilates|stretch|meditat|tai chi|mobility/, YogaIcon],
  [/strength|weight|lift|resist|full-body|gym|crossfit|hiit|circuit|bootcamp|core\b|calisthenic/, StrengthIcon],
  [/tennis|pickleball|badminton|squash|racquet|racket|table tennis/, TennisIcon],
  [/soccer/, SoccerIcon],
  [/football/, FootballIcon],
  [/basketball/, BasketballIcon],
  [/\brow(ing)?\b/, RowIcon],
  [/golf/, GolfIcon],
  [/\bski|snowboard/, SkiIcon],
  [/box|kickbox|martial|karate|judo|mma|taekwondo|wrestl/, MartialArtsIcon],
  [/stair|climb/, StairsIcon],
  [/run|jog|sprint|treadmill/, ActivityIcon],
  [/walk/, StepsIcon],
]

export function activityIconFor(name: string | null | undefined): AppIcon {
  const label = (name ?? '').toLowerCase()
  for (const [pattern, icon] of RULES) {
    if (pattern.test(label)) return icon
  }
  return WorkoutIcon
}
