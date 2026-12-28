import { unzipSync } from 'fflate'
import { catalogFor, detectProfile, type Catalog, type Profile, type LawCategory } from './catalog.ts'

type SaveFormat = 'binary' | 'text' | 'zip-text' | 'zip-binary' | 'unknown'

export type DatedValue = {
  date: string
  year: number
  value: number
}

export type BudgetBreakdownItem = {
  key: string
  label: string
  value: number
}

export type BudgetBreakdown = {
  totalIncome?: number
  totalExpenses?: number
  incomes: BudgetBreakdownItem[]
  expenses: BudgetBreakdownItem[]
}

type StateProfession = {
  key: string
  label: string
  population: number
}

export type StateBuilding = {
  key: string
  buildingKey: string
  label: string
  levels: number
  staffing?: number
  economicOutput: number
}

export type StateBreakdownEntry = {
  id: string
  name: string
  population: number
  economicOutput: number
  professions: StateProfession[]
  buildings: StateBuilding[]
}

export type TechnologyProgress = {
  key: string
  progress?: number
  isResearched: boolean
}

export type CountryTechnologies = {
  acquired: string[]
  researchTechnology?: string
  researchQueue: string[]
  progressed: TechnologyProgress[]
  spreading: string[]
}

export type CountrySummary = {
  id: string
  tag: string
  name: string
  playerName?: string
  rank?: string
  taxLevel?: string
  countryType?: string
  activeLaws: LawSummary[]
  technologies: CountryTechnologies
  gdp: DatedValue[]
  population: DatedValue[]
  literacy: DatedValue[]
  sol: DatedValue[]
  prestige: DatedValue[]
  investmentPoolIncome: DatedValue[]
  nationalRevenue: DatedValue[]
  budgetBreakdown: BudgetBreakdown
  states: StateBreakdownEntry[]
  money?: number
  balance?: number
  debt?: number
  credit?: number
  radicals?: number
  loyalists?: number
  lowerStrata?: number
  middleStrata?: number
  upperStrata?: number
}

export type LawSummary = {
  key: string
  label: string
  group: string
  groupLabel: string
  category: LawCategory
  icon: string
}

type PlayerSummary = {
  name: string
  countryId: string
  countryTag: string
  countryName: string
}

export type AnalysisResult = {
  fileName: string
  fileSize: number
  format: SaveFormat
  profile: Profile
  meta: Record<string, string>
  countries: CountrySummary[]
  players: PlayerSummary[]
  warnings: string[]
  extractedText?: string
  sourceParts: string[]
}

const decoder = new TextDecoder('utf-8', { fatal: false })
export const VIC3_START_YEAR = 1836

