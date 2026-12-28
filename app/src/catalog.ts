import { tyrone, vanilla } from './catalog.generated.ts'

export type LawCategory = 'Power Structure' | 'Economy' | 'Human Rights' | 'Other'
export type TechnologyCategory = 'production' | 'military' | 'society'
export type TechnologyMetadata = {
  label: string
  category: TechnologyCategory
  era: string
  icon: string
}

export type Catalog = {
  countries: Record<string, string>
  laws: Record<string, {
    label: string
    group: string
    groupLabel: string
    category: LawCategory
    icon: string
  }>
  technologies: Record<string, TechnologyMetadata>
  buildings: Record<string, string>
}

export type Profile = 'Vanilla' | 'Tyrone MP' | 'Tyrone MP BETA'

export function catalogFor(profile: Profile): Catalog {
  return profile === 'Vanilla' ? vanilla : tyrone
}

export function detectProfile(mods: string, rules: string): Profile {
  const match = /tyrone[\s_-]*(?:mp|mass consumption)[^"}\n]*/i.exec(mods)
  if (match) return /beta/i.test(match[0]) ? 'Tyrone MP BETA' : 'Tyrone MP'
  return /\btyr_\w+/.test(rules) ? 'Tyrone MP' : 'Vanilla'
}
