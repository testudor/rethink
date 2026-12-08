// Which settings each course of the LG HPWD116A washer-dryer (modelId "VCAHL2QEUK") offers, taken from the
// modelJSON the LG cloud serves for this model (fetched through rethink's bridge: /bridge/<id>/modeljson).
//   Course.<course>.function[]: per setting a default and, where it can be changed, a `selectable` list. No
//     `selectable` list means the course fixes the setting; a NO_* default (NO_TEMP, NO_RINSE, NO_SOILWASH)
//     means the course does not have it at all. A course without reserveTimeHour has no Delay End.
//   ControlValidator: rules on top of that, depending on the other settings (applied in courseAvailability).
// Values are the driver's labels. All courses are listed: the 18 on the dial and the 15 Additional Cycles the
// LG app can download; for an unknown course everything stays available.

export const SETTINGS = [
    'soil',
    'rinse',
    'spin',
    'temp',
    'drying_mode',
    'steam',
    'turbo_wash',
    'pre_wash',
    'wrinkle_care',
    'delay_end',
    'energy_saving',
] as const
export type Setting = (typeof SETTINGS)[number]

// allowed values; a single value = fixed by the course, null = the course does not have the setting. Delay End
// is a number, so it only distinguishes [] (available) from null.
export type Availability = Partial<Record<Setting, string[] | null>>
export type CurrentSettings = Partial<Record<Setting, string>>

const ON_OFF = ['OFF', 'ON']
const OFF = ['OFF']
const ON = ['ON']
const SOIL_ALL = ['Light', 'Medium', 'Heavy']
const SOIL_NO_LIGHT = ['Medium', 'Heavy']
const MEDIUM = ['Medium']
const RINSE_ALL = ['No', 'Rinse', 'Rinse+', 'Rinse++', 'Rinse & Hold', 'Rinse+ & Hold']
const RINSE_NO_NO = RINSE_ALL.slice(1)
const SPIN_ALL = ['No', '400 rpm', '800 rpm', '1000 rpm', '1200 rpm', '1400 rpm']
const SPIN_NO_NO = SPIN_ALL.slice(1)
const TEMP_ALL = ['Cold', '20 °C', '30 °C', '40 °C', '60 °C', '95 °C']
const TEMP_TO_60 = TEMP_ALL.slice(0, 5)
const TEMP_TO_40 = TEMP_ALL.slice(0, 4)
const DRY_ALL = ['No', 'Iron', 'Cupboard', 'Extra']
const TIMED_DRY = ['20min', '30min', '40min', '50min', '60min', '80min', '100min', '120min', '150min', '180min']

// the switches of a course: steam, TurboWash, Pre-wash, Wrinkle Care
const switches = (steam: string[], turbo_wash: string[], pre_wash: string[], wrinkle_care: string[]) => ({
    steam,
    turbo_wash,
    pre_wash,
    wrinkle_care,
})
const ALL_SWITCHES = switches(ON_OFF, ON_OFF, ON_OFF, ON_OFF)
const NO_SWITCHES = switches(OFF, OFF, OFF, OFF)
const DRY_ONLY = { soil: null, rinse: null, temp: null, ...NO_SWITCHES }

// Energy Saving Mode is only offered where a course lists it (checked in the LG app on all 33 courses: Cotton only)
type CourseSettings = Required<Omit<Availability, 'energy_saving'>> & Pick<Availability, 'energy_saving'>

