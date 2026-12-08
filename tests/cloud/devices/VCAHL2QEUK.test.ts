import { describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/VCAHL2QEUK'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'VCAHL2QEUK'
const META: Metadata = { modelId: MODEL_ID, modelName: 'VCAHL2QEUK', swVersion: '0.0.0' }

// All fixtures are REAL frames captured from an HPWD116A (2026-12-07/08): enveloped EC status frames with the
// previous and the new 71-byte record. Record B byte rec[i] is frame[87 + i].
const REC_B = 87

// Standby, AI Wash: Medium soil, 40 °C, 1400 rpm, Rinse, no drying, 63 min. Appliance settings at their
// baseline: Sound Very High, Detergent Medium 45 mL, Softener Off 30 mL, Cycle Optimization on.
const STANDBY = buf(
    'aaff200a00a000120a000100ec008e0003030e09720300000000000000c000c00000007201000000000001050402002d1e000000020004180000000000000400000000000000000000000064000410000002000000060003030e097200000000000000003f003f0000007201000000000001050402002d1e0000000200041800000000000004000000000000000000000000640004100000000000000441e3bb',
)
// Each of these followed one appliance setting changed from the LG app, starting from STANDBY's settings
const SOUND_LOW = buf(
    'aaff200a00a00011fc000100ec008e0003030e097200000000000000003f003f0000007201000000000001050402002d1e000000020004180000000000000400000000000000000000000064000410000000000000040003030e097200000000000000003f003f0000007201000000000001050102002d1e000000020004180000000000000400000000000000000000000064000410000000000000047aa9bb',
) // rec[28] 04 -> 01
const CYCLE_OPT_OFF = buf(
    'aaff200a00a0001200000100ec008e0003030e097200000000000000003f003f0000007201000000000001050402002d1e000000020004180000000000000400000000000000000000000064000410000000000000040003030e097200000000000000003f003f0000007201000000000001050402002d1e000000020004100000000000000400000000000000000000000064000410000000000000041d36bb',
) // rec[39] 0x18 -> 0x10
const AUTO_DRUM_LIGHT_ON = buf(
    'aaff200a00a0001204000100ec008e0003030e097200000000000000003f003f0000007201000000000001050402002d1e000000020004180000000000000400000000000000000000000064000410000000000000040003030e097200000000000000003f003f0000007201000000000001050402002d1e0000000200041800000000000004000020000000000000000000640004100000000000000495cebb',
) // rec[49] 0x20
const AUTO_DRYING_ON = buf(
    'aaff200a00a0001208000100ec008e0003030e097200000000000000003f003f0000007201000000000001050402002d1e000000020004180000000000000400000000000000000000000064000410000000000000040003030e09720300000000000000c000c00000007201000000000001050402002d1e000000020004180000000000000400000000000000000000000064000410000002000000069ceebb',
) // rec[65] 0x02; AI Wash gets Cupboard drying, 63 -> 192 min
const SOFTENER_LESS = buf(
    'aaff200a00a000120c000100ec008e0003030e097200000000000000003f003f0000007201000000000001050402002d1e000000020004180000000000000400000000000000000000000064000410000000000000040003030e097200000000000000003f003f0000007201000000000001050402012d1e0000000200051800000000000004000000000000000000000000640004100000000000000456a8bb',
) // rec[30] 00 -> 01
// Standby, Cotton: Rinse+, 1400 rpm, Cupboard drying, Wrinkle Care, 428 min
const COTTON = buf(
    'aaff200a00a0000865000100ec008e0003030f092e030000000000f001ac01ac0000002e01000000000002040402002d1e000020020084180000000000000400010000000000000000000064000410000002000000040003030f092e0300000000000001ac01ac0000002e01000000000002040402002d1e00002002000418000000000000040000000000000000000000006400041000000200000004886fbb',
)
// The same with Delay End 240 min set from the LG app (rec[10..11], rec[38] 0x80, rec[48] = 1)
const COTTON_DELAY = buf(
    'aaff200a00a0000863000100ec008e0003030f092e0300000000000001ac01ac0000002e01000000000002040402002d1e000020020004180000000000000400000000000000000000000064000410000002000000040003030f092e030000000000f001ac01ac0000002e01000000000002040402002d1e00002002008418000000000000040001000000000000000000006400041000000200000004a8b9bb',
)
// Tub Clean selected in Standby
const TUB_CLEAN = buf(
    'aaff200a00a0000903000100ec008e0003030e092e00000000000000010401040000002e01000000000001040402002d1e000000020004180000000000000400000000000000000000000064000410000000000000040003050e0c550c000000000000008600860000005501000000000001040402002d1e00000002000418000000000000040000000000000000000000006400041000000200000004ac11bb',
)
// Towels, running: Drying, 121 of 213 min left, 483 Wh
const DRYING = buf(
    'aaff200a00a0000c61000100ec008e00000000005403000000000000007a00d501d700540f0e0001000001040402002d1e0000001001041800000000000004000000000000000000000000640004100000020000000400000000005403000000000000007900d501e300540f0e0001000001040402002d1e00000010010418000000000000040000000000000000000000006400041000000200000004d3ddbb',
)
// Powered off after Standby: record B status 0, the course kept as a frozen copy
const OFF = buf(
    'aaff200a00a00011b7000100ec008e0003030e097200000000000000003f003f0000007201000000000001050402002d1e0000000200041800000000000004000000000000000000000000640004100000000000000400000000007200000000000000003f003f0000007200010009000001050402002d1e00000000000418000000000000040000000000000000000000006400041000000000000004a2b2bb',
)

// Door snapshots (2026-12-08, the door opened and closed by hand): byte 18 is 0x01 open, 0x02 closed. The frame
// sent at power-on has payload id 0x11 and 0x05 in that position; it is not a door frame.
const DOOR_OPEN = buf(
    'aaff200a004100124a000201030006100e0602100101050025564341484c325145554b000000000000000000000102cc24990001070000000000000000007f46bb',
)
const DOOR_CLOSED = buf(
    'aaff200a0041001249000201030006100e0602100201050025564341484c325145554b000000000000000000000102cd24990001070000000000000000003e66bb',
)
const POWER_ON_SNAPSHOT = buf(
    'aaff200a0041001244000201030006110e0602110501050025564341484c325145554b000000000000000000000102cc2499000107000000000000000000298cbb',
)

function patchRec(frame: Buffer, i: number, value: number): Buffer {
    const f = Buffer.from(frame)
    f[REC_B + i] = value
    return f
}

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

// the inner bytes (without AA [len] and [checksum] BB) of each packet sent
const sentInner = (thinq: MockThinq2Device) => thinq.outbox.map((p) => hex(p.subarray(2, -2)))

describe(MODEL_ID, () => {
    test('standby record decodes the course settings and times', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', STANDBY)
        const p = ha.devices[DEVICE_ID].properties
        assert.equal(p.power, 'ON')
        assert.equal(p.status, 'Standby')
        assert.equal(p.course, 'AI Wash')
        assert.equal(p.soil, 'Medium')
        assert.equal(p.temp, '40 °C')
        assert.equal(p.spin, '1400 rpm')
        assert.equal(p.rinse, 'Rinse')
        assert.equal(p.drying_mode, 'No')
        assert.equal(p.remaining_time, 63)
        assert.equal(p.initial_time, 63)
        assert.equal(p.delay_end, 0)
        assert.equal(p.energy_saving, 'OFF')
    })

    test('standby record decodes the appliance settings', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', STANDBY)
        const p = ha.devices[DEVICE_ID].properties
        assert.equal(p.sound, 'Very High')
        assert.equal(p.detergent_amount, 'Medium')
        assert.equal(p.softener_amount, 'Off')
        assert.equal(p.detergent_dose, 45)
        assert.equal(p.softener_dose, 30)
        assert.equal(p.cycle_optimization, 'ON')
        assert.equal(p.auto_drum_light, 'OFF')
        assert.equal(p.auto_drying, 'OFF')
        assert.equal(p.dispenser_2, 'Softener')
    })

    test('each changed appliance setting reads back from its own byte', () => {
        const { ha, thinq } = makeDevice()
        const p = ha.devices[DEVICE_ID].properties
        thinq.emit('data', SOUND_LOW)
        assert.equal(p.sound, 'Low')
        thinq.emit('data', CYCLE_OPT_OFF)
        assert.equal(p.cycle_optimization, 'OFF')
        thinq.emit('data', AUTO_DRUM_LIGHT_ON)
        assert.equal(p.auto_drum_light, 'ON')
        thinq.emit('data', SOFTENER_LESS)
        assert.equal(p.softener_amount, 'Less')
        thinq.emit('data', AUTO_DRYING_ON)
        assert.equal(p.auto_drying, 'ON')
        assert.equal(p.drying_mode, 'Cupboard')
        assert.equal(p.initial_time, 192)
    })

    test('running record decodes status, 16-bit times and energy', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', DRYING)
        const p = ha.devices[DEVICE_ID].properties
        assert.equal(p.power, 'ON')
        assert.equal(p.status, 'Drying')
        assert.equal(p.course, 'Towels')
        assert.equal(p.remaining_time, 121)
        assert.equal(p.initial_time, 213)
        assert.equal(p.energy, 483)
    })

    test('a record with status 0 is powered off and clears the countdown', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', STANDBY)
        thinq.emit('data', OFF)
        const p = ha.devices[DEVICE_ID].properties
        assert.equal(p.power, 'OFF')
        assert.equal(p.status, 'Off')
        assert.equal(p.remaining_time, 0)
        assert.equal(p.initial_time, 0)
        assert.equal(p.temp_available, 'OFF')
    })

    test('Delay End decodes from rec[10..11]', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', COTTON_DELAY)
        assert.equal(ha.devices[DEVICE_ID].properties.delay_end, 240)
    })

    test('the course narrows the select options and switches', () => {
        const { ha, thinq } = makeDevice()
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        const p = ha.devices[DEVICE_ID].properties
        thinq.emit('data', STANDBY)
        assert.deepEqual(components.soil.options, ['Medium'])
        assert.deepEqual(components.drying_mode.options, ['No', 'Cupboard'])
        assert.equal(p.turbo_wash_available, 'OFF')
        assert.equal(p.energy_saving_available, 'OFF')
        thinq.emit('data', COTTON)
        assert.deepEqual(components.soil.options, ['Light', 'Medium', 'Heavy'])
        assert.equal(p.turbo_wash_available, 'ON')
        assert.equal(p.energy_saving_available, 'ON')
        thinq.emit('data', TUB_CLEAN)
        assert.equal(p.spin_available, 'OFF')
        assert.equal(p.delay_end_available, 'OFF')
    })

    test('appliance settings send the captured plain e5 commands', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', STANDBY)
        thinq.resetRecorder()
        dev.setProperty('sound', 'Low')
        dev.setProperty('detergent_amount', 'Medium')
        dev.setProperty('cycle_optimization', 'OFF')
        dev.setProperty('detergent_dose', '48')
        dev.setProperty('dispenser_2', 'Link Detergents')
        // the first three are the exact frames the LG app sent
        assert.deepEqual(
            thinq.outbox.slice(0, 3).map((p) => hex(p)),
            ['AA0DF0E5000201FF011301F6BB', 'AA0DF0E5000201FF012702EDBB', 'AA0DF0E5000201FF014C008EBB'],
        )
        assert.deepEqual(sentInner(thinq).slice(3), ['F0E5000201FF012930', 'F0E5000201FF012B01'])
    })

    test('invalid appliance setting values are not sent', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', STANDBY)
        thinq.resetRecorder()
        dev.setProperty('detergent_dose', '121')
        dev.setProperty('detergent_dose', '8')
        dev.setProperty('sound', 'Loud')
        assert.deepEqual(thinq.outbox, [])
    })

    test('Auto on drying sends the captured envelope, CRC included', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', STANDBY)
        thinq.resetRecorder()
        ;(dev as unknown as { envelopeSeq: number }).envelopeSeq = 0x2171
        dev.setProperty('auto_drying', 'ON')
        ;(dev as unknown as { envelopeSeq: number }).envelopeSeq = 0x3347
        dev.setProperty('auto_drying', 'OFF')
        assert.deepEqual(
            thinq.outbox.map((p) => hex(p)),
            [
                'AAFFF00B001B002171000101E50009000201FF01017A00014FDABB',
                'AAFFF00B001B003347000101E50009000201FF01017A0000C59BBB',
            ],
        )
    })

    test('nothing is sent while the machine is off', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', OFF)
        thinq.resetRecorder()
        dev.setProperty('sound', 'Low')
        dev.setProperty('spin', '800 rpm')
        dev.setProperty('course', 'Cotton')
        assert.deepEqual(thinq.outbox, [])
    })

    test('course settings are only sent in Standby, and only values the course allows', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', DRYING)
        thinq.resetRecorder()
        dev.setProperty('spin', '800 rpm')
        assert.deepEqual(thinq.outbox, [], 'not during a cycle')
        thinq.emit('data', STANDBY)
        thinq.resetRecorder()
        dev.setProperty('soil', 'Heavy') // AI Wash only has Medium
        dev.setProperty('turbo_wash', 'ON') // not on AI Wash
        assert.deepEqual(thinq.outbox, [])
    })

    test('a course change sends the course field', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', STANDBY)
        thinq.resetRecorder()
        dev.setProperty('course', 'Cotton')
        assert.deepEqual(sentInner(thinq), ['F0E5000201FF010A2E'])
    })

    test('a setting change sends all ten settings, keeping an app-set Delay End', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', COTTON_DELAY)
        thinq.resetRecorder()
        dev.setProperty('spin', '1000 rpm')
        // soil 03, rinse Rinse+ (0f), spin 06, temp 03, dry 03, steam/TurboWash/Pre Wash 0, Wrinkle Care 1,
        // Delay End 240 (00f0) and the delay flag 5b 01
        assert.deepEqual(sentInner(thinq), ['F0E5000201FF0B1E03200F21061F0322033E00350034000F017F00F05B01'])
    })

    test('Delay End is set and cleared', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', COTTON)
        thinq.resetRecorder()
        dev.setProperty('delay_end', '210')
        dev.setProperty('delay_end', '60') // below the 3 h minimum
        thinq.emit('data', COTTON_DELAY)
        dev.setProperty('delay_end', '0')
        const settings = '1E03200F21091F0322033E00350034000F01'
        assert.deepEqual(sentInner(thinq), [`F0E5000201FF0B${settings}7F00D25B01`, `F0E5000201FF0A${settings}7F0000`])
    })

    test('Wrinkle Care on raises a low spin to 800 rpm', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', patchRec(patchRec(patchRec(COTTON, 3, 0x01), 5, 0x00), 35, 0x00)) // 400 rpm, no drying, Wrinkle Care off
        thinq.resetRecorder()
        dev.setProperty('wrinkle_care', 'ON')
        assert.deepEqual(sentInner(thinq), ['F0E5000201FF0A1E03200F21041F0322003E00350034000F017F0000'])
    })

    test('spin "No" turns TurboWash off', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', patchRec(patchRec(COTTON, 33, 0x20), 35, 0x00)) // TurboWash on, Wrinkle Care off
        thinq.resetRecorder()
        dev.setProperty('spin', 'No')
        assert.deepEqual(sentInner(thinq), ['F0E5000201FF0A1E03200F210C1F0322033E00350034000F007F0000'])
    })

    test('a switch on in a combination the rules exclude stays available, to switch it off', () => {
        const { ha, thinq } = makeDevice()
        const p = ha.devices[DEVICE_ID].properties
        thinq.emit('data', COTTON) // Wrinkle Care on with Cupboard drying
        assert.equal(p.wrinkle_care, 'ON')
        assert.equal(p.wrinkle_care_available, 'ON')
        thinq.emit('data', patchRec(COTTON, 35, 0x00)) // off: with drying set it cannot be turned on
        assert.equal(p.wrinkle_care_available, 'OFF')
    })

    test('a Delay End without the 0x80 flag counts as not set', () => {
        const { ha, thinq, dev } = makeDevice()
        thinq.emit('data', patchRec(COTTON_DELAY, 38, 0x04)) // minutes and rec[48] still there, flag cleared
        assert.equal(ha.devices[DEVICE_ID].properties.delay_end, 0)
        thinq.resetRecorder()
        dev.setProperty('spin', '1000 rpm')
        assert.deepEqual(sentInner(thinq), ['F0E5000201FF0A1E03200F21061F0322033E00350034000F017F0000'])
    })

    test('a tank-low warning is raised at once and cleared only once it has held for 5 s', () => {
        mock.timers.enable({ apis: ['setTimeout'] })
        try {
            const { ha, thinq } = makeDevice()
            const p = ha.devices[DEVICE_ID].properties
            thinq.emit('data', STANDBY) // rec[38] 0x04: drawer closed, no tank low
            assert.equal(p.dispenser_drawer, 'OFF')
            mock.timers.tick(5000)
            assert.equal(p.detergent_low, 'OFF')
            assert.equal(p.softener_low, 'OFF')
            thinq.emit('data', SOFTENER_LESS) // rec[38] 0x05: the softener in use, and low
            assert.equal(p.softener_low, 'ON')
            thinq.emit('data', STANDBY)
            mock.timers.tick(4999)
            assert.equal(p.softener_low, 'ON')
            mock.timers.tick(1)
            assert.equal(p.softener_low, 'OFF')
            assert.equal(p.detergent_low, 'OFF')
        } finally {
            mock.timers.reset()
        }
    })

    test('door snapshots decode open and closed; the power-on snapshot is ignored', () => {
        const { ha, thinq } = makeDevice()
        const p = ha.devices[DEVICE_ID].properties
        thinq.emit('data', DOOR_CLOSED)
        assert.equal(p.door, 'OFF')
        thinq.emit('data', DOOR_OPEN)
        assert.equal(p.door, 'ON')
        thinq.emit('data', POWER_ON_SNAPSHOT)
        assert.equal(p.door, 'ON')
        thinq.emit('data', DOOR_CLOSED)
        assert.equal(p.door, 'OFF')
    })
})
