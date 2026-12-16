import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDeviceList } from 'usb'
import { findUsb8890, writeUsb8890Messages } from './usb8890'

vi.mock('usb', () => ({ getDeviceList: vi.fn(), usb: { LIBUSB_TRANSFER_TYPE_INTERRUPT: 3 } }))

function mockKeyboard(product = 0x8890, endpoint = { bEndpointAddress: 2, bmAttributes: 3, wMaxPacketSize: 64 }) {
  const transfer = vi.fn((buffer: Buffer, done: (error: Error | undefined, written: number) => void) => done(undefined, buffer.length))
  const claim = vi.fn()
  const release = vi.fn((done: () => void) => done())
  const iface = { claim, release, endpoint: vi.fn(() => ({ transfer })) }
  const device = {
    deviceDescriptor: { idVendor: 0x1189, idProduct: product },
    configDescriptor: { interfaces: [
      [{ bAlternateSetting: 0, bInterfaceNumber: 0, endpoints: [{ ...endpoint, bEndpointAddress: 0x82 }] }],
      [{ bAlternateSetting: 0, bInterfaceNumber: 1, endpoints: [endpoint] }]
    ] },
    open: vi.fn(),
    interface: vi.fn(() => iface),
    close: vi.fn()
  }
  vi.mocked(getDeviceList).mockReturnValue([device] as unknown as ReturnType<typeof getDeviceList>)
  return { device, iface, transfer }
}

describe('8890 USB transport', () => {
  beforeEach(() => vi.resetAllMocks())

  it('finds the configuration interface and ignores interrupt IN endpoints', () => {
    const { device } = mockKeyboard()
    expect(findUsb8890()).toEqual({ device, interfaceNumber: 1 })
  })

  it('rejects other device IDs and mismatched endpoint descriptors', () => {
    mockKeyboard(0x8840)
    expect(findUsb8890()).toBeUndefined()
    mockKeyboard(0x8890, { bEndpointAddress: 2, bmAttributes: 2, wMaxPacketSize: 64 })
    expect(findUsb8890()).toBeUndefined()
    mockKeyboard(0x8890, { bEndpointAddress: 2, bmAttributes: 3, wMaxPacketSize: 65 })
    expect(findUsb8890()).toBeUndefined()
  })

  it('initializes the endpoint before sending ordered 64-byte binding reports', async () => {
    const { device, iface, transfer } = mockKeyboard()
    const start = Buffer.alloc(64)
    const finish = Buffer.alloc(64)
    start.set([0x03, 0xfe, 0x01, 0x01, 0x01])
    finish.set([0x03, 0xaa, 0xaa])
    const onSent = vi.fn()
    await writeUsb8890Messages(findUsb8890()!, [start, finish], { onSent })
    expect(device.interface).toHaveBeenCalledWith(1)
    expect(iface.endpoint).toHaveBeenCalledWith(2)
    expect(transfer.mock.calls.map(([buffer]) => buffer)).toEqual([Buffer.alloc(64), start, finish])
    expect(onSent.mock.calls).toEqual([[start, 0], [finish, 1]])
    expect(iface.release).toHaveBeenCalledOnce()
    expect(device.close).toHaveBeenCalledOnce()
  })

  it('releases the interface after a short USB write', async () => {
    const { device, iface, transfer } = mockKeyboard()
    transfer.mockImplementationOnce((_buffer, done) => done(undefined, 63))
    const onSent = vi.fn()
    await expect(writeUsb8890Messages(findUsb8890()!, [Buffer.alloc(64)], { onSent })).rejects.toThrow('Incomplete USB write')
    expect(onSent).not.toHaveBeenCalled()
    expect(transfer).toHaveBeenCalledOnce()
    expect(iface.release).toHaveBeenCalledOnce()
    expect(device.close).toHaveBeenCalledOnce()
  })
})