const COURSES: Record<string, CourseSettings> = {
    // AI_COURSE
    'AI Wash': {
        soil: MEDIUM,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: TEMP_TO_60,
        drying_mode: ['No', 'Cupboard'],
        ...switches(ON_OFF, OFF, OFF, OFF),
        delay_end: [],
    },
    // NORMAL
    Cotton: {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: TEMP_ALL,
        drying_mode: DRY_ALL,
        ...ALL_SWITCHES,
        delay_end: [],
        energy_saving: ON_OFF,
    },
    // AI_WASHDRY
    'AI Wash+Dry': {
        soil: MEDIUM,
        rinse: RINSE_ALL,
        spin: ['1400 rpm'],
        temp: TEMP_TO_60,
        drying_mode: ['Cupboard'],
        ...switches(ON_OFF, OFF, OFF, OFF),
        delay_end: [],
    },
    // TURBOWASH_DRY
    'TurboWash+Dry': {
        soil: MEDIUM,
        rinse: RINSE_ALL,
        spin: ['1400 rpm'],
        temp: TEMP_TO_60,
        drying_mode: ['Iron', 'Cupboard', 'Extra'],
        ...switches(ON_OFF, ON, ON_OFF, OFF),
        delay_end: [],
    },
    // COTTONECO
    'Eco 40-60': {
        soil: SOIL_NO_LIGHT,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: ['40 °C'],
        drying_mode: [...DRY_ALL, 'Cupboard+'], // DRYLEVEL_ENERGY, only here
        ...switches(OFF, ON_OFF, ON_OFF, ON_OFF),
        delay_end: [],
    },
    // TURBO39
    'TurboWash 39': {
        soil: MEDIUM,
        rinse: RINSE_NO_NO,
        spin: SPIN_NO_NO,
        temp: TEMP_TO_60,
        drying_mode: DRY_ALL,
        ...switches(ON_OFF, ON, ON_OFF, ON_OFF),
        delay_end: [],
    },
    // MIX
    'Mixed Fabric': {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: TEMP_TO_60,
        drying_mode: DRY_ALL,
        ...ALL_SWITCHES,
        delay_end: [],
    },
    // SPEED14
    'Quick 14': {
        soil: MEDIUM,
        rinse: ['Rinse', 'Rinse+', 'Rinse++'],
        spin: SPIN_NO_NO,
        temp: ['20 °C', '30 °C', '40 °C'],
        drying_mode: DRY_ALL,
        ...switches(OFF, ON, OFF, OFF),
        delay_end: [],
    },
    // EASYCARE
    'Easy Care': {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: TEMP_TO_60,
        drying_mode: DRY_ALL,
        ...ALL_SWITCHES,
        delay_end: [],
    },
    // WOOL
    'Hand/Wool': {
        soil: SOIL_NO_LIGHT,
        rinse: RINSE_ALL,
        spin: SPIN_ALL.slice(0, 5),
        temp: TEMP_TO_40,
        drying_mode: ['No', 'Iron', 'Cupboard'],
        ...NO_SWITCHES,
        delay_end: [],
    },
    // COTTON_DRY
    'Cotton Dry': { ...DRY_ONLY, spin: ['No', '1400 rpm'], drying_mode: ['Iron', 'Cupboard', 'Extra'], delay_end: [] },
    // WOOL_DRY
    'Wool Dry': { ...DRY_ONLY, spin: ['No', '1200 rpm'], drying_mode: ['Cupboard'], delay_end: [] },
    // TIME_DRY
    'Timed Dry': { ...DRY_ONLY, spin: ['No'], drying_mode: TIMED_DRY, delay_end: [] },
    // EASYCARE_DRY
    'Easy Care Dry': { ...DRY_ONLY, spin: ['No', '1400 rpm'], drying_mode: ['Cupboard', 'Extra'], delay_end: [] },
    // MICROPLASTIC_CARE
    'Microplastic Care': {
        soil: SOIL_NO_LIGHT,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: TEMP_TO_40,
        drying_mode: null,
        ...NO_SWITCHES,
        delay_end: [],
    },
    // ALLERGY_SPASTEAM
    'Allergy Care': {
        soil: SOIL_NO_LIGHT,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: ['60 °C'],
        drying_mode: DRY_ALL,
        ...switches(ON, OFF, OFF, OFF),
        delay_end: [],
    },
    // TUB_CLEAN: no settings at all in the LG app, no Delay End
    'Tub Clean': {
        soil: null,
        rinse: null,
        spin: null,
        temp: null,
        drying_mode: null,
        ...NO_SWITCHES,
        delay_end: null,
    },
    // QUICK_TUB_RINSE: rinse, temperature and spin fixed, no soil or dry level, no Delay End
    'Quick Tub Rinse': {
        soil: null,
        rinse: ['Rinse++'],
        spin: ['400 rpm'],
        temp: ['Cold'],
        drying_mode: null,
        ...NO_SWITCHES,
        delay_end: null,
    },
    // Additional Cycles (downloaded in the LG app)
    // REFRESH: steam only, no Delay End
    'Steam Refresh': {
        soil: null,
        rinse: null,
        spin: ['No'],
        temp: null,
        drying_mode: null,
        ...switches(ON, OFF, OFF, OFF),
        delay_end: null,
    },
    // DELICATES
    Delicates: {
        soil: SOIL_NO_LIGHT,
        rinse: RINSE_ALL,
        spin: SPIN_ALL.slice(0, 3),
        temp: TEMP_TO_40,
        drying_mode: ['No', 'Iron', 'Cupboard'],
        ...switches(OFF, ON_OFF, OFF, OFF),
        delay_end: [],
    },
    // SPORTS_WEARS
    Activewear: {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL.slice(0, 3),
        temp: TEMP_TO_40,
        drying_mode: ['No', 'Iron', 'Cupboard'],
        ...switches(OFF, ON_OFF, OFF, OFF),
        delay_end: [],
    },
    // COLDWASH
    'Cold Wash': {
        soil: SOIL_NO_LIGHT,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: ['Cold'],
        drying_mode: DRY_ALL,
        ...switches(OFF, OFF, ON_OFF, OFF),
        delay_end: [],
    },
    // RINSE_SPIN
    'Rinse+Spin': {
        soil: null,
        rinse: RINSE_NO_NO,
        spin: SPIN_NO_NO,
        temp: null,
        drying_mode: DRY_ALL,
        ...NO_SWITCHES,
        delay_end: [],
    },
    // SPIN_ONLY
    'Spin Only': {
        soil: null,
        rinse: null,
        spin: SPIN_ALL,
        temp: null,
        drying_mode: DRY_ALL,
        ...NO_SWITCHES,
        delay_end: [],
    },
    // RAINY_DAY
    'Rainy Days': {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: TEMP_ALL,
        drying_mode: DRY_ALL,
        ...ALL_SWITCHES,
        delay_end: [],
    },
    // TOWELS
    Towels: {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: TEMP_ALL,
        drying_mode: ['No', 'Cupboard', 'Extra'],
        ...ALL_SWITCHES,
        delay_end: [],
    },
    // DUVET
    Duvet: {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL.slice(0, 4),
        temp: TEMP_TO_40,
        drying_mode: ['No', 'Cupboard', 'Extra'],
        ...switches(OFF, ON_OFF, OFF, OFF),
        delay_end: [],
    },
    // SILENTWASH
    'Silent Wash': {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL.slice(0, 4),
        temp: TEMP_TO_60,
        drying_mode: DRY_ALL,
        ...switches(ON_OFF, ON_OFF, OFF, ON_OFF),
        delay_end: [],
    },
    // BABY_STEAMCARE
    'Baby Steam Care': {
        soil: SOIL_NO_LIGHT,
        rinse: RINSE_ALL,
        spin: SPIN_ALL.slice(0, 4),
        temp: ['60 °C'],
        drying_mode: DRY_ALL,
        ...switches(ON, OFF, OFF, OFF),
        delay_end: [],
    },
    // SLEEVEHEMS_AND_COLLARS
    'Sleeve Hems and Collars': {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: ['60 °C'],
        drying_mode: DRY_ALL,
        ...ALL_SWITCHES,
        delay_end: [],
    },
    // DUVET_COVER
    'Bed Sheets': {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL.slice(0, 4),
        temp: TEMP_TO_40,
        drying_mode: ['No', 'Cupboard', 'Extra'],
        ...switches(OFF, ON_OFF, OFF, OFF),
        delay_end: [],
    },
    // DOWN_JACKET
    'Down Jacket': {
        soil: SOIL_ALL,
        rinse: RINSE_ALL,
        spin: SPIN_ALL.slice(0, 4),
        temp: TEMP_TO_40,
        drying_mode: ['No', 'Iron', 'Cupboard'],
        ...NO_SWITCHES,
        delay_end: [],
    },
    // COLORCARE: no dry level
    'Colour Care': {
        soil: SOIL_NO_LIGHT,
        rinse: RINSE_ALL,
        spin: SPIN_ALL,
        temp: TEMP_TO_40,
        drying_mode: null,
        ...switches(OFF, ON_OFF, OFF, OFF),
        delay_end: [],
    },
}

