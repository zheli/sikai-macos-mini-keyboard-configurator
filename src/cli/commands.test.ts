import { describe, expect, it } from 'vitest'
import { commandReports, parseCommand } from './commands'

const bind = ['bind', '--layer', '2', '--key', '3', '--letter', 'X']
const knob = ['knob', '--layer', '1', '--knob', '1']

describe('8890 diagnostic CLI', () => {
  it('previews by default and requires an explicit write flag', () => {
    expect(parseCommand(bind)).toEqual({ kind: 'bind', layer: 2, key: 3, letter: 'x', gap: 0, write: false })
    expect(parseCommand([...bind, '--write', '--gap-ms', '4'])).toMatchObject({ write: true, gap: 4 })
  })

  it.each([
    [...bind, '--layer', '0'],
    [...bind, '--key', '13'],
    [...bind, '--letter', 'cmd+x'],
    [...bind, '--gap-ms', '251'],
    [...knob, '--knob', '4'],
    [...knob, '--key', '1'],
    ['led', '--mode', '3'],
    ['led', '--mode', '0', '--layer', '1'],
    ['status', '--write']
  ])('rejects invalid arguments: %j', (...args) => {
    expect(() => parseCommand(args)).toThrow()
  })

  it('encodes the selected layer, button and unmodified letter in 64-byte reports', () => {
    const command = parseCommand(bind)
    if (command.kind !== 'bind') throw new Error('Expected bind command')
    const reports = commandReports(command)
    expect(reports.map((p) => p.length)).toEqual([64, 64, 64, 64])
    expect(reports.map((p) => p.subarray(0, 7).toString('hex'))).toEqual([
      '03fe0201010000', '03032101000000', '0303210101001b', '03aaaa00000000'
    ])
  })

  it('encodes only the three volume bindings for the selected knob', () => {
    const command = parseCommand(knob)
    expect(command).toEqual({ kind: 'knob', layer: 1, knob: 1, gap: 0, write: false })
    expect(parseCommand([...knob, '--write'])).toMatchObject({ write: true })
    if (command.kind !== 'knob') throw new Error('Expected knob command')
    const reports = commandReports(command)
    expect(reports.map((p) => p.length)).toEqual(Array(9).fill(64))
    expect(reports.map((p) => p.subarray(0, 5).toString('hex'))).toEqual([
      '03fe010101', '030d12ea00', '03aaaa0000',
      '03fe010101', '030e12e200', '03aaaa0000',
      '03fe010101', '030f12e900', '03aaaa0000'
    ])
  })

  it.each([0, 1, 2])('previews the 8890 LED sequence for mode %i', (mode) => {
    const args = ['led', '--mode', String(mode)]
    const command = parseCommand(args)
    expect(command).toEqual({ kind: 'led', mode, gap: 0, write: false })
    expect(parseCommand([...args, '--write'])).toMatchObject({ write: true })
    if (command.kind !== 'led') throw new Error('Expected led command')
    const reports = commandReports(command)
    expect(reports.map((p) => p.length)).toEqual([64, 64, 64])
    expect(reports.map((p) => p.subarray(0, 4).toString('hex'))).toEqual(['03a10100', `03b0180${mode}`, '03aaa100'])
  })
})
