import { parseArgs } from 'node:util'
import { getLayout } from '../shared/layouts'
import { encodeBinding, message } from '../shared/protocol'
import type { KnobPart } from '../shared/types'

export const usage = `Mini Key 8890 diagnostics

  npm run cli -- status
  npm run cli -- bind --layer 1 --key 1 --letter x [--gap-ms 0] [--write]
  npm run cli -- knob --layer 1 --knob 1 [--gap-ms 0] [--write]
  npm run cli -- led --mode 0 [--gap-ms 0] [--write]

Layer: 1–3. Key: firmware button ID 1–12. Letter: a–z, without modifiers.
Knob: 1–3. Left is volume down, right is volume up, press is mute.
LED modes 0–2 are experimental; their effects depend on the pad.
Without --write, the CLI prints the packets without opening the pad.`

type WriteOptions = { gap: number; write: boolean }
type Binding = { layer: number } & ({ kind: 'bind'; key: number; letter: string } | { kind: 'knob'; knob: number })
type WriteCommand = WriteOptions & (Binding | { kind: 'led'; mode: number })

const writeOptions = {
  'gap-ms': { type: 'string', default: '0' },
  write: { type: 'boolean', default: false }
} as const

function parseWriteOptions(values: { 'gap-ms': string; write: boolean }): WriteOptions {
  return { gap: integer(values['gap-ms'], '--gap-ms', 0, 250), write: values.write }
}

function integer(value: string | undefined, flag: string, min: number, max: number): number {
  const n = value && /^\d+$/.test(value) ? Number(value) : NaN
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${flag} must be an integer from ${min} to ${max}.`)
  return n
}

export function parseCommand(args: string[]): WriteCommand | { kind: 'help' } | { kind: 'status' } {
  if (args.length === 0 || (args.length === 1 && args[0] === '--help')) return { kind: 'help' }
  if (args.length === 1 && args[0] === 'status') return { kind: 'status' }
  if (args[0] === 'led') {
    const { values } = parseArgs({ args: args.slice(1), options: { ...writeOptions, mode: { type: 'string' } } })
    return { kind: 'led', ...parseWriteOptions(values), mode: integer(values.mode, '--mode', 0, 2) }
  }
  const layerOptions = { ...writeOptions, layer: { type: 'string' } } as const
  if (args[0] === 'knob') {
    const { values } = parseArgs({ args: args.slice(1), options: { ...layerOptions, knob: { type: 'string' } } })
    return { kind: 'knob', ...parseWriteOptions(values), layer: integer(values.layer, '--layer', 1, 3), knob: integer(values.knob, '--knob', 1, 3) }
  }
  if (args[0] !== 'bind') throw new Error('Expected status, bind, knob, or led. Use --help for usage.')
  const { values } = parseArgs({ args: args.slice(1), options: {
    ...layerOptions, key: { type: 'string' }, letter: { type: 'string' }
  } })
  if (!values.letter || !/^[a-z]$/i.test(values.letter)) throw new Error('--letter must be a single letter from a to z.')
  return {
    kind: 'bind',
    ...parseWriteOptions(values),
    layer: integer(values.layer, '--layer', 1, 3),
    key: integer(values.key, '--key', 1, 12),
    letter: values.letter.toLowerCase()
  }
}

const knobVolume: [KnobPart, number][] = [['ccw', 0xea], ['press', 0xe2], ['cw', 0xe9]]

export function commandReports(command: WriteCommand): Buffer[] {
  if (command.kind === 'led') {
    return [[0x03, 0xa1, 0x01], [0x03, 0xb0, 0x18, command.mode], [0x03, 0xaa, 0xa1]]
      .map((bytes) => Buffer.from(message(bytes)))
  }
  const layout = getLayout('12-3')
  const layer = command.layer - 1
  const reports = command.kind === 'knob'
    ? knobVolume.flatMap(([part, code]) => encodeBinding('8890', layout, layer,
      { kind: 'knob', index: command.knob - 1, part }, { type: 'media', code }))
    : encodeBinding('8890', layout, layer, { kind: 'key', index: command.key - 1 }, {
      type: 'keys', steps: [{ mods: 0, code: command.letter.charCodeAt(0) - 0x61 + 0x04 }]
    })
  return reports.map((bytes) => Buffer.from(bytes))
}
