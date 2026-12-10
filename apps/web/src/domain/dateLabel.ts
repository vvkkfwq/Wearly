const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const
const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const

export function formatEditorialDate(date: Date = new Date()): string {
  return `${MONTHS[date.getMonth()]} ${date.getDate()} · ${WEEKDAYS[date.getDay()]}`
}