function buildPlayerSummaries(countries: CountrySummary[]): PlayerSummary[] {
  return countries
    .filter((country) => country.playerName)
    .map((country) => ({
      name: country.playerName ?? '',
      countryId: country.id,
      countryTag: country.tag,
      countryName: country.name,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function analyzeSaveFile(file: File): Promise<AnalysisResult> {
  const unpacked = unpackSave(new Uint8Array(await file.arrayBuffer()))
  const { warnings, sourceParts, format } = unpacked
  if (format === 'zip-binary' || format === 'binary') {
    unpacked.text = await convertBinarySave(file)
    sourceParts.push('rakaly-melt')
  }

  const text = unpacked.text ?? ''
  const meta = { ...parseMeta(text), ...parseMeta(unpacked.metaText ?? '') }
  const profile = detectProfile(meta.mods ?? '', meta.game_rules ?? '')
  const catalog = catalogFor(profile)
  if (!text) {
    return {
      fileName: file.name, fileSize: file.size, format, profile, meta,
      countries: [], players: [], warnings, sourceParts,
    }
  }

  const playerNamesByCountry = parsePlayerNames(text)
  const activeLawsByCountry = parseActiveLaws(text, catalog)
  const technologiesByCountry = parseTechnologies(text)
  const stateBreakdowns = parseStateBreakdowns(text, catalog)
  const countries = parseCountries(
    text,
    catalog,
    playerNamesByCountry,
    activeLawsByCountry,
    technologiesByCountry,
    stateBreakdowns,
  )
  if (countries.length === 0) {
    warnings.push('The extracted text does not contain a readable country_manager.database block.')
  }
  const players = buildPlayerSummaries(countries)

  return {
    fileName: file.name,
    fileSize: file.size,
    format,
    profile,
    meta,
    countries,
    players,
    warnings,
    extractedText: unpacked.text,
    sourceParts,
  }
}

function unpackSave(bytes: Uint8Array): {
  format: SaveFormat
  text?: string
  metaText?: string
  warnings: string[]
  sourceParts: string[]
} {
  const warnings: string[] = []
  const sourceParts: string[] = []
  // The format marker precedes the metadata. Avoid inflating a binary archive
  // in the browser just to send the original file to the local converter.
  const signature = decoder.decode(bytes.subarray(0, 7))
  if (signature === 'SAV0103' || signature === 'SAV0105' || signature === 'SAV0101') {
    const format = signature === 'SAV0101' ? 'binary' : 'zip-binary'
    return { format, warnings, sourceParts: ['gamestate'] }
  }
  const zipOffset = findZipOffset(bytes)

  if (zipOffset >= 0) {
    const archiveBytes = bytes.subarray(zipOffset)
    const archive = unzipSync(archiveBytes)
    const gamestateEntry = archive.gamestate ?? archive['gamestate.txt']
    const metaEntry = archive.meta ?? archive['meta.txt']
    const metaText = metaEntry && looksLikeText(metaEntry)
      ? decoder.decode(metaEntry)
      : zipOffset > 0 && looksLikeText(bytes.subarray(0, zipOffset))
        ? decoder.decode(bytes.subarray(0, zipOffset))
        : undefined
    sourceParts.push(...Object.keys(archive))

    if (!gamestateEntry) {
      warnings.push('Valid zip archive, but no gamestate entry was found.')
      return { format: 'unknown', metaText, warnings, sourceParts }
    }

    if (!looksLikeText(gamestateEntry)) {
      return { format: 'zip-binary', metaText, warnings, sourceParts }
    }

    return {
      format: 'zip-text',
      text: decoder.decode(gamestateEntry),
      metaText,
      warnings,
      sourceParts,
    }
  }

  if (looksLikeText(bytes)) {
    return {
      format: 'text',
      text: decoder.decode(bytes),
      warnings,
      sourceParts,
    }
  }

  warnings.push('Unknown format: the file does not look like plain text or an embedded zip archive.')
  return { format: 'unknown', warnings, sourceParts }
}

function parseStateBreakdowns(text: string, catalog: Catalog): Map<string, StateBreakdownEntry> {
  const states = parseStateBasics(text)
  const professionsByState = parseProfessionsByState(text)
  const buildingsByState = parseBuildingsByState(text, catalog)
  const ids = new Set([
    ...states.keys(),
    ...professionsByState.keys(),
    ...buildingsByState.keys(),
  ])
  const result = new Map<string, StateBreakdownEntry>()

  for (const id of ids) {
    const state = states.get(id)
    const professions = professionsByState.get(id) ?? []
    const buildings = buildingsByState.get(id) ?? []
    const population = professions.reduce((sum, profession) => sum + profession.population, 0)
    const economicOutput = buildings.reduce((sum, building) => sum + building.economicOutput, 0)

    result.set(id, {
      id,
      name: state?.region ? readableName(state.region.replace(/^STATE_/, '').toLowerCase()) : `State ${id}`,
      population,
      economicOutput,
      professions,
      buildings,
    })
  }

  return result
}

function parseStateBasics(text: string): Map<string, { region?: string }> {
  const database = findSectionDatabase(text, 'states')
  const states = new Map<string, { region?: string }>()
  if (!database) return states

  for (const entry of iterateDatabaseBlocks(text, database.open, database.close)) {
    states.set(entry.id, { region: getValue(entry.block, 'region') })
  }

  return states
}

function parseProfessionsByState(text: string): Map<string, StateProfession[]> {
  const database = findSectionDatabase(text, 'pops')
  const byState = new Map<string, Map<string, StateProfession>>()
  if (!database) return new Map()

  forEachDatabaseBlock(text, database.open, database.close, (entry) => {
    const stateId = getBareValue(entry.block, 'location')
    const professionKey = getValue(entry.block, 'type')
    if (!stateId || !professionKey) return
    const workforce = getNumberValue(entry.block, 'workforce') ?? 0
    const dependents = getNumberValue(entry.block, 'dependents') ?? 0
    const population = workforce + dependents
    if (population <= 0) return

    const stateMap = byState.get(stateId) ?? new Map<string, StateProfession>()
    const current =
      stateMap.get(professionKey) ?? {
        key: professionKey,
        label: readableName(professionKey),
        population: 0,
      }
    current.population += population
    stateMap.set(professionKey, current)
    byState.set(stateId, stateMap)
  })

  return new Map(
    [...byState.entries()].map(([stateId, professions]) => [
      stateId,
      [...professions.values()].sort((a, b) => b.population - a.population),
    ]),
  )
}

function parseBuildingsByState(text: string, catalog: Catalog): Map<string, StateBuilding[]> {
  const database = findSectionDatabase(text, 'building_manager')
  const byState = new Map<string, StateBuilding[]>()
  if (!database) return byState

  forEachDatabaseBlock(text, database.open, database.close, (entry) => {
    const stateId = getBareValue(entry.block, 'state')
    const buildingKey = getValue(entry.block, 'building')
    if (!stateId || !buildingKey) return

    const baseKey = buildingKey.replace(/^building_regional_company_/, 'building_company_')
      .replace(/_\d+$/, '')
    const company = catalog.buildings[baseKey]
    const building: StateBuilding = {
      key: `${entry.id}-${buildingKey}`,
      buildingKey,
      label: catalog.buildings[buildingKey] ?? (company && buildingKey.startsWith('building_regional_company_')
        ? company + ' (regional HQ)' : company ?? readableName(buildingKey.replace(/^building_/, ''))),
      levels: getNumberValue(entry.block, 'levels') ?? getNumberValue(entry.block, 'staffing') ?? 0,
      staffing: getNumberValue(entry.block, 'staffing'),
      economicOutput: buildingEconomicOutput(entry.block),
    }
    const buildings = byState.get(stateId) ?? []
    buildings.push(building)
    byState.set(stateId, buildings)
  })

  for (const [stateId, buildings] of byState) {
    byState.set(
      stateId,
      buildings.sort((a, b) => b.levels - a.levels || b.economicOutput - a.economicOutput),
    )
  }

  return byState
}

function buildingEconomicOutput(block: string): number {
  const keys = [
    'goods_cost',
    'trade_revenue',
    'income_taxes',
    'dividends_taxes',
    'government_dividends',
    'other_building_dividends',
    'profit_after_investments',
    'profit_after_reserves',
  ]
  return keys
    .map((key) => getNumberValue(block, key) ?? 0)
    .filter((value) => value > 0)
    .reduce((sum, value) => sum + value, 0)
}

async function convertBinarySave(file: File): Promise<string> {
  const response = await fetch('/api/convert', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
    },
    body: file,
  })

  if (!response.ok) {
    const message = await response.text().catch(() => '')
    throw new Error(
      message ||
        'Automatic conversion is not available. Run the site with local-server.cjs instead of python -m http.server.',
    )
  }

  const text = await response.text()
  if (!text.includes('country_manager={')) {
    throw new Error('No country data from the converter. Start the analyzer with GitGudSaveAnalyzer.exe.')
  }
  return text
}

function parseCountries(
  text: string,
  catalog: Catalog,
  playerNamesByCountry: Map<string, string>,
  activeLawsByCountry: Map<string, LawSummary[]>,
  technologiesByCountry: Map<string, CountryTechnologies>,
  stateBreakdowns: Map<string, StateBreakdownEntry>,
): CountrySummary[] {
  const database = findSectionDatabase(text, 'country_manager')
  if (!database) return []

  const countries: CountrySummary[] = []
  forEachDatabaseBlock(text, database.open, database.close, ({ id, block }) => {
    const tag = getValue(block, 'definition')
    if (!tag) return
    countries.push(parseCountryBlock(
      id, tag, block, catalog, playerNamesByCountry.get(id),
      activeLawsByCountry.get(id) ?? [],
      technologiesByCountry.get(id) ?? emptyCountryTechnologies(),
      stateBreakdowns,
    ))
  })

  return countries.sort((a, b) => {
    const gdpDiff = (last(b.gdp)?.value ?? 0) - (last(a.gdp)?.value ?? 0)
    return gdpDiff || a.tag.localeCompare(b.tag)
  })
}

function parseCountryBlock(
  id: string,
  tag: string,
  block: string,
  catalog: Catalog,
  playerName: string | undefined,
  activeLaws: LawSummary[],
  technologies: CountryTechnologies,
  stateBreakdowns: Map<string, StateBreakdownEntry>,
): CountrySummary {
  const dynamicName = getValue(block, 'dynamic_country_name')
  const name = localizeCountry(catalog, dynamicName, tag)
  const balanceTrend = getKeyBlock(block, 'balance_trend') ?? ''
  const moneySamples = getWeeklySamples(block, 'money_trend')
  const currentYear = getCurrentYear(block)
  const budgetBreakdown = parseBudgetBreakdown(block)
  const nationalRevenue = sumBudgetVector(block, 'weekly_income') ?? budgetBreakdown.totalIncome
  const investmentPoolIncome = sumNestedValues(block, 'investment')
  const money = getNumberValue(block, 'money') ?? last(moneySamples)
  const debt =
    getNumberValue(block, 'principal') ??
    currentDebtFromMoneyTrend(block) ??
    (money !== undefined ? Math.max(-money, 0) : undefined)

  return {
    id,
    tag,
    name,
    playerName,
    rank: getValue(block, 'rank'),
    taxLevel: getValue(block, 'tax_level'),
    countryType: getValue(block, 'country_type'),
    activeLaws,
    technologies,
    gdp: getTrendValues(block, 'gdp'),
    population: getTrendValues(block, 'trend_population'),
    literacy: getTrendValues(block, 'literacy'),
    sol: getTrendValues(block, 'avgsoltrend'),
    prestige: getTrendValues(block, 'prestige'),
    investmentPoolIncome: makeCurrentSeries(currentYear, investmentPoolIncome),
    nationalRevenue: makeCurrentSeries(currentYear, nationalRevenue),
    budgetBreakdown,
    states: parseCountryStates(block, stateBreakdowns),
    money,
    balance: getNumberValue(balanceTrend, 'current') ?? last(getWeeklySamples(block, 'balance_trend')),
    debt,
    credit: getNumberValue(block, 'credit'),
    radicals: getNumberValue(block, 'population_radicals'),
    loyalists: getNumberValue(block, 'population_loyalists'),
    lowerStrata: getNumberValue(block, 'population_lower_strata'),
    middleStrata: getNumberValue(block, 'population_middle_strata'),
    upperStrata: getNumberValue(block, 'population_upper_strata'),
  }
}

function parsePlayerNames(text: string): Map<string, string> {
  const players = new Map<string, string>()
  const database = findSectionDatabase(text, 'player_manager')
  if (!database) return players

  for (const entry of iterateDatabaseBlocks(text, database.open, database.close)) {
    const user = getValue(entry.block, 'user')
    const countryId = getBareValue(entry.block, 'country')
    if (user && countryId) {
      players.set(countryId, user)
    }
  }
  return players
}

function parseActiveLaws(text: string, catalog: Catalog): Map<string, LawSummary[]> {
  const lawsByCountry = new Map<string, LawSummary[]>()
  const database = findSectionDatabase(text, 'laws')
  if (!database) return lawsByCountry

  for (const entry of iterateDatabaseBlocks(text, database.open, database.close)) {
    if (/\bactive=yes\b/.test(entry.block)) {
      const lawKey = getValue(entry.block, 'law')
      const countryId = getBareValue(entry.block, 'country')
      if (lawKey && countryId) {
        const laws = lawsByCountry.get(countryId) ?? []
        laws.push(buildLawSummary(catalog, lawKey))
        lawsByCountry.set(countryId, laws)
      }
    }
  }

  return lawsByCountry
}

function parseTechnologies(text: string): Map<string, CountryTechnologies> {
  const technologiesByCountry = new Map<string, CountryTechnologies>()
  const database = findSectionDatabase(text, 'technology')
  if (!database) return technologiesByCountry

  for (const entry of iterateDatabaseBlocks(text, database.open, database.close)) {
    const countryId = getBareValue(entry.block, 'country')
    if (!countryId) continue

    technologiesByCountry.set(countryId, {
      acquired: getQuotedList(entry.block, 'acquired_technologies'),
      researchTechnology: getValue(entry.block, 'research_technology'),
      researchQueue: getQuotedList(entry.block, 'research_queue'),
      progressed: parseTechnologyProgress(entry.block),
      spreading: getQuotedList(entry.block, 'currently_spreading_technologies'),
    })
  }

  return technologiesByCountry
}

function parseTechnologyProgress(block: string): TechnologyProgress[] {
  const progressBlock = getKeyBlock(block, 'progressed_technologies')
  if (!progressBlock) return []

  const progress: TechnologyProgress[] = []
  const techRegex = /technology=(?:"([^"]+)"|([^\s{}"]+))/g
  while (techRegex.lastIndex < progressBlock.length) {
    const match = techRegex.exec(progressBlock)
    if (!match) break
    const itemStart = progressBlock.lastIndexOf('{', match.index)
    const itemClose = itemStart >= 0 ? findMatchingBrace(progressBlock, itemStart) : -1
    const itemBlock =
      itemStart >= 0 && itemClose > itemStart
        ? progressBlock.slice(itemStart + 1, itemClose)
        : progressBlock.slice(match.index, Math.min(progressBlock.length, match.index + 260))
    const key = match[1] ?? match[2]
    progress.push({
      key,
      progress: getNumberValue(itemBlock, 'progress'),
      isResearched: getBareValue(itemBlock, 'is_researched') === 'yes',
    })
    techRegex.lastIndex = itemClose > match.index ? itemClose : match.index + match[0].length
  }

  return progress
}