const fixed = (list: string[] | null, value: string) => (list === null ? null : [value])

// What the course allows, given the other current settings. Returns {} for an unknown course.
export function courseAvailability(course: string | undefined, current: CurrentSettings): Availability {
    const base = course !== undefined ? COURSES[course] : undefined
    if (!base) return {}
    const a: Required<Availability> = { energy_saving: null, ...base }

    // steam: STEAM_ON fixes 60 °C and rules out Pre-wash
    if (current.steam === 'ON') {
        a.temp = fixed(a.temp, '60 °C')
        a.pre_wash = OFF
    }
    // preWash: PREWASH_ON rules out steam
    if (current.pre_wash === 'ON') a.steam = OFF
    // rinse NO_RINSE / spin SPIN_DRAIN_ONLY rule out TurboWash
    if (current.rinse === 'No' || current.spin === 'No') a.turbo_wash = OFF
    // dryLevel other than NO_DRYLEVEL: no Wrinkle Care
    if (a.drying_mode && current.drying_mode !== undefined && current.drying_mode !== 'No') {
        a.wrinkle_care = OFF
        // ControlValidator.dryLevel.other also lists spin speeds, but neither the LG app nor the machine enforces them
    }
    // wrinkleCare: WRINKLECARE_ON rules out drying and spins below 800 rpm (the courses it fixes to 800 rpm,
    // such as Hand/Wool, have no Wrinkle Care here; Silent Wash is left with 800 and 1000 rpm)
    if (current.wrinkle_care === 'ON') {
        a.drying_mode = fixed(a.drying_mode, 'No')
        if (a.spin) a.spin = a.spin.filter((s) => s !== 'No' && s !== '400 rpm')
    }
    return a
}
