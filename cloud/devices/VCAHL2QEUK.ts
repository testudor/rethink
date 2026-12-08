import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection, type DeviceDiscovery } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'
import crc16 from '@/util/crc16'
import { SETTINGS, courseAvailability, type CurrentSettings, type Setting } from './VCAHL2QEUK_availability'

// LG HPWD116A (X-Serie) heat-pump washer-dryer — modelId "VCAHL2QEUK" (modelJSON: "VX HP WD X950").
// Same enveloped status format as VCDWL2QEUK (20 0a ... eb/ec [records]), but each status record is 71
// bytes instead of 64. Field positions inside the record match VCDWL2QEUK, except that the remaining
// and initial times are 16-bit here (AI Wash+Dry reports 260 min).
//
// Enum values are LG's own indices from this model's modelJSON (MonitoringValue.*.valueMapping[].index);
// the captured bytes match them directly (no +1 shift as on VCDWL2QEUK). Labels are the texts the
// appliance's own display shows for each setting (speeds and temperatures in the "400 rpm" / "20 °C" format
// used by the other washers); values not yet seen on the display keep a provisional
// label derived from the modelJSON name (marked below). 0 ("nothing selected", e.g. no temperature
// after the wash phase) has no display text and is left unmapped.
const STATUS_RECORD_LEN = 71

// rec = record.subarray(1), as in VCDWL2QEUK
const SOIL_OFFSET = 0
const TEMP_OFFSET = 1
const SPIN_OFFSET = 3
const COURSE_OFFSET = 4
const DRY_LEVEL_OFFSET = 5
const DELAY_END_OFFSET = 10 // uint16 BE, minutes (display: "Delay End" 3hr = 180, 3hr 30min = 210)
const REMAINING_OFFSET = 12 // uint16 BE, minutes
const INITIAL_OFFSET = 14 // uint16 BE, minutes
const ENERGY_OFFSET = 16 // uint16 BE, Wh, starts from 0 at the beginning of a cycle (30 Wh = LG app's "Cycles Used")
const STATUS_OFFSET = 20
const RINSE_OFFSET = 26
const RINSE_SETTING_OFFSET = 2 // the rinse in RINSE_SETTINGS' codes, until the spin phase
// cycles since the last Tub Clean (TCLCount); +1 at the end of each cycle (Quick Tub Rinse included), as
// the LG app's Tub Clean Coach
const TUB_CLEAN_OFFSET = 27

// Advanced settings > Sound, stepped from Very High down to Off on the display
const SOUND_OFFSET = 28
const SOUND_LEVELS = Enum.of({
    Off: 0,
    Low: 1,
    Medium: 2,
    High: 3,
    'Very High': 4,
})

// Settings menu > Detergent amount / Softener amount (ezDispense auto-dosing), each stepped through all six
// values on the display. Both use the same codes.
const DETERGENT_AMOUNT_OFFSET = 29
const SOFTENER_AMOUNT_OFFSET = 30
// Advanced settings > Default Det. Amount (45 ml) and the default softener amount (30 ml): plain mL bytes,
// as on VCDWL2QEUK; stepped 45 -> 48 -> 45 and 30 -> 33 on the display
const DETERGENT_DOSE_OFFSET = 31
const SOFTENER_DOSE_OFFSET = 32
// ezDispense state in rec[38] (0x80 there is Delay End being set):
//   0x04 = the dispenser drawer is closed: cleared while it was open to fill tank 1
//   0x02 = detergent tank low, 0x01 = softener tank low: both set while the display said "Both dispensers are
//          low"; filling tank 1 cleared 0x02, after which the display only reported the softener. A warning
//          is only raised for a tank in use: 0x02 also cleared with Detergent amount Off, 0x01 with Softener
//          amount Off or dispenser 2 on "Link Detergents".
// The machine re-reads the tank sensors for ~3 s after power-on and after the drawer is closed, reporting
// both tanks as not low in between, so a cleared warning is only published once it has held for
// LOW_CLEAR_DELAY_MS; a raised one is published at once.
const DISPENSER_OFFSET = 38
const DISPENSER_DRAWER_CLOSED = 0x04
const DISPENSER_DETERGENT_LOW = 0x02
const DISPENSER_SOFTENER_LOW = 0x01
const LOW_CLEAR_DELAY_MS = 5000
const DOSE_AMOUNTS = Enum.of({
    Off: 0,
    Minimum: 4,
    Less: 1,
    Medium: 2,
    More: 3,
    Maximum: 5,
})

// Settings menu > TurboWash, toggled on/off on the display (on Cotton: on = 196 min, off again = 219 min)
// Settings menu > Pre Wash, toggled on/off on the display (on Cotton: on = 236 min, off again = 219 min)
const OPTIONS_OFFSET = 33
const OPTION_TURBO_WASH = 0x20
const OPTION_PRE_WASH = 0x40
// Settings menu > Steam, toggled on/off on the display; on Cotton 40 °C it raised the temperature to 60 °C
// (also shown on the display) and the time to 258 min, and turning it off restored both. Also set on Allergy Care.
const STEAM_OFFSET = 34
const STEAM_ON = 0x10
// Settings menu > Wrinkle Care, toggled on/off on the display (on Cotton: on = 250 min, off again = 219 min)
const WRINKLE_CARE_OFFSET = 35
const WRINKLE_CARE_ON = 0x20
// Advanced settings > Cycle Optimization (On by default), toggled off and on again on the display. Turning it
// off also reset the selected course to its defaults (spin, Delay End), on the display as well as in the record.
const CYCLE_OPTIMIZATION_OFFSET = 39
const CYCLE_OPTIMIZATION_ON = 0x08
// Advanced settings > Use of Dispenser 2, switched to "Link Detergents" and back on the display
const DISPENSER_2_OFFSET = 47
const DISPENSER_2_USES = Enum.of({
    Softener: 0,
    'Link Detergents': 1,
})

// Panel flags, each toggled on/off on the panel while capturing:
//   rec[36] 0x20 = child lock, 0x10 = remote start (same bits as VCDWL2QEUK)
//   rec[37] 0x01 = door locked: set ~2 s after remote start was enabled and cleared ~2 s after it was
//            disabled (the door was checked to be locked in between), and set throughout a running cycle
// rec[36] 0x40 = the drum light is on: follows Settings menu > Drum Light (Off -> On -> Off labelled live),
// and also comes on while paused and at the end of a cycle, going off ~2 min after power-off. 0x02 looks like
// a standby indicator and is not exposed.
const FLAGS_OFFSET = 36
const FLAG_CHILD_LOCK = 0x20
const FLAG_REMOTE_START = 0x10
const FLAG_DRUM_LIGHT = 0x40
const LOCK_OFFSET = 37
const LOCK_DOOR_LOCKED = 0x01