function getQuotedList(block: string, key: string): string[] {
  const listBlock = getKeyBlock(block, key)
  if (!listBlock) return []
  return [...listBlock.matchAll(/"([^"]+)"|([^\s{}"]+)/g)].map((match) => match[1] ?? match[2])
}

function emptyCountryTechnologies(): CountryTechnologies {
  return {
    acquired: [],
    researchQueue: [],
    progressed: [],
    spreading: [],
  }
}

function localizeCountry(catalog: Catalog, dynamicName: string | undefined, tag: string): string {
  if (dynamicName && catalog.countries[dynamicName]) {
    return catalog.countries[dynamicName]
  }
  return catalog.countries[tag] ?? readableName(dynamicName ?? tag)
}

function buildLawSummary(catalog: Catalog, key: string): LawSummary {
  const metadata = catalog.laws[key]
  return {
    key,
    label: metadata?.label ?? readableName(key.replace(/^law_/, '')),
    group: metadata?.group ?? 'lawgroup_unknown',
    groupLabel: metadata?.groupLabel ?? 'Unknown',
    category: metadata?.category ?? 'Other',
    icon: metadata?.icon ?? 'placeholder',
  }
}

function getTrendValues(block: string, key: string): DatedValue[] {
  const trendBlock = getKeyBlock(block, key)
  if (!trendBlock) return []
  const date = getBareValue(trendBlock, 'date')
  const index = getNumberValue(trendBlock, 'index')
  const sampleRate = getNumberValue(trendBlock, 'sample_rate')
  const valuesMatch = /\bvalues=\{\s*([^}]*)\}/.exec(trendBlock)
  if (!valuesMatch) return []
  if (!valuesMatch[1].trim()) return []
  const values = valuesMatch[1]
    .trim()
    .split(/\s+/)
    .map(Number)
    .filter((value) => Number.isFinite(value))

  if (!date) {
    return values.map((value, idx) => ({
      date: `${idx + 1}`,
      year: idx + 1,
      value,
    }))
  }

  const orderedValues = rotateRingValues(values, index)
  const end = parseVic3Date(date)
  const sampledDates = buildSampleDates(end, orderedValues.length, sampleRate)
  const endYear = Math.max(decimalYear(end), VIC3_START_YEAR)
  const fallbackSpan = endYear - VIC3_START_YEAR
  return orderedValues.map((value, idx) => {
    const sampledDate = sampledDates[idx]
    const sampledYear = sampledDate ? decimalYear(sampledDate) : undefined
    const year = sampledYear
      ? Math.max(sampledYear, VIC3_START_YEAR)
      : orderedValues.length <= 1
        ? endYear
        : VIC3_START_YEAR + (fallbackSpan * idx) / (orderedValues.length - 1)
    return {
      date: year.toFixed(4),
      year,
      value,
    }
  })
}

