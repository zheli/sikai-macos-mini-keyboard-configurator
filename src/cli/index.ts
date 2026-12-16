import { REPORT_SIZE } from '../shared/protocol'
import { commandReports, parseCommand, usage } from './commands'

function printReport(label: string, report: Buffer) {
  console.log(`${label} (${report.length} bytes): ${report.toString('hex').match(/../g)?.join(' ')}`)
}

async function main(args: string[]) {
  const command = parseCommand(args)
  if (command.kind === 'help') {
    console.log(usage)
    return
  }
  const change = command.kind === 'status' ? ''
    : command.kind === 'led' ? `experimental LED mode ${command.mode}`
    : command.kind === 'knob' ? `layer ${command.layer}, knob ${command.knob} → volume down / mute / volume up`
    : `layer ${command.layer}, key ${command.key} → ${command.letter}`
  if (command.kind !== 'status' && !command.write) {
    console.log(`Dry run: ${change}, ${command.gap} ms between packets.`)
    printReport('INIT', Buffer.alloc(REPORT_SIZE))
    commandReports(command).forEach((report, index) => printReport(`Packet ${index + 1}`, report))
    return
  }

  const { listUsb8890, writeUsb8890Messages } = await import('../main/usb8890')
  const devices = [...listUsb8890()]
  if (devices.length === 0) throw new Error('No 1189:8890 pad with its USB configuration endpoint found.')
  for (const { device, interfaceNumber } of devices) {
    const revision = device.deviceDescriptor.bcdDevice.toString(16).padStart(4, '0')
    console.log(`1189:8890 rev 0x${revision}, bus ${device.busNumber}, address ${device.deviceAddress}, interface ${interfaceNumber}, interrupt OUT 0x02`)
  }
  if (command.kind === 'status') return
  if (devices.length !== 1) throw new Error('More than one pad found. Leave only the pad you want to configure plugged in.')
  console.log(`Writing ${change}.`)
  await writeUsb8890Messages(devices[0], commandReports(command), {
    gapMs: command.gap,
    onSent: (packet, index) => {
      if (index === 0) printReport('Sent INIT', Buffer.alloc(REPORT_SIZE))
      printReport(`Sent packet ${index + 1}`, packet)
    }
  })
  console.log(command.kind === 'led'
    ? 'USB transfers completed. Check the lights; the pad does not report its active LED mode.'
    : 'USB transfers completed. Test the binding on the selected layer; USB success does not confirm that the pad applied it.')
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