// Door snapshot: an envelope with inner type 0x03 and payload id 0x10 (20 0a .. .. .. .. .. .. .. .. 03 00 06
// 10 0e 06 02 10 [door] ...). Same value as VCDWL2QEUK's 0x41 frame: 0x01 = open, 0x02 = closed. Checked
// against six labelled open/close events, with the machine on and off. At power-on a similar frame with
// payload id 0x11 carries 0x05 in that position; it is not a door frame.
const DOOR_FRAME_TYPE = 0x03
const DOOR_PAYLOAD_ID = 0x10
const DOOR_PAYLOAD_ID_OFFSET = 13
const DOOR_OFFSET = 18
const DOOR_OPEN = 0x01
const DOOR_CLOSED = 0x02

// Commands, the exact cloud->device frames the LG app sent through the bridge (2026-12-07, Quick Tub Rinse),
// then each re-sent from rethink's packet injection with the same effect: f0 e5 00 02 01 ff 01 [field] [value],
// as on F3P2CYUBE__. Field 03 = 01 start what is set on the panel, 02 pause, 03 resume; field 02 = 00 power
// off. Start needs Remote Start armed on the machine; Power off worked without it. Remote Start is cleared at
// the end of each cycle. Power on is f0 a1 01 00: with the machine off and asleep (it reports e8 0a) the Wi-Fi
// module stays connected, wakes the machine (e9 0a) and it plays its start-up melody. The machine switches
// itself off ~30 s after End. The f0 24 12 01 14 seen after a start in bridge mode is sent by the LG cloud on
// its own when the machine reports one, also for a start injected locally, so it is not sent here.
const CMD_START = 'f0e5000201ff010301'
const CMD_PAUSE = 'f0e5000201ff010302'
const CMD_RESUME = 'f0e5000201ff010303'
const CMD_POWER_OFF = 'f0e5000201ff010200'
const CMD_POWER_ON = 'f0a10100'

// Changing settings, as the LG app's "Send to washer" does (captured through the bridge, each change made on
// its own in the app, with the machine in Standby and Remote Start off):
//   course:       f0 e5 00 02 01 ff 01 0a [course]
//   anything else: f0 e5 00 02 01 ff 0a (0b with the delay flag, below), then all ten settings as
//                 [field] [value] pairs in this order: 1e soil, 20 rinse (RINSE_SETTINGS), 21 spin,
//                 1f temperature, 22 dry level, 3e steam, 35 TurboWash, 34 Pre Wash, 0f Wrinkle Care (0/1
//                 each), 7f Delay End (uint16 BE, minutes).
// The values are the record's own codes. The machine applies them at once (the display and the next status
// record follow) and its e6 reply has a byte per field: 00 = changed, 11 = unchanged. The machine accepts
// combinations the LG app never sends (Wrinkle Care with 400 rpm), so what a course allows is checked here
// (VCAHL2QEUK_availability.ts, from the modelJSON's ControlValidator) and a change carries the dependent
// changes the app makes along with it (see setSetting). Settings are only sent while the machine is in
// Standby, never during a cycle.
const CMD_SET_COURSE = 'f0e5000201ff010a'
const CMD_SET_OPTIONS = 'f0e5000201ff' // + the number of [field] [value] pairs
const FIELD_SOIL = 0x1e
const FIELD_RINSE = 0x20
const FIELD_SPIN = 0x21
const FIELD_TEMP = 0x1f
const FIELD_DRY_LEVEL = 0x22
const FIELD_STEAM = 0x3e
const FIELD_TURBO_WASH = 0x35
const FIELD_PRE_WASH = 0x34
const FIELD_WRINKLE_CARE = 0x0f
const FIELD_DELAY_END = 0x7f
// Delay End from the app: 7f [minutes from now until the end, uint16 BE] plus an eleventh pair 5b 01
// (modelJSON "delay": DELAY_ON); clearing it is the usual ten pairs with 7f 00 00 and no 5b. The record keeps
// the minutes in rec[10..11] and sets rec[38] 0x80; an app-set delay also sets rec[48] = 1, one set on the
// panel leaves it 0. Other changes keep the delay as it is (5b 01 only where rec[48] has it). The app sends
// minutes to its chosen end time (189 for "End Time Today 04:00" at 00:51); the modelJSON allows 3 to 24 h,
// the panel offers 30 min steps (and showed 3hr 30min for the app's 189).
const FIELD_DELAY = 0x5b
const DELAY_SET_OFFSET = 38
const DELAY_SET = 0x80
const DELAY_FLAG_OFFSET = 48
const DELAY_END_MIN = 3 * 60
const DELAY_END_MAX = 24 * 60
const delayMinutes = (rec: Buffer) => (rec[DELAY_SET_OFFSET] & DELAY_SET ? rec.readUInt16BE(DELAY_END_OFFSET) : 0)

// Appliance settings from the LG app (washer Settings and Useful Features > ezDispense), each captured through
// the bridge while changing it in the app and back (2026-12-08): f0 e5 00 02 01 ff 01 [field] [value], as the
// course command. The values are the record's own codes, so each setting reads back from where it was already
// decoded: Sound (SOUND_LEVELS, rec[28]), Cycle Optimization (0/1, rec[39]), Automatic Drum Light (0/1, below),
// Detergent and Softener amount (DOSE_AMOUNTS, rec[29] and rec[30]; the app's dispenser switches send Off and
// Medium), their default amounts (mL, rec[31] and rec[32]; modelJSON 9 to 120, the app steps by 3) and Use of
// Dispenser 2 (DISPENSER_2_USES, rec[47]). Captured with the machine in Standby; they are sent whenever it is on
// and kept while it is off.
const CMD_SET_FIELD = 'f0e5000201ff01' // + [field] [value]
const FIELD_SOUND = 0x13
const FIELD_CYCLE_OPTIMIZATION = 0x4c
const FIELD_AUTO_DRUM_LIGHT = 0x1b
const FIELD_DETERGENT_AMOUNT = 0x27
const FIELD_SOFTENER_AMOUNT = 0x28
const FIELD_DETERGENT_DOSE = 0x29
const FIELD_SOFTENER_DOSE = 0x2a
const FIELD_DISPENSER_2 = 0x2b
const DOSE_ML_MIN = 9
const DOSE_ML_MAX = 120
const DOSE_ML_STEP = 3
// Settings > Automatic Drum Light (the drum light comes on when the door is opened, also while off): rec[49] 0x20
const AUTO_DRUM_LIGHT_OFFSET = 49
const AUTO_DRUM_LIGHT_ON = 0x20
// Settings > Auto On Drying Function goes as an envelope like Energy Saving Mode (below), field 01 7a. While on,
// rec[65] has 0x02 and a washing course gets a dry level (Cotton: Cupboard, 63 -> 192 min); off restores it.
const AUTO_DRYING_FIELD = 0x017a
const AUTO_DRYING_OFFSET = 65
const AUTO_DRYING_ON = 0x02