function getWeeklySamples(block: string, key: string): number[] {
  const trendBlock = getKeyBlock(block, key)
  if (!trendBlock) return []
  const samplesMatch = /\bsamples=\{\s*([^}]*)\}/.exec(trendBlock)
  if (!samplesMatch) return []
  if (!samplesMatch[1].trim()) return []
  const samples = samplesMatch[1]
    .trim()
    .split(/\s+/)
    .map(Number)
    .filter(Number.isFinite)
  return rotateRingValues(samples, getNumberValue(trendBlock, 'sample_index'))
}

function currentDebtFromMoneyTrend(block: string): number | undefined {
  const moneyTrend = getKeyBlock(block, 'money_trend')
  if (!moneyTrend) return undefined
  const current = getNumberValue(moneyTrend, 'current')
  if (current === undefined || current >= 0) return undefined
  return Math.abs(current)
}

function getCurrentYear(block: string): number {
  for (const key of ['gdp', 'trend_population', 'money_trend', 'balance_trend']) {
    const date = getTrendDate(block, key)
    if (date) return decimalYear(parseVic3Date(date))
  }
  return VIC3_START_YEAR
}

function getTrendDate(block: string, key: string): string | undefined {
  const trendBlock = getKeyBlock(block, key)
  if (!trendBlock) return undefined
  return (
    getBareValue(trendBlock, 'date') ??
    getBareValue(trendBlock, 'latest_sample')
  )
}

