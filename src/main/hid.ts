import HID from 'node-hid'
import { FAMILY_VENDOR_IDS, REPORT_SIZE, protocolFor } from '../shared/protocol'
import type { Protocol } from '../shared/types'
import { findUsb8890, USB_8890, writeUsb8890Messages, type Usb8890 } from './usb8890'

export type DeviceStatus =
  | { state: 'connected'; vendorId: number; productId: number; protocol: Protocol }
  | { state: 'unsupported'; vendorId: number; productId: number; message: string }
  | { state: 'missing' }

/** Vendor-defined usage pages (0xFF00–0xFFFF) carry the configuration channel. */
const isVendorPage = (d: HID.Device) => (d.usagePage ?? 0) >= 0xff00

const hex = (n: number) => n.toString(16).padStart(4, '0')

type Connected = Extract<DeviceStatus, { state: 'connected' }>
type Transport = { path: string } | { usb: Usb8890 }
type Detection = (Connected & { transport: Transport }) | Exclude<DeviceStatus, Connected>

function findConfigInterface(): Detection {
  if (process.platform === 'darwin') {
    const usb = findUsb8890()
    if (usb) return { state: 'connected', ...USB_8890, protocol: '8890', transport: { usb } }
  }
  const family = HID.devices().filter((d) => FAMILY_VENDOR_IDS.includes(d.vendorId))
  if (family.length === 0) return { state: 'missing' }

  for (const d of family) {
    const protocol = protocolFor(d.vendorId, d.productId)
    if (!protocol) continue
    const iface = family.find((x) => x.vendorId === d.vendorId && x.productId === d.productId && isVendorPage(x))
    if (!iface?.path) continue
    return { state: 'connected', vendorId: d.vendorId, productId: d.productId, protocol, transport: { path: iface.path } }
  }

  const known = family.find((d) => protocolFor(d.vendorId, d.productId))
  const { vendorId, productId } = known ?? family[0]
  const id = `${hex(vendorId)}:${hex(productId)}`
  return {
    state: 'unsupported', vendorId, productId,
    message: known
      ? `Found ${id} but not its configuration interface. Is it connected by USB cable?`
      : `Keyboard ${id} isn't supported yet.`
  }
}

export function deviceStatus(): DeviceStatus {
  const result = findConfigInterface()
  if (result.state !== 'connected') return result
  const { state, vendorId, productId, protocol } = result
  return { state, vendorId, productId, protocol }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function writeMessages(
  encode: (protocol: Protocol) => Uint8Array[],
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  const device = findConfigInterface()
  if (device.state !== 'connected') {
    throw new Error(device.state === 'unsupported' ? device.message : 'Keyboard not connected. Plug it in with a USB cable.')
  }
  const messages = encode(device.protocol)
  function reportProgress(index: number) {
    if (index % 8 === 0 || index === messages.length - 1) onProgress?.(index + 1, messages.length)
  }
  if ('usb' in device.transport) {
    await writeUsb8890Messages(device.transport.usb, messages, { onSent: (_packet, index) => reportProgress(index) })
    return
  }
  const hid = await HID.HIDAsync.open(device.transport.path)
  try {
    for (const [index, report] of messages.entries()) {
      // HIDAPI needs a separate report-ID byte, so this path sends one extra byte.
      const buf = Buffer.alloc(REPORT_SIZE + 1)
      buf.set(report)
      await hid.write(buf)
      await sleep(4)
      reportProgress(index)
    }
  } finally {
    await hid.close()
  }
}