const onOff = (value: string) => (value === 'ON' ? 1 : value === 'OFF' ? 0 : undefined)
const doseMl = (value: string) => {
    const ml = Math.round(Number(value))
    return ml >= DOSE_ML_MIN && ml <= DOSE_ML_MAX ? ml : undefined
}

// Energy Saving Mode (an LG app switch, not on the panel) goes as a long-framed envelope rather than a plain e5:
//   aa ff f0 0b [total len16] 00 [seq16] 00 01 01 e5 [len16] 00 02 01 ff 01 [field16] [value16] [crc16] bb
// with field 01 73 and value 00 01 / 00 00, the CRC being CRC-16/XMODEM over everything before it. The plain
// form (f0 e5 ... 01 01 73 00 01) is read as field 01 and changes nothing. The machine acks the sequence
// number (20 0a .. 0b .. [seq]); a self-built envelope with a new sequence number worked the same as the
// app's. While on, rec[62] reads 0x70 instead of 0x10 and the machine switches to Cold (40 °C -> Cold,
// 428 -> 299 min on Cotton); off restores both.
const ENERGY_SAVING_FIELD = 0x0173
const ENERGY_SAVING_OFFSET = 62
const ENERGY_SAVING_ON = 0x60

// modelJSON "state". Labels marked * are the texts the display showed in that state (an AI Wash+Dry run,
// Quick Tub Rinse runs, Pause and Delay End); the others keep a label derived from the modelJSON name. During
// the wash the display also alternated "Optimizing AI Wash" with the state's own text.
const STATUS = Enum.of({
    Off: 0,
    Standby: [1, 27], // INITIAL, FROZEN_PREVENT_INITIAL
    Paused: [2, 28, 35], // * PAUSE; FROZEN_PREVENT_PAUSE, AUTO_DT_OPEN_PAUSE
    'Detecting Load Level': 3, // * DETECTING
    'Detecting Softness Level': 37, // * CLOTHING_RECOGNITION
    'Detecting Soil Level': 40, // * POLLUTION_DETECTING
    'Preparing to start': 63, // * PRODUCT_STANDBY, for ~30 s after Start
    Filling: 5, // ADD_DRAIN
    'Detergent amount': 6,
    'Delay End is on': 7, // * RESERVED
    Soaking: 8,
    'Pre-wash': 9,
    'Auto Detergent Dispensing': 38, // * DETERGENT_INPUT
    Washing: [11, 29], // * RUNNING; FROZEN_PREVENT_RUNNING
    'Auto Softener Dispensing': 39, // SOFTENER_INPUT, not seen yet (named after DETERGENT_INPUT's text)
    Rinsing: 12, // *
    'Rinse hold': 13,
    Spinning: 14, // *
    Drying: 15, // *
    Cooling: 52, // * the last ~5 min of a drying course
    End: [16, 42], // END, END_REMOTE_MAINTAIN_ON
    Refreshing: [21, 47, 57], // REFRESHING, LAUNDRYCARE, WRINKLECARE
    Error: 23, // ERROR_AUTO_OFF
    'Tub Clean': 41, // TUB_CLEANING
    Steam: 43,
    Cleaning: 48, // EZDISPENSE_CLEANING
    Waiting: 49, // END_WAITING
})

// modelJSON "temp"; all but 95 °C stepped on the panel
const TEMPERATURES = Enum.of({
    Cold: 8,
    '20 °C': 1,
    '30 °C': 2,
    '40 °C': 3,
    '60 °C': 5,
    '95 °C': 6, // not seen on the display yet
})

// modelJSON "spin"; stepped on the panel except 600 and 1600. 12 is SPIN_DRAIN_ONLY in the modelJSON,
// shown as "No" on the display.
const SPINS = Enum.of({
    No: 12,
    '400 rpm': 1,
    '600 rpm': 2, // not seen on the display yet
    '800 rpm': 4,
    '1000 rpm': 6,
    '1200 rpm': 8,
    '1400 rpm': 9,
    '1600 rpm': 10, // not seen on the display yet
})

// Rinse, all six values stepped on the panel (Rinse++ also shown by the LG app)
const RINSES = Enum.of({
    No: 0,
    Rinse: 1,
    'Rinse+': 2,
    'Rinse++': 3,
    'Rinse & Hold': 4,
    'Rinse+ & Hold': 5,
})
// The rinse setting in the codes the settings command takes, and the record also carries in rec[2] before
// the spin phase (modelJSON "rinse": NO_RINSE, RINSE_NORMAL, RINSE_PLUS, RINSE_PLUS2, RINSE_HOLD,
// RINSE_PLUS_HOLD). rec[26] above stays valid for the whole cycle, so it is what is read.
const RINSE_SETTINGS = Enum.of({
    No: 0,
    Rinse: 14,
    'Rinse+': 15,
    'Rinse++': 16,
    'Rinse & Hold': 18,
    'Rinse+ & Hold': 19,
})

// modelJSON "soilWash" (same values as VCDWL2QEUK's soil levels), stepped on the panel
const SOIL_LEVELS = Enum.of({
    Light: 1,
    Medium: 3,
    Heavy: 5,
    Intensive: 10, // not seen on the display yet
})

// modelJSON "dryLevel". No, Iron, Cupboard, Cupboard+ (DRYLEVEL_ENERGY) and Extra were stepped with the
// panel's dry button, the timed levels with Timed Dry (display: "Dry 20min" ... "Dry 180min").
const DRYING_MODES = Enum.of({
    No: 0,
    Low: 1, // not seen on the display yet
    Iron: 2,
    Cupboard: 3,
    Extra: 4,
    'Cupboard+': 16,
    Eco: 7, // not seen on the display yet
    '20min': 19,
    '30min': 11,
    '40min': 20,
    '50min': 23,
    '60min': 12,
    '80min': 24,
    '90min': 13, // not offered by Timed Dry on this appliance
    '100min': 25,
    '120min': 14,
    '150min': 15,
    '180min': 21,
})