function makeCurrentSeries(year: number, value: number | undefined): DatedValue[] {
  if (value === undefined || Number.isNaN(value)) return []
  return [{
    date: year.toFixed(4),
    year,
    value,
  }]
}

function parseBudgetBreakdown(block: string): BudgetBreakdown {
  const countryBuildingBudget = getNestedBlock(block, ['budget', 'country_building_budget'])
  if (!countryBuildingBudget) {
    return { incomes: [], expenses: [] }
  }

  return {
    totalIncome: getNumberValue(countryBuildingBudget, 'income'),
    totalExpenses: getNumberValue(countryBuildingBudget, 'expense'),
    incomes: collectBudgetItems(countryBuildingBudget, 'incomes'),
    expenses: collectBudgetItems(countryBuildingBudget, 'expenses'),
  }
}

function parseCountryStates(
  block: string,
  stateBreakdowns: Map<string, StateBreakdownEntry>,
): StateBreakdownEntry[] {
  const statesBlock = getKeyBlock(block, 'states')
  if (!statesBlock) return []
  const ids = statesBlock.match(/\d+/g) ?? []

  return ids
    .map((id) => stateBreakdowns.get(id))
    .filter((state): state is StateBreakdownEntry => Boolean(state))
    .sort((a, b) => b.economicOutput - a.economicOutput || b.population - a.population)
}

