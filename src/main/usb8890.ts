import { setTimeout } from 'node:timers/promises'
import { getDeviceList, usb, type Device, type OutEndpoint } from 'usb'
import { REPORT_SIZE } from '../shared/protocol'

export const USB_8890 = { vendorId: 0x1189, productId: 0x8890 } as const
const CONFIG_ENDPOINT = 0x02

export interface Usb8890 {
  device: Device
  interfaceNumber: number
}

export function* listUsb8890(): Generator<Usb8890> {
  for (const device of getDeviceList()) {
    const { idVendor, idProduct } = device.deviceDescriptor
    if (idVendor !== USB_8890.vendorId || idProduct !== USB_8890.productId) continue
    for (const iface of device.configDescriptor?.interfaces.flat() ?? []) {
      if (iface.bAlternateSetting !== 0) continue
      const endpoint = iface.endpoints.find((ep) => ep.bEndpointAddress === CONFIG_ENDPOINT &&
        (ep.bmAttributes & 0x03) === usb.LIBUSB_TRANSFER_TYPE_INTERRUPT && ep.wMaxPacketSize === REPORT_SIZE)
      if (endpoint) {
        yield { device, interfaceNumber: iface.bInterfaceNumber }
        break
      }
    }
  }
}

export function findUsb8890(): Usb8890 | undefined {
  return listUsb8890().next().value
}

export async function writeUsb8890Messages(
  { device, interfaceNumber }: Usb8890,
  reports: Uint8Array[],
  { gapMs = 0, onSent }: { gapMs?: number; onSent?: (packet: Buffer, index: number) => void } = {}
): Promise<void> {
  device.open()
  try {
    const iface = device.interface(interfaceNumber)
    iface.claim()
    try {
      const endpoint = iface.endpoint(CONFIG_ENDPOINT) as OutEndpoint | undefined
      if (!endpoint) throw new Error('The 8890 configuration endpoint disappeared.')
      endpoint.timeout = 100
      const write = (buf: Buffer) => new Promise<void>((resolve, reject) => {
        endpoint.transfer(buf, (error, written) => {
          if (error) reject(error)
          else if (written !== buf.length) reject(new Error('Incomplete USB write to keyboard.'))
          else resolve()
        })
      })
      // The reference tool initializes this endpoint before it sends any bindings.
      await write(Buffer.alloc(REPORT_SIZE))
      for (const [index, report] of reports.entries()) {
        if (index && gapMs) await setTimeout(gapMs)
        const packet = Buffer.from(report)
        await write(packet)
        onSent?.(packet, index)
      }
    } finally {
      await new Promise<void>((resolve, reject) => iface.release((err) => err ? reject(err) : resolve()))
    }
  } finally {
    device.close()
  }
}