// Course codes for all 18 positions of the dial, in dial order. Each was read from the display while
// turning the dial one step at a time and matching the status frame that followed; Quick Tub Rinse was
// also run end to end. The Additional Cycles the LG app can download follow them.
const COURSES = Enum.of({
    'AI Wash': 0x72,
    Cotton: 0x2e,
    'AI Wash+Dry': 0xa6,
    'TurboWash+Dry': 0xb2,
    'Eco 40-60': 0x13,
    'TurboWash 39': 0x7a,
    'Mixed Fabric': 0x2b,
    'Quick 14': 0x4b,
    'Easy Care': 0x1d,
    'Hand/Wool': 0x5e,
    'Cotton Dry': 0xab,
    'Wool Dry': 0xad,
    'Timed Dry': 0x53,
    'Easy Care Dry': 0xac,
    'Microplastic Care': 0x88,
    'Allergy Care': 0x04,
    'Tub Clean': 0x55,
    'Quick Tub Rinse': 0x86,
    // Additional Cycles, downloaded in the LG app (Useful Features > Manage Programmes). Saving the programme
    // list there sends the washer every course code of the list (f0 4e 02 14, then 02 <code> per course), so
    // each code was read by adding that one course and saving; Towels was also matched against rec[4] during
    // a running cycle, and selecting it from Home Assistant worked.
    'Steam Refresh': 0x36,
    Delicates: 0x16,
    Activewear: 0x4f,
    'Cold Wash': 0x11,
    'Rinse+Spin': 0x37,
    'Spin Only': 0x4e,
    'Rainy Days': 0x6a,
    Towels: 0x54,
    Duvet: 0x1b,
    'Silent Wash': 0x42,
    'Baby Steam Care': 0x07,
    'Sleeve Hems and Collars': 0xa9,
    'Bed Sheets': 0x81,
    'Down Jacket': 0x73,
    'Colour Care': 0x12,
})

// the appliance settings: [field, value code for an entity value]
const APPLIANCE_SETTINGS: Record<string, [number, (value: string) => number | undefined]> = {
    sound: [FIELD_SOUND, (v) => SOUND_LEVELS.unmap(v)],
    cycle_optimization: [FIELD_CYCLE_OPTIMIZATION, onOff],
    auto_drum_light: [FIELD_AUTO_DRUM_LIGHT, onOff],
    detergent_amount: [FIELD_DETERGENT_AMOUNT, (v) => DOSE_AMOUNTS.unmap(v)],
    softener_amount: [FIELD_SOFTENER_AMOUNT, (v) => DOSE_AMOUNTS.unmap(v)],
    detergent_dose: [FIELD_DETERGENT_DOSE, doseMl],
    softener_dose: [FIELD_SOFTENER_DOSE, doseMl],
    dispenser_2: [FIELD_DISPENSER_2, (v) => DISPENSER_2_USES.unmap(v)],
}

// the full option lists of the course settings that are selects (see updateAvailability)
const SELECT_OPTIONS: Partial<Record<Setting, string[]>> = {
    soil: SOIL_LEVELS.options,
    rinse: RINSES.options,
    spin: SPINS.options,
    temp: TEMPERATURES.options,
    drying_mode: DRYING_MODES.options,
}