function collectBudgetItems(block: string, key: string): BudgetBreakdownItem[] {
  const section = getKeyBlock(block, key)
  if (!section) return []

  return iterateNamedBlocks(section)
    .map((entry) => ({
      key: entry.key,
      label: readableName(entry.key),
      value: sumValuesBlock(entry.block),
    }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value)
}

function iterateNamedBlocks(block: string): Array<{ key: string; block: string }> {
  const entries: Array<{ key: string; block: string }> = []
  const regex = /(?:^|\s)([A-Za-z0-9_]+)=\{/g

  while (regex.lastIndex < block.length) {
    const match = regex.exec(block)
    if (!match) break
    const open = block.indexOf('{', match.index)
    const close = findMatchingBrace(block, open)
    if (close < 0) {
      regex.lastIndex = match.index + 1
      continue
    }
    entries.push({ key: match[1], block: block.slice(open + 1, close) })
    regex.lastIndex = close
  }

  return entries
}

function sumValuesBlock(block: string): number {
  const valuesBlock = getKeyBlock(block, 'values') ?? block
  return [...valuesBlock.matchAll(/=\s*(-?\d+(?:\.\d+)?)/g)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value) && value > 0)
    .reduce((sum, value) => sum + value, 0)
}

function getNestedBlock(block: string, path: string[]): string | undefined {
  let current: string | undefined = block
  for (const part of path) {
    current = getKeyBlock(current, part)
    if (!current) return undefined
  }
  return current
}

function sumNestedValues(block: string, key: string): number | undefined {
  const nested = getKeyBlock(block, key)
  if (!nested) return undefined
  const values = [...nested.matchAll(/=\s*(-?\d+(?:\.\d+)?)/g)]
    .map((match) => Number(match[1]))
    .filter(Number.isFinite)
  if (!values.length) return undefined
  return values.reduce((sum, value) => sum + value, 0)
}

function sumBudgetVector(block: string, key: string): number | undefined {
  const nested = getKeyBlock(block, key)
  if (!nested?.trim()) return undefined
  const values = nested
    .trim()
    .split(/\s+/)
    .map(Number)
    .filter(Number.isFinite)
  if (!values.length) return undefined
  return values.reduce((sum, value) => sum + value, 0)
}

function getKeyBlock(block: string, key: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${escapeRegExp(key)}=\\{`).exec(block)
  if (!match) return undefined
  const open = block.indexOf('{', match.index)
  const close = findMatchingBrace(block, open)
  if (close < 0) return undefined
  return block.slice(open + 1, close)
}

function parseMeta(text: string): Record<string, string> {
  const header = text.slice(0, 128 * 1024)
  const data = getKeyBlock(header, 'meta_data') ?? header
  const meta: Record<string, string> = {}
  for (const key of ['mods', 'game_rules']) {
    const section = getKeyBlock(data, key)
    if (section) meta[key] = section
  }
  for (const key of ['version', 'game_date', 'real_date', 'name', 'rank']) {
    const value = getValue(data, key)
    if (value) meta[key] = value
  }
  return meta
}

function rotateRingValues(values: number[], index: number | undefined): number[] {
  if (index === undefined || index <= 0 || index >= values.length) return values
  return [...values.slice(index), ...values.slice(0, index)]
}

function parseVic3Date(value: string): Date {
  const [year, month = 1, day = 1] = value.split('.').map((part) => Number(part))
  return new Date(Date.UTC(year, month - 1, day))
}

function buildSampleDates(
  end: Date,
  sampleCount: number,
  sampleRate: number | undefined,
): Date[] {
  if (!sampleRate || sampleRate <= 0 || sampleCount <= 0) return []
  const daysPerSample = sampleRate / 4
  return Array.from({ length: sampleCount }, (_, idx) => {
    const daysBeforeEnd = (sampleCount - 1 - idx) * daysPerSample
    return addDays(end, -daysBeforeEnd)
  })
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setUTCDate(next.getUTCDate() + days)
  return next
}

function decimalYear(date: Date): number {
  const year = date.getUTCFullYear()
  const start = Date.UTC(year, 0, 1)
  const end = Date.UTC(year + 1, 0, 1)
  return year + (date.getTime() - start) / (end - start)
}

function findSectionDatabase(
  text: string,
  sectionName: string,
): { open: number; close: number } | undefined {
  let sectionStart = text.indexOf(`\n${sectionName}={`)
  if (sectionStart < 0 && text.startsWith(`${sectionName}={`)) sectionStart = 0
  if (sectionStart < 0) return undefined
  const sectionOpen = text.indexOf('{', sectionStart)
  const sectionClose = findMatchingBrace(text, sectionOpen)
  if (sectionClose < 0) return undefined
  const databaseStart = text.indexOf('database={', sectionOpen)
  if (databaseStart < 0 || databaseStart > sectionClose) return undefined
  const databaseOpen = text.indexOf('{', databaseStart)
  const databaseClose = findMatchingBrace(text, databaseOpen)
  if (databaseClose < 0 || databaseClose > sectionClose) return undefined
  return { open: databaseOpen, close: databaseClose }
}

function iterateDatabaseBlocks(
  text: string,
  databaseOpen: number,
  databaseClose: number,
): Array<{ id: string; block: string; start: number; close: number }> {
  const entries: Array<{ id: string; block: string; start: number; close: number }> = []
  forEachDatabaseBlock(text, databaseOpen, databaseClose, (entry) => entries.push(entry))
  return entries
}

function forEachDatabaseBlock(
  text: string,
  databaseOpen: number,
  databaseClose: number,
  callback: (entry: { id: string; block: string; start: number; close: number }) => void,
): void {
  const headerRegex = /(?<=[\s{])([0-9]+)=\{/g
  headerRegex.lastIndex = databaseOpen

  while (headerRegex.lastIndex < databaseClose) {
    const match = headerRegex.exec(text)
    if (!match || match.index > databaseClose) break
    const openIndex = text.indexOf('{', match.index)
    const closeIndex = findMatchingBrace(text, openIndex)
    if (closeIndex < 0 || closeIndex > databaseClose) {
      headerRegex.lastIndex = match.index + 1
      continue
    }
    callback({
      id: match[1],
      block: text.slice(openIndex + 1, closeIndex),
      start: match.index,
      close: closeIndex,
    })
    headerRegex.lastIndex = closeIndex
  }
}

function findMatchingBrace(text: string, openIndex: number): number {
  if (openIndex < 0) return -1
  let depth = 0
  let inString = false
  for (let i = openIndex; i < text.length; i += 1) {
    const char = text[i]
    if (inString && char === '\\') {
      i += 1
      continue
    }
    if (char === '"') inString = !inString
    if (inString) continue
    if (char === '{') depth += 1
    if (char === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

function findZipOffset(bytes: Uint8Array): number {
  for (let i = 0; i < Math.min(bytes.length - 3, 1024 * 1024); i += 1) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
      return i
    }
  }
  return -1
}

function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.slice(0, Math.min(bytes.length, 8192))
  let printable = 0
  for (const byte of sample) {
    if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126)) {
      printable += 1
    }
  }
  return printable / Math.max(sample.length, 1) > 0.88
}

function getStringValue(block: string, key: string): string | undefined {
  return new RegExp(`\\b${escapeRegExp(key)}="([^"]*)"`).exec(block)?.[1]
}

function getValue(block: string, key: string): string | undefined {
  return getStringValue(block, key) ?? getBareValue(block, key)
}

function getBareValue(block: string, key: string): string | undefined {
  return new RegExp(`\\b${escapeRegExp(key)}=([^\\s{}"]+)`).exec(block)?.[1]
}

function getNumberValue(block: string, key: string): number | undefined {
  const value = getBareValue(block, key)
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function readableName(value: string): string {
  return value
    .replace(/^dyn_c_/, '')
    .replace(/_ADJ$/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function last<T>(values: T[] | undefined): T | undefined {
  return values?.length ? values[values.length - 1] : undefined
}
