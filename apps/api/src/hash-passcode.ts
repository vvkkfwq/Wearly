import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { hashPasscode, MAX_PASSCODE_LENGTH, MIN_PASSCODE_LENGTH } from './auth.ts'

async function main() {
  const rl = createInterface({ input: stdin, output: stdout })
  try {
    const raw = await rl.question('Passcode: ')
    const passcode = raw.trim()
    const length = [...passcode].length
    if (length < MIN_PASSCODE_LENGTH || length > MAX_PASSCODE_LENGTH) {
      console.error(`Passcode must be between ${MIN_PASSCODE_LENGTH} and ${MAX_PASSCODE_LENGTH} characters.`)
      process.exitCode = 1
      return
    }
    console.log(`WEARLY_PASSCODE_HASH='${hashPasscode(passcode)}'`)
  } finally {
    rl.close()
  }
}

void main()