export default class Device extends AABBDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Washer Dryer' }),
                components: {
                    power: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-power',
                        state_topic: '$this/power',
                        name: 'Power',
                        icon: 'mdi:washing-machine',
                        device_class: 'running',
                    },
                    status: {
                        platform: 'sensor',
                        unique_id: '$deviceid-status',
                        state_topic: '$this/status',
                        name: 'Status',
                        icon: 'mdi:state-machine',
                        device_class: 'enum',
                        options: STATUS.options,
                    },
                    course: {
                        platform: 'select',
                        unique_id: '$deviceid-course',
                        state_topic: '$this/course',
                        command_topic: '$this/course/set',
                        name: 'Course',
                        icon: 'mdi:pin-outline',
                        options: COURSES.options,
                    },
                    temp: {
                        platform: 'select',
                        unique_id: '$deviceid-temp',
                        state_topic: '$this/temp',
                        command_topic: '$this/temp/set',
                        name: 'Temperature',
                        icon: 'mdi:thermometer',
                        options: TEMPERATURES.options,
                    },
                    spin: {
                        platform: 'select',
                        unique_id: '$deviceid-spin',
                        state_topic: '$this/spin',
                        command_topic: '$this/spin/set',
                        name: 'Spin',
                        icon: 'mdi:autorenew',
                        options: SPINS.options,
                    },
                    soil: {
                        platform: 'select',
                        unique_id: '$deviceid-soil',
                        state_topic: '$this/soil',
                        command_topic: '$this/soil/set',
                        name: 'Soil level',
                        icon: 'mdi:liquid-spot',
                        options: SOIL_LEVELS.options,
                    },
                    rinse: {
                        platform: 'select',
                        unique_id: '$deviceid-rinse',
                        state_topic: '$this/rinse',
                        command_topic: '$this/rinse/set',
                        name: 'Rinse',
                        icon: 'mdi:water-sync',
                        options: RINSES.options,
                    },
                    drying_mode: {
                        platform: 'select',
                        unique_id: '$deviceid-drying_mode',
                        state_topic: '$this/drying_mode',
                        command_topic: '$this/drying_mode/set',
                        name: 'Drying mode',
                        icon: 'mdi:tumble-dryer',
                        options: DRYING_MODES.options,
                    },
                    turbo_wash: {
                        platform: 'switch',
                        unique_id: '$deviceid-turbo_wash',
                        state_topic: '$this/turbo_wash',
                        command_topic: '$this/turbo_wash/set',
                        name: 'TurboWash',
                        icon: 'mdi:rocket-launch',
                    },
                    pre_wash: {
                        platform: 'switch',
                        unique_id: '$deviceid-pre_wash',
                        state_topic: '$this/pre_wash',
                        command_topic: '$this/pre_wash/set',
                        name: 'Pre-wash',
                        icon: 'mdi:numeric-1-circle-outline',
                    },
                    steam: {
                        platform: 'switch',
                        unique_id: '$deviceid-steam',
                        state_topic: '$this/steam',
                        command_topic: '$this/steam/set',
                        name: 'Steam',
                        icon: 'mdi:kettle-steam',
                    },
                    wrinkle_care: {
                        platform: 'switch',
                        unique_id: '$deviceid-wrinkle_care',
                        state_topic: '$this/wrinkle_care',
                        command_topic: '$this/wrinkle_care/set',
                        name: 'Wrinkle Care',
                        icon: 'mdi:tshirt-crew-outline',
                    },
                    energy_saving: {
                        platform: 'switch',
                        unique_id: '$deviceid-energy_saving',
                        state_topic: '$this/energy_saving',
                        command_topic: '$this/energy_saving/set',
                        name: 'Energy Saving Mode', // as the LG app calls it
                        icon: 'mdi:leaf',
                    },
                    detergent_amount: {
                        platform: 'select',
                        unique_id: '$deviceid-detergent_amount',
                        state_topic: '$this/detergent_amount',
                        command_topic: '$this/detergent_amount/set',
                        name: 'Detergent amount',
                        icon: 'mdi:cup-water',
                        options: DOSE_AMOUNTS.options,
                        entity_category: 'config',
                    },
                    detergent_dose: {
                        platform: 'number',
                        unique_id: '$deviceid-detergent_dose',
                        state_topic: '$this/detergent_dose',
                        command_topic: '$this/detergent_dose/set',
                        name: 'Default detergent amount',
                        icon: 'mdi:cup',
                        device_class: 'volume',
                        unit_of_measurement: 'mL',
                        min: DOSE_ML_MIN,
                        max: DOSE_ML_MAX,
                        step: DOSE_ML_STEP,
                        mode: 'box',
                        entity_category: 'config',
                    },
                    softener_dose: {
                        platform: 'number',
                        unique_id: '$deviceid-softener_dose',
                        state_topic: '$this/softener_dose',
                        command_topic: '$this/softener_dose/set',
                        name: 'Default softener amount',
                        icon: 'mdi:cup-outline',
                        device_class: 'volume',
                        unit_of_measurement: 'mL',
                        min: DOSE_ML_MIN,
                        max: DOSE_ML_MAX,
                        step: DOSE_ML_STEP,
                        mode: 'box',
                        entity_category: 'config',
                    },
                    detergent_low: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-detergent_low',
                        state_topic: '$this/detergent_low',
                        name: 'Detergent low',
                        icon: 'mdi:cup-water',
                        device_class: 'problem', // ON = refill tank 1
                    },
                    softener_low: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-softener_low',
                        state_topic: '$this/softener_low',
                        name: 'Softener low',
                        icon: 'mdi:flower-tulip-outline',
                        device_class: 'problem', // ON = refill tank 2
                    },
                    dispenser_drawer: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-dispenser_drawer',
                        state_topic: '$this/dispenser_drawer',
                        name: 'Dispenser drawer',
                        device_class: 'opening', // ON = open
                    },
                    softener_amount: {
                        platform: 'select',
                        unique_id: '$deviceid-softener_amount',
                        state_topic: '$this/softener_amount',
                        command_topic: '$this/softener_amount/set',
                        name: 'Softener amount',
                        icon: 'mdi:flower-tulip-outline',
                        options: DOSE_AMOUNTS.options,
                        entity_category: 'config',
                    },
                    initial_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-initial_time',
                        state_topic: '$this/initial_time',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        name: 'Initial time',
                    },
                    delay_end: {
                        platform: 'number',
                        unique_id: '$deviceid-delay_end',
                        state_topic: '$this/delay_end',
                        command_topic: '$this/delay_end/set',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        name: 'Delay End', // minutes until the end of the cycle, 0 = off
                        icon: 'mdi:clock-end',
                        min: 0,
                        max: DELAY_END_MAX,
                        step: 30,
                        mode: 'box',
                    },
                    remaining_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-remaining_time',
                        state_topic: '$this/remaining_time',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        name: 'Remaining time',
                    },
                    energy: {
                        platform: 'sensor',
                        unique_id: '$deviceid-energy',
                        state_topic: '$this/energy',
                        name: 'Energy',
                        icon: 'mdi:lightning-bolt',
                        device_class: 'energy',
                        state_class: 'total_increasing',
                        unit_of_measurement: 'Wh',
                    },
                    start: {
                        platform: 'button',
                        unique_id: '$deviceid-start',
                        command_topic: '$this/start/set',
                        payload_press: '',
                        name: 'Start (as dialed)',
                        icon: 'mdi:play',
                        // runs whatever is set on the panel; needs Remote Start armed at the machine
                        availability: [
                            {
                                topic: '$this/remote_start',
                                payload_available: 'ON',
                                payload_not_available: 'OFF',
                            },
                        ],
                    },
                    pause: {
                        platform: 'button',
                        unique_id: '$deviceid-pause',
                        command_topic: '$this/pause/set',
                        payload_press: '',
                        name: 'Pause',
                        icon: 'mdi:pause-circle-outline',
                    },
                    resume: {
                        platform: 'button',
                        unique_id: '$deviceid-resume',
                        command_topic: '$this/resume/set',
                        payload_press: '',
                        name: 'Resume',
                        icon: 'mdi:play-pause',
                    },
                    power_off: {
                        platform: 'button',
                        unique_id: '$deviceid-power_off',
                        command_topic: '$this/power_off/set',
                        payload_press: '',
                        name: 'Power off',
                        icon: 'mdi:power-off',
                        availability: [
                            {
                                topic: '$this/power',
                                payload_available: 'ON',
                                payload_not_available: 'OFF',
                            },
                        ],
                    },
                    power_on: {
                        platform: 'button',
                        unique_id: '$deviceid-power_on',
                        command_topic: '$this/power_on/set',
                        payload_press: '',
                        name: 'Power on',
                        icon: 'mdi:power-on',
                        // always available: while the machine sleeps it sends no status, so after a rethink
                        // restart the power state stays unknown until it is switched on
                    },
                    door: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                        device_class: 'door', // ON = open
                    },
                    door_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-door_lock',
                        state_topic: '$this/door_lock',
                        name: 'Door lock',
                        icon: 'mdi:lock', // NOT device_class 'lock' — that class is inverted (on = unlocked)
                    },
                    child_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-child_lock',
                        state_topic: '$this/child_lock',
                        name: 'Child lock',
                        icon: 'mdi:lock',
                        entity_category: 'diagnostic',
                    },
                    remote_start: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-remote_start',
                        state_topic: '$this/remote_start',
                        name: 'Remote start',
                        icon: 'mdi:play-circle-outline',
                    },
                    drum_light: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-drum_light',
                        state_topic: '$this/drum_light',
                        name: 'Drum light',
                        icon: 'mdi:lightbulb-outline',
                        entity_category: 'diagnostic',
                    },
                    cycle_optimization: {
                        platform: 'switch',
                        unique_id: '$deviceid-cycle_optimization',
                        state_topic: '$this/cycle_optimization',
                        command_topic: '$this/cycle_optimization/set',
                        name: 'Cycle optimization',
                        icon: 'mdi:tune-variant',
                        entity_category: 'config',
                    },
                    auto_drum_light: {
                        platform: 'switch',
                        unique_id: '$deviceid-auto_drum_light',
                        state_topic: '$this/auto_drum_light',
                        command_topic: '$this/auto_drum_light/set',
                        name: 'Automatic drum light',
                        icon: 'mdi:lightbulb-auto-outline',
                        entity_category: 'config',
                    },
                    auto_drying: {
                        platform: 'switch',
                        unique_id: '$deviceid-auto_drying',
                        state_topic: '$this/auto_drying',
                        command_topic: '$this/auto_drying/set',
                        name: 'Auto on drying',
                        icon: 'mdi:tumble-dryer-alert',
                        entity_category: 'config',
                    },
                    dispenser_2: {
                        platform: 'select',
                        unique_id: '$deviceid-dispenser_2',
                        state_topic: '$this/dispenser_2',
                        command_topic: '$this/dispenser_2/set',
                        name: 'Use of dispenser 2',
                        icon: 'mdi:cup-water',
                        options: DISPENSER_2_USES.options,
                        entity_category: 'config',
                    },
                    sound: {
                        platform: 'select',
                        unique_id: '$deviceid-sound',
                        state_topic: '$this/sound',
                        command_topic: '$this/sound/set',
                        name: 'Sound',
                        icon: 'mdi:volume-high',
                        options: SOUND_LEVELS.options,
                        entity_category: 'config',
                    },
                    tub_clean_count: {
                        platform: 'sensor',
                        unique_id: '$deviceid-tub_clean_count',
                        state_topic: '$this/tub_clean_count',
                        name: 'Cycles since Tub Clean',
                        icon: 'mdi:washing-machine-alert',
                        // no state_class: the counter resets after each Tub Clean
                        entity_category: 'diagnostic',
                    },
                },
            }),
        )
    }

    // Course settings get an availability topic of their own on top of the device's, so a setting the
    // selected course does not have (or that another setting rules out) goes unavailable, as in the LG app.
    setConfig(config: DeviceDiscovery) {
        for (const prop of SETTINGS) {
            const comp = config.components[prop] as Record<string, unknown> | undefined
            if (comp)
                comp.availability = [
                    ...(config.availability ?? []),
                    { topic: `$this/${prop}_available`, payload_available: 'ON', payload_not_available: 'OFF' },
                ]
        }
        // the course only changes while the machine is on (see setSetting)
        const course = config.components.course as Record<string, unknown> | undefined
        if (course)
            course.availability = [
                ...(config.availability ?? []),
                { topic: '$this/power', payload_available: 'ON', payload_not_available: 'OFF' },
            ]
        // the buttons with an availability topic of their own keep the device's too
        for (const prop of ['start', 'power_off']) {
            const comp = config.components[prop] as Record<string, unknown> | undefined
            if (comp) comp.availability = [...(config.availability ?? []), ...((comp.availability as object[]) ?? [])]
        }
        super.setConfig(config)
    }

    private currentSettings(rec: Buffer): CurrentSettings {
        return {
            soil: SOIL_LEVELS.map(rec[SOIL_OFFSET]),
            rinse: RINSES.map(rec[RINSE_OFFSET]),
            spin: SPINS.map(rec[SPIN_OFFSET]),
            temp: TEMPERATURES.map(rec[TEMP_OFFSET]),
            drying_mode: DRYING_MODES.map(rec[DRY_LEVEL_OFFSET]),
            steam: (rec[STEAM_OFFSET] & STEAM_ON) !== 0 ? 'ON' : 'OFF',
            turbo_wash: (rec[OPTIONS_OFFSET] & OPTION_TURBO_WASH) !== 0 ? 'ON' : 'OFF',
            pre_wash: (rec[OPTIONS_OFFSET] & OPTION_PRE_WASH) !== 0 ? 'ON' : 'OFF',
            wrinkle_care: (rec[WRINKLE_CARE_OFFSET] & WRINKLE_CARE_ON) !== 0 ? 'ON' : 'OFF',
        }
    }

    private availability(rec: Buffer) {
        return courseAvailability(COURSES.map(rec[COURSE_OFFSET]), this.currentSettings(rec))
    }

    // Narrows the course settings to what the selected course and the other settings allow (see
    // VCAHL2QEUK_availability.ts): the selects get the allowed values as their options (re-published in the
    // discovery config when they change), a switch that cannot be changed and a setting the course does not
    // have go unavailable. Published before the settings themselves, so the states fit the new options.
    private updateAvailability(rec: Buffer) {
        const components = this.config?.components
        if (!components) return
        const allowed = this.availability(rec)
        const current = this.currentSettings(rec)
        // while off the record is a frozen copy of the last course, and nothing can be changed
        const off = rec[STATUS_OFFSET] === 0
        let changed = false
        for (const prop of SETTINGS) {
            const values = allowed[prop]
            const all = SELECT_OPTIONS[prop]
            if (all) {
                this.publishProperty(`${prop}_available`, values === null || off ? 'OFF' : 'ON')
                // keep the reported value selectable, so the entity never shows a state outside its options
                const cur = current[prop]
                const options = all.filter((o) => (values ? values.includes(o) : true) || o === cur)
                const comp = components[prop] as Record<string, unknown>
                if (JSON.stringify(comp.options) !== JSON.stringify(options)) {
                    comp.options = options
                    changed = true
                }
            } else {
                // switches: available where both states can be chosen, or to leave a state the rules exclude (the
                // machine accepts combinations the LG app never sends); Delay End: where the course has it
                const available =
                    prop === 'delay_end'
                        ? values !== null
                        : values === undefined ||
                          values?.length === 2 ||
                          (values?.length === 1 && current[prop] !== values[0])
                this.publishProperty(`${prop}_available`, available && !off ? 'ON' : 'OFF')
            }
        }
        if (changed) this.publishConfig()
    }

    // false for a value the current course (and the other settings) do not allow
    private settingAllowed(rec: Buffer, prop: string, value: string) {
        const values = this.availability(rec)[prop as Setting]
        if (values === undefined) return true
        if (values === null) return false
        return prop === 'delay_end' || values.includes(value)
    }

    setProperty(prop: string, value: string) {
        if (prop === 'start') this.send(Buffer.from(CMD_START, 'hex'))
        else if (prop === 'pause') this.send(Buffer.from(CMD_PAUSE, 'hex'))
        else if (prop === 'resume') this.send(Buffer.from(CMD_RESUME, 'hex'))
        else if (prop === 'power_off') this.send(Buffer.from(CMD_POWER_OFF, 'hex'))
        else if (prop === 'power_on') this.send(Buffer.from(CMD_POWER_ON, 'hex'))
        else if (Object.prototype.hasOwnProperty.call(APPLIANCE_SETTINGS, prop) || prop === 'auto_drying')
            this.setApplianceSetting(prop, value)
        else this.setSetting(prop, value)
    }

    // appliance settings (Sound, ezDispense, ...): whenever the machine is on, not only between cycles
    private setApplianceSetting(prop: string, value: string) {
        const rec = this.lastRecord
        if (!rec || rec[STATUS_OFFSET] === 0) return this.log(`${prop}=${value} ignored: the machine is off`)
        if (prop === 'auto_drying') {
            const on = onOff(value)
            if (on === undefined) return this.log(`${prop}=${value} ignored: not a valid value`)
            this.sendEnvelopedSetting(AUTO_DRYING_FIELD, on)
            return
        }
        const [field, code] = APPLIANCE_SETTINGS[prop]
        const v = code(value)
        if (v === undefined) return this.log(`${prop}=${value} ignored: not a valid value`)
        this.send(Buffer.from([...Buffer.from(CMD_SET_FIELD, 'hex'), field, v]))
    }

    // the latest status record (rec, as in processStatus): the base for every settings change
    private lastRecord?: Buffer

    private setSetting(prop: string, value: string) {
        if (prop !== 'course' && !(SETTINGS as readonly string[]).includes(prop)) return
        const rec = this.lastRecord
        // only between cycles, see above (Standby includes the anti-freeze idle state)
        if (!rec || STATUS.map(rec[STATUS_OFFSET]) !== 'Standby')
            return this.log(`${prop}=${value} ignored: settings can only be changed in Standby`)
        if (prop !== 'course' && !this.settingAllowed(rec, prop, value))
            return this.log(`${prop}=${value} is not available on this course`)

        if (prop === 'energy_saving') {
            this.sendEnvelopedSetting(ENERGY_SAVING_FIELD, value === 'ON' ? 1 : 0)
            return
        }

        if (prop === 'course') {
            const course = COURSES.unmap(value)
            if (course !== undefined) this.send(Buffer.from([...Buffer.from(CMD_SET_COURSE, 'hex'), course]))
            return
        }

        const on = (v: string) => (v === 'ON' ? 1 : 0)
        const settings: [number, number][] = [
            [FIELD_SOIL, rec[SOIL_OFFSET]],
            [FIELD_RINSE, RINSE_SETTINGS.unmap(RINSES.map(rec[RINSE_OFFSET]) ?? '') ?? rec[RINSE_SETTING_OFFSET]],
            [FIELD_SPIN, rec[SPIN_OFFSET]],
            [FIELD_TEMP, rec[TEMP_OFFSET]],
            [FIELD_DRY_LEVEL, rec[DRY_LEVEL_OFFSET]],
            [FIELD_STEAM, (rec[STEAM_OFFSET] & STEAM_ON) !== 0 ? 1 : 0],
            [FIELD_TURBO_WASH, (rec[OPTIONS_OFFSET] & OPTION_TURBO_WASH) !== 0 ? 1 : 0],
            [FIELD_PRE_WASH, (rec[OPTIONS_OFFSET] & OPTION_PRE_WASH) !== 0 ? 1 : 0],
            [FIELD_WRINKLE_CARE, (rec[WRINKLE_CARE_OFFSET] & WRINKLE_CARE_ON) !== 0 ? 1 : 0],
        ]
        const change: Partial<Record<string, [number, number | undefined]>> = {
            soil: [FIELD_SOIL, SOIL_LEVELS.unmap(value)],
            rinse: [FIELD_RINSE, RINSE_SETTINGS.unmap(value)],
            spin: [FIELD_SPIN, SPINS.unmap(value)],
            temp: [FIELD_TEMP, TEMPERATURES.unmap(value)],
            drying_mode: [FIELD_DRY_LEVEL, DRYING_MODES.unmap(value)],
            steam: [FIELD_STEAM, on(value)],
            turbo_wash: [FIELD_TURBO_WASH, on(value)],
            pre_wash: [FIELD_PRE_WASH, on(value)],
            wrinkle_care: [FIELD_WRINKLE_CARE, on(value)],
        }

        let delay = delayMinutes(rec)
        let delayFlag = delay > 0 && rec[DELAY_FLAG_OFFSET] === 1
        if (prop === 'delay_end') {
            const minutes = Math.round(Number(value))
            if (!(minutes === 0 || (minutes >= DELAY_END_MIN && minutes <= DELAY_END_MAX)))
                return this.log(`delay_end=${value} ignored: 0 (off) or ${DELAY_END_MIN} to ${DELAY_END_MAX} minutes`)
            delay = minutes
            delayFlag = minutes > 0
        } else {
            const [field, code] = change[prop] ?? []
            if (field === undefined || code === undefined) return
            for (const setting of settings) if (setting[0] === field) setting[1] = code
            this.applyDependentChanges(settings, prop, value)
        }

        const pairs = [...settings.flat(), FIELD_DELAY_END, delay >> 8, delay & 0xff]
        if (delayFlag) pairs.push(FIELD_DELAY, 1)
        const count = settings.length + (delayFlag ? 2 : 1)
        this.send(Buffer.from([...Buffer.from(CMD_SET_OPTIONS, 'hex'), count, ...pairs]))
    }

    // The changes the LG app makes along with a setting (modelJSON ControlValidator), which the machine does not
    // make on its own: Wrinkle Care on raises a spin below 800 rpm to 800 and turns drying off, and "No" spin or
    // rinse turns TurboWash off. (The reverse cases are already ruled out by courseAvailability.)
    private applyDependentChanges(settings: [number, number][], prop: string, value: string) {
        const set = (field: number, code: number) => {
            for (const setting of settings) if (setting[0] === field) setting[1] = code
        }
        const get = (field: number) => settings.find((setting) => setting[0] === field)?.[1]
        if (prop === 'wrinkle_care' && value === 'ON') {
            set(FIELD_DRY_LEVEL, DRYING_MODES.unmap('No')!)
            const spin = SPINS.map(get(FIELD_SPIN) ?? 0)
            if (spin === 'No' || spin === '400 rpm' || spin === '600 rpm') set(FIELD_SPIN, SPINS.unmap('800 rpm')!)
        }
        if ((prop === 'spin' || prop === 'rinse') && value === 'No') set(FIELD_TURBO_WASH, 0)
    }

    // sequence number of the next envelope we send; the machine acks it but does not check it otherwise
    protected envelopeSeq = Math.floor(Math.random() * 0x10000)

    private sendEnvelopedSetting(field: number, value: number) {
        const body = [0x00, 0x02, 0x01, 0xff, 0x01, field >> 8, field & 0xff, value >> 8, value & 0xff]
        const seq = this.envelopeSeq
        this.envelopeSeq = (seq + 1) & 0xffff
        const frame = [0xaa, 0xff, 0xf0, 0x0b, 0, 0, 0x00, seq >> 8, seq & 0xff, 0x00, 0x01, 0x01]
        frame.push(0xe5, body.length >> 8, body.length & 0xff, ...body)
        const total = frame.length + 3 // with the CRC and the closing bb
        frame[4] = total >> 8
        frame[5] = total & 0xff
        const crc = crc16(frame)
        this.send_packet(Buffer.from([...frame, crc >> 8, crc & 0xff, 0xbb]))
    }

    processAABB(buf: Buffer) {
        if (this.processEnvelopedStatus(buf, 0x20, STATUS_RECORD_LEN, this.processStatus)) return
        if (
            buf.length > DOOR_OFFSET &&
            buf[0] === 0x20 &&
            buf[1] === 0x0a &&
            buf[10] === DOOR_FRAME_TYPE &&
            buf[DOOR_PAYLOAD_ID_OFFSET] === DOOR_PAYLOAD_ID
        ) {
            const v = buf[DOOR_OFFSET]
            if (v === DOOR_OPEN) this.publishProperty('door', 'ON')
            else if (v === DOOR_CLOSED) this.publishProperty('door', 'OFF')
        }
        // other frames (further 0x03 snapshots, heartbeats) are not decoded yet
    }

    private lowClearTimers: Partial<Record<string, ReturnType<typeof setTimeout>>> = {}

    // raise a tank-low warning at once, clear it only once the machine has kept it cleared (see above)
    private publishLow(prop: string, low: boolean) {
        const pending = this.lowClearTimers[prop]
        if (low) {
            if (pending) clearTimeout(pending)
            delete this.lowClearTimers[prop]
            this.publishProperty(prop, 'ON')
        } else if (!pending && this.publishCache.get(prop) !== 'OFF') {
            const timer = setTimeout(() => {
                delete this.lowClearTimers[prop]
                this.publishProperty(prop, 'OFF')
            }, LOW_CLEAR_DELAY_MS)
            timer.unref?.()
            this.lowClearTimers[prop] = timer
        }
    }

    drop() {
        for (const timer of Object.values(this.lowClearTimers)) clearTimeout(timer)
        this.lowClearTimers = {}
        super.drop()
    }

    private processStatus(record: Buffer) {
        const rec = record.subarray(1)
        this.lastRecord = Buffer.from(rec)
        const status = rec[STATUS_OFFSET]
        this.publishProperty('status', STATUS.map(status))
        this.publishProperty('tub_clean_count', rec[TUB_CLEAN_OFFSET])
        this.publishProperty('child_lock', (rec[FLAGS_OFFSET] & FLAG_CHILD_LOCK) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('remote_start', (rec[FLAGS_OFFSET] & FLAG_REMOTE_START) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('drum_light', (rec[FLAGS_OFFSET] & FLAG_DRUM_LIGHT) !== 0 ? 'ON' : 'OFF')
        this.publishProperty(
            'cycle_optimization',
            (rec[CYCLE_OPTIMIZATION_OFFSET] & CYCLE_OPTIMIZATION_ON) !== 0 ? 'ON' : 'OFF',
        )
        this.publishProperty('door_lock', (rec[LOCK_OFFSET] & LOCK_DOOR_LOCKED) !== 0 ? 'ON' : 'OFF')
        // appliance settings rather than per-course options, so they stay valid while off
        this.publishProperty('detergent_amount', DOSE_AMOUNTS.map(rec[DETERGENT_AMOUNT_OFFSET]))
        this.publishProperty('softener_amount', DOSE_AMOUNTS.map(rec[SOFTENER_AMOUNT_OFFSET]))
        this.publishProperty('sound', SOUND_LEVELS.map(rec[SOUND_OFFSET]))
        this.publishProperty('detergent_dose', rec[DETERGENT_DOSE_OFFSET])
        this.publishProperty('softener_dose', rec[SOFTENER_DOSE_OFFSET])
        this.publishProperty('dispenser_2', DISPENSER_2_USES.map(rec[DISPENSER_2_OFFSET]))
        this.publishProperty('auto_drum_light', (rec[AUTO_DRUM_LIGHT_OFFSET] & AUTO_DRUM_LIGHT_ON) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('auto_drying', (rec[AUTO_DRYING_OFFSET] & AUTO_DRYING_ON) !== 0 ? 'ON' : 'OFF')
        const dispenser = rec[DISPENSER_OFFSET]
        this.publishProperty('dispenser_drawer', (dispenser & DISPENSER_DRAWER_CLOSED) !== 0 ? 'OFF' : 'ON')
        this.publishLow('detergent_low', (dispenser & DISPENSER_DETERGENT_LOW) !== 0)
        this.publishLow('softener_low', (dispenser & DISPENSER_SOFTENER_LOW) !== 0)

        this.updateAvailability(rec)
        if (status === 0) {
            // powered off: the record keeps a frozen copy of the last course, so only reset the countdown
            this.publishProperty('power', 'OFF')
            this.publishProperty('remaining_time', 0)
            this.publishProperty('initial_time', 0)
            this.publishProperty('delay_end', 0)
            return
        }

        this.publishProperty('power', 'ON')
        this.publishProperty('course', COURSES.map(rec[COURSE_OFFSET]))
        this.publishProperty('temp', TEMPERATURES.map(rec[TEMP_OFFSET]))
        this.publishProperty('spin', SPINS.map(rec[SPIN_OFFSET]))
        this.publishProperty('soil', SOIL_LEVELS.map(rec[SOIL_OFFSET]))
        this.publishProperty('rinse', RINSES.map(rec[RINSE_OFFSET]))
        this.publishProperty('drying_mode', DRYING_MODES.map(rec[DRY_LEVEL_OFFSET]))
        this.publishProperty('turbo_wash', (rec[OPTIONS_OFFSET] & OPTION_TURBO_WASH) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('pre_wash', (rec[OPTIONS_OFFSET] & OPTION_PRE_WASH) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('steam', (rec[STEAM_OFFSET] & STEAM_ON) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('wrinkle_care', (rec[WRINKLE_CARE_OFFSET] & WRINKLE_CARE_ON) !== 0 ? 'ON' : 'OFF')
        this.publishProperty(
            'energy_saving',
            (rec[ENERGY_SAVING_OFFSET] & ENERGY_SAVING_ON) === ENERGY_SAVING_ON ? 'ON' : 'OFF',
        )
        this.publishProperty('delay_end', delayMinutes(rec))
        this.publishProperty('remaining_time', rec.readUInt16BE(REMAINING_OFFSET))
        this.publishProperty('initial_time', rec.readUInt16BE(INITIAL_OFFSET))
        this.publishProperty('energy', rec.readUInt16BE(ENERGY_OFFSET))
    }
}
