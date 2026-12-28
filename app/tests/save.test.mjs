import test from 'node:test'
import assert from 'node:assert/strict'
import { strToU8, zipSync } from 'fflate'
import { analyzeSaveFile } from '../src/save.ts'
import { catalogFor } from '../src/catalog.ts'

const header = 'meta_data={ version="1.15.3" game_date=1874.2.1 name="France" }'
const body = [
  'country_manager={ database={ 0=none 12={ definition="FRA"',
  'gdp={ sample_rate=28 channels={ 0={ date=1874.1.31 index=3 values={ 20 25 40 } } } }',
  'trend_population={ sample_rate=4 channels={ 0={ date=1874.2.1 index=2 values={ 950 1000 } } } }',
  'money=0 principal=500 credit=2000',
  'balance_trend={ weekly={ sample_index=1 samples={ 10 5 7 } } current=-9 }',
  'budget={ weekly_income={ 100 35 1 } country_building_budget={ income=35 expense=20',
  'incomes={ income_taxes={ values={ building_food_industry=35 } } }',
  'expenses={ government_goods={ values={ building_university=20 } } } } }',
  'population_loyalists=124 population_radicals=15 states={ 28 } } } }',
  'states={ database={ 28={ region="STATE_ILE_DE_FRANCE" } } }',
  'pops={ database={ 8={ type=clerks workforce=400 dependents=600 location=28 } } }',
  'building_manager={ database={ 1={ building=building_food_industry levels=2 state=28 } } }',
  'player_manager={ database={ 0={ user="Player {one}" country=12 } } }',
  'laws={ database={ 4={ law=law_monarchy country=12 active=yes } 8={ law=law_chiefdom country=12 } } }',
  'technology={ database={ 0={ country=12 acquired_technologies={ "enclosure" pan-nationalism }',
  'research_queue={ atmospheric_engine } research_technology="atmospheric_engine" } } }',
].join('\n')
const analyze = (...parts) => analyzeSaveFile(new File(parts, 'sample.v3'))

test('1.15.3 vanilla joins country, player, state, laws, technology and budget by ID', async () => {
  const result = await analyze(header, '\n', body)
  assert.equal(result.profile, 'Vanilla')
  assert.equal(result.meta.version, '1.15.3')
  assert.equal(result.countries.length, 1)
  const [country] = result.countries
  assert.equal(country.name, 'France')
  assert.equal(country.playerName, 'Player {one}')
  assert.equal(country.gdp.at(-1).value, 40)
  assert.equal(country.population.at(-1).value, 1000)
  assert.equal(country.states[0].population, 1000)
  assert.equal(country.states[0].buildings[0].levels, 2)
  assert.equal(country.debt, 500)
  assert.equal(country.credit, 2000)
  assert.equal(country.balance, -9)
  assert.equal(country.nationalRevenue[0].value, 136)
  assert.equal(country.budgetBreakdown.incomes[0].value, 35)
  assert.equal(country.budgetBreakdown.expenses[0].value, 20)
  assert.equal(country.activeLaws.length, 1)
  assert.equal(country.activeLaws[0].label, 'Monarchy')
  assert.deepEqual(country.technologies.acquired, ['enclosure', 'pan-nationalism'])
  assert.equal(country.technologies.researchTechnology, 'atmospheric_engine')
})

test('compressed text finds Tyrone MP BETA in separate metadata and respects mod overrides', async () => {
  const result = await analyze(zipSync({
    'meta.txt': strToU8('mods={ "Another Mod" "Tyrone MP Official BETA" }'),
    gamestate: strToU8(header + '\n' + body.replace('law_monarchy', 'law_chi_junk_fleet')
      .replace('definition="FRA"', 'definition="GBR" dynamic_country_name="dyn_c_imperial_federation"')),
  }))
  assert.equal(result.profile, 'Tyrone MP BETA')
  assert.equal(result.meta.version, '1.15.3')
  assert.equal(result.countries[0].name, 'Imperial Federation')
  assert.equal(result.countries[0].activeLaws[0].group, 'lawgroup_navy_model')
  assert.equal(catalogFor('Vanilla').laws.law_chi_junk_fleet, undefined)
  assert.equal(catalogFor('Vanilla').technologies.tyr_mc_consumer_infrastructure_authorization, undefined)
  assert.equal(catalogFor(result.profile).technologies.tyr_mc_consumer_infrastructure_authorization.era, 'era_5')
})

test('official MP, alternate mod names and game rules identify the mod without a filename hint', async () => {
  for (const meta of ['mods={ "Tyrone MP Official" }', 'mods={ "Tyrone Mass Consumption" }',
    'game_rules={ settings={ tyr_mc_rule_all } }']) {
    const result = await analyze('meta_data={ ' + meta + ' }\n', body)
    assert.equal(result.profile, 'Tyrone MP')
  }
})

test('wrapped weekly samples retain a zero balance when current is missing', async () => {
  const result = await analyze(header, '\n', body.replace(' current=-9', '').replace('10 5 7', '0 5 7'))
  assert.equal(result.countries[0].balance, 0)
})

test('binary SAV files go directly to the local converter and use the melted metadata', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, '/api/convert')
    assert.ok(opts.body instanceof File)
    return new Response('meta_data={ version="1.15.3" mods={ "Tyrone MP Official" } }\n' + body)
  })
  for (const marker of ['SAV0101', 'SAV0103', 'SAV0105']) {
    const result = await analyze(marker, new Uint8Array(100))
    assert.equal(result.profile, 'Tyrone MP')
    assert.equal(result.meta.version, '1.15.3')
    assert.equal(result.sourceParts.at(-1), 'rakaly-melt')
  }
})

test('malformed saves never produce invented countries', async () => {
  const result = await analyze('country_manager={ database={ 1={ definition="FRA" }')
  assert.equal(result.countries.length, 0)
  assert.ok(result.warnings.length)
})
