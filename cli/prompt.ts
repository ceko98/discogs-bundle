import { createInterface } from 'node:readline/promises'

/**
 * Terminal prompts.
 *
 * Only used for first-run setup, and only when there is a real terminal to ask
 * on: a prompt that appears in a log file or a launchd job is a hang, not a
 * question, so callers check `isInteractive()` and fail with the
 * environment-variable alternative instead.
 */

export function isInteractive(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY)
}

export async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return (await rl.question(question)).trim()
  } finally {
    rl.close()
  }
}

/**
 * Like `ask`, but nothing appears on screen while typing — a token pasted into a
 * terminal otherwise stays in the scrollback for the rest of the day.
 */
export async function askSecret(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const output = process.stdout

  // readline echoes what is typed by writing to stdout, so muting the echo means
  // intercepting that write for the duration of the answer.
  const originalWrite = output.write.bind(output)
  let muted = false
  const patched = (chunk: unknown, ...rest: unknown[]): boolean => {
    if (muted) return true
    return (originalWrite as (...args: unknown[]) => boolean)(chunk, ...rest)
  }

  try {
    const pending = rl.question(question)
    muted = true
    Object.defineProperty(output, 'write', { value: patched, configurable: true })
    const answer = await pending
    return answer.trim()
  } finally {
    muted = false
    Object.defineProperty(output, 'write', { value: originalWrite, configurable: true })
    output.write('\n')
    rl.close()
  }
}
